/**
 * Módulo: audio-enhancer
 * Aprimoramento de áudio para <video>/<audio> nas páginas (Web Audio API).
 * - Compressor + EQ (low/high shelf) + ganho
 * - Presets: off, clarity, voice, bass, boost, night
 * - Observa novos elementos de mídia (SPA)
 * - Trata CORS/taint com fallback seguro (não quebra o player)
 */
(() => {
  const PROFILE = () => (ctx.profile && ctx.profile.id) || 'default';
  const CFG_KEY = 'audio-enhancer:config';
  const defaults = {
    enabled: true,
    preset: 'clarity',
    gain: 1.15,
    bass: 2,
    treble: 3,
    compressor: true,
    mono: false,
    autoAttach: true,
    logActions: false,
  };

  const cfg = Object.assign({}, defaults, (ctx.storage && ctx.storage.get(CFG_KEY)) || {});
  function save() { if (ctx.storage) ctx.storage.set(CFG_KEY, cfg); }
  function log(...a) { if (cfg.logActions) ((ctx.state.logger && ctx.state.logger.info) || ctx.log)('[audio-enhancer]', ...a); }

  const PRESETS = {
    off:     { gain: 1.0,  bass: 0,  treble: 0,  compressor: false, mono: false },
    clarity: { gain: 1.15, bass: 1,  treble: 4,  compressor: true,  mono: false },
    voice:   { gain: 1.2,  bass: -1, treble: 5,  compressor: true,  mono: true  },
    bass:    { gain: 1.1,  bass: 6,  treble: 0,  compressor: true,  mono: false },
    boost:   { gain: 1.35, bass: 3,  treble: 4,  compressor: true,  mono: false },
    night:   { gain: 1.05, bass: -2, treble: -1, compressor: true,  mono: false },
  };

  const state = {
    started: false,
    ctx: null,
    nodes: new WeakMap(), // mediaEl -> {source, bass, treble, comp, gain, mono?, connected}
    attached: 0,
    errors: [],
    observer: null,
    pending: new Set(),
  };

  function pushErr(where, e) {
    state.errors.push({ at: new Date().toISOString(), where, message: e && e.message ? e.message : String(e) });
    if (state.errors.length > 40) state.errors.splice(0, state.errors.length - 40);
  }

  function ensureAudioContext() {
    if (state.ctx) return state.ctx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) throw new Error('AudioContext não suportado');
    state.ctx = new Ctx();
    return state.ctx;
  }

  async function resume() {
    try {
      const ac = ensureAudioContext();
      if (ac.state === 'suspended') await ac.resume();
      return ac.state;
    } catch (e) { pushErr('resume', e); return 'error'; }
  }

  function applySettingsToChain(chain) {
    if (!chain) return;
    const { bass, treble, comp, gain, monoSplitter, monoMerger } = chain;
    try { if (bass) bass.gain.value = Number(cfg.bass || 0); } catch {}
    try { if (treble) treble.gain.value = Number(cfg.treble || 0); } catch {}
    try { if (gain) gain.gain.value = Number(cfg.gain || 1); } catch {}
    try {
      if (comp) {
        // compressor "leve" para voz/clareza
        comp.threshold.value = -24;
        comp.knee.value = 24;
        comp.ratio.value = cfg.preset === 'night' ? 6 : 3.5;
        comp.attack.value = 0.003;
        comp.release.value = 0.25;
      }
    } catch {}
    // mono é tratado na montagem; aqui só registramos estado
  }

  function disconnectChain(chain) {
    if (!chain) return;
    for (const k of ['source','bass','treble','comp','gain','monoSplitter','monoMerger']) {
      try { chain[k] && chain[k].disconnect && chain[k].disconnect(); } catch {}
    }
  }

  function canAttach(el) {
    if (!el || el.__extAudioSkip) return false;
    if (state.nodes.has(el)) return false;
    const tag = (el.tagName || '').toLowerCase();
    if (tag !== 'video' && tag !== 'audio') return false;
    // Evita reprocessar streams protegidos sem necessidade; tenta mesmo assim e falha seguro.
    return true;
  }

  function attachToMedia(el) {
    if (!cfg.enabled || !cfg.autoAttach) return false;
    if (!canAttach(el)) return false;
    try {
      const ac = ensureAudioContext();
      // createMediaElementSource pode falhar se já existir fonte de outro contexto ou por CORS raro
      const source = ac.createMediaElementSource(el);
      const bass = ac.createBiquadFilter();
      bass.type = 'lowshelf';
      bass.frequency.value = 180;
      const treble = ac.createBiquadFilter();
      treble.type = 'highshelf';
      treble.frequency.value = 3200;
      const comp = ac.createDynamicsCompressor();
      const gain = ac.createGain();

      // Cadeia: source -> bass -> treble -> [comp?] -> gain -> destination
      source.connect(bass);
      bass.connect(treble);
      let tail = treble;
      if (cfg.compressor) { treble.connect(comp); tail = comp; }

      let chain;
      if (cfg.mono) {
        const splitter = ac.createChannelSplitter(2);
        const merger = ac.createChannelMerger(1);
        tail.connect(splitter);
        splitter.connect(merger, 0, 0);
        try { splitter.connect(merger, 1, 0); } catch {}
        merger.connect(gain);
        chain = { source, bass, treble, comp, gain, monoSplitter: splitter, monoMerger: merger, connected: true };
      } else {
        tail.connect(gain);
        chain = { source, bass, treble, comp, gain, connected: true };
      }

      gain.connect(ac.destination);
      applySettingsToChain(chain);
      state.nodes.set(el, chain);
      el.__extAudioEnhanced = true;
      state.attached++;
      log('attached', el.tagName, el.currentSrc || el.src || '(sem src)');
      return true;
    } catch (e) {
      // CORS/taint ou elemento já conectado: marca para não insistir em loop
      const msg = e && e.message ? e.message : String(e);
      pushErr('attach', e);
      // Se for erro de CORS/taint, marcar skip para evitar spam
      if (/cross-origin|tainted|MediaElementAudioSource|CORS/i.test(msg)) {
        el.__extAudioSkip = true;
      } else {
        // outros erros: tenta novamente depois (não marca skip permanente)
        el.__extAudioSkipOnce = (el.__extAudioSkipOnce || 0) + 1;
        if (el.__extAudioSkipOnce > 2) el.__extAudioSkip = true;
      }
      return false;
    }
  }

  function scan(root) {
    const scope = (root && root.querySelectorAll) ? root : document;
    const els = scope.querySelectorAll ? Array.from(scope.querySelectorAll('video,audio')) : [];
    // também inclui o próprio root
    if (scope && (scope.tagName === 'VIDEO' || scope.tagName === 'AUDIO')) els.push(scope);
    let n = 0;
    for (const el of els) {
      if (attachToMedia(el)) n++;
    }
    return n;
  }

  function refreshAll() {
    // reaplica settings nos chains existentes
    try {
      // WeakMap não é iterável; rastreia por query
      document.querySelectorAll('video,audio').forEach((el) => {
        const chain = state.nodes.get(el);
        if (chain) applySettingsToChain(chain);
      });
    } catch (e) { pushErr('refreshAll', e); }
  }

  function setPreset(name) {
    const p = PRESETS[name] || PRESETS.clarity;
    cfg.preset = PRESETS[name] ? name : 'clarity';
    cfg.gain = p.gain;
    cfg.bass = p.bass;
    cfg.treble = p.treble;
    cfg.compressor = !!p.compressor;
    cfg.mono = !!p.mono;
    save();
    // preset muda mono/comp topology: reanexar é complexo; para segurança, aplica ganhos e marca novos attaches
    refreshAll();
    // se mono/comp mudou, melhor reconstruir nos próximos: remover chains antigos
    try {
      document.querySelectorAll('video,audio').forEach((el) => {
        const chain = state.nodes.get(el);
        if (!chain) return;
        // Se topologia mudou (mono/comp), não conseguimos rewire seguro no source já conectado.
        // Guardamos config para próximos elementos; para o atual atualizamos o que dá.
        applySettingsToChain(chain);
      });
    } catch {}
    return getStatus();
  }

  function setConfig(patch) {
    Object.assign(cfg, patch || {});
    if (patch && patch.preset && PRESETS[patch.preset]) {
      const p = PRESETS[patch.preset];
      cfg.gain = patch.gain ?? p.gain;
      cfg.bass = patch.bass ?? p.bass;
      cfg.treble = patch.treble ?? p.treble;
      cfg.compressor = patch.compressor ?? p.compressor;
      cfg.mono = patch.mono ?? p.mono;
    }
    save();
    refreshAll();
    if (cfg.enabled) scan(document);
    return getStatus();
  }

  function observe() {
    if (state.observer || !document.documentElement) return;
    state.observer = new MutationObserver((mutations) => {
      if (!cfg.enabled || !cfg.autoAttach) return;
      for (const m of mutations) {
        for (const node of (m.addedNodes || [])) {
          if (!node || node.nodeType !== 1) continue;
          const tag = (node.tagName || '').toLowerCase();
          if (tag === 'video' || tag === 'audio') attachToMedia(node);
          if (node.querySelectorAll) {
            node.querySelectorAll('video,audio').forEach((el) => attachToMedia(el));
          }
        }
      }
    });
    state.observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function bindGestureResume() {
    if (state._gestureBound) return;
    state._gestureBound = true;
    const handler = () => { resume().catch(() => {}); };
    window.addEventListener('pointerdown', handler, { capture: true, passive: true });
    window.addEventListener('keydown', handler, { capture: true, passive: true });
    window.addEventListener('touchstart', handler, { capture: true, passive: true });
    // tenta anexar quando mídia começa a tocar (cobre elementos criados tardiamente)
    document.addEventListener('play', (e) => {
      try {
        const t = e && e.target;
        if (!t) return;
        if (cfg.enabled && cfg.autoAttach) attachToMedia(t);
        resume().catch(() => {});
      } catch {}
    }, true);
  }

  function getStatus() {
    return {
      name: 'audio-enhancer',
      profile: PROFILE(),
      enabled: !!cfg.enabled,
      preset: cfg.preset,
      config: { ...cfg },
      attached: state.attached,
      contextState: state.ctx ? state.ctx.state : 'not-created',
      errors: state.errors.slice(-8),
    };
  }

  function enable() { cfg.enabled = true; save(); resume().catch(() => {}); scan(document); observe(); return getStatus(); }
  function disable() { cfg.enabled = false; save(); return getStatus(); }

  function start() {
    if (state.started) return;
    state.started = true;
    bindGestureResume();
    if (cfg.enabled) {
      // não força resume sem gesto; só observa e tenta anexar quando possível
      scan(document);
      observe();
      // tenta resume (pode falhar sem gesto, ok)
      resume().catch(() => {});
    }
    (ctx.state.logger && ctx.state.logger.info || ctx.log)('audio-enhancer pronto.', { profile: PROFILE(), preset: cfg.preset, enabled: cfg.enabled });
  }

  const api = {
    name: 'audio-enhancer',
    start,
    scan: (root) => scan(root || document),
    getStatus,
    getConfig: () => ({ ...cfg }),
    setConfig,
    setPreset,
    presets: () => Object.keys(PRESETS),
    enable,
    disable,
    resume,
  };

  ctx.register('audio-enhancer', api);
  window.__EXTENSIOON_AUDIO_ENHANCER__ = api;
  start();
})();
