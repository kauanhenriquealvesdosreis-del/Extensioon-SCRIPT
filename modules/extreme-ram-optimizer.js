/**
 * Módulo: extreme-ram-optimizer
 * Otimização extrema de RAM da aba/página, complementar ao browser-optimizer
 * (não duplica content-visibility/contain):
 * - aba oculta: congela animações (classe + CSS leve próprio), pausa mídia
 *   não-audível e só os timers registrados via registerTimer() deste módulo.
 * - suspensão de mídia fora da tela (IntersectionObserver), recomeçando ao voltar.
 * - scan(): relatório honesto de nós pesados e elementos animados/backdrop.
 *
 * Integrado ao menu principal via window.__EXTENSIOON_EXTREME_RAM__.
 * Nenhum global (setInterval/setTimeout) é sequestrado.
 */
(() => {
  'use strict';

  const CTX = (typeof ctx !== 'undefined' && ctx) || window.__EXTENSIOON_CTX__ || {};
  const CFG_KEY = 'extreme-ram:config';
  const defaults = {
    enabled: true,
    pauseTimersWhenHidden: true,
    freezeAnimationsWhenHidden: true,
    suspendOffscreenMedia: false, // v?deo n?o ? pausado/suspenso (pedido do usu?rio)
    pauseAudioWhenHidden: true,    // apenas ?udio
    aggressive: false,
  };

  let cfg = { ...defaults };
  try {
    const stored = CTX.storage && CTX.storage.get ? CTX.storage.get(CFG_KEY) : null;
    if (stored && typeof stored === 'object') cfg = { ...defaults, ...stored };
  } catch {}

  function save() {
    try { if (CTX.storage && CTX.storage.set) CTX.storage.set(CFG_KEY, { ...cfg }); } catch {}
  }
  function log(...a) {
    try {
      const fn = (CTX.state && CTX.state.logger && CTX.state.logger.info) || CTX.log;
      if (typeof fn === 'function') fn('[extreme-ram]', ...a);
    } catch {}
  }

  const STYLE_ID = 'extensioon-extreme-ram-style';
  const FROZEN_CLASS = 'ext-ram-frozen';
  const SCAN_ELEMENT_LIMIT = 8000;

  const state = {
    started: false,
    listening: false,
    frozen: false,
    observer: null,
    stats: { scans: 0, mediaPaused: 0, mediaResumed: 0, timersPaused: 0, timersResumed: 0, freezes: 0 },
    errors: [],
    lastScan: null,
  };

  // Timers próprios: chave -> { timerId, fn, ms, type, resume, paused }
  const timers = new Map();
  // Mídia pausada por nós: elemento -> true (só retomamos o que pausamos).
  const pausedMedia = new WeakMap();
  const pausedMediaSet = new Set(); // iter?vel para retomar

  function pushErr(where, e) {
    state.errors.push({ at: new Date().toISOString(), where, message: e && e.message ? e.message : String(e) });
    if (state.errors.length > 40) state.errors.splice(0, state.errors.length - 40);
  }

  // ----------------------------- CSS (leve, próprio) -----------------------------
  function ensureStyle() {
    try {
      let st = document.getElementById(STYLE_ID);
      if (!st) {
        st = document.createElement('style');
        st.id = STYLE_ID;
        (document.head || document.documentElement).appendChild(st);
      }
      const rules = [
        'html.' + FROZEN_CLASS + ' *,html.' + FROZEN_CLASS + ' *::before,html.' + FROZEN_CLASS + ' *::after'
        + '{animation-play-state:paused !important;}',
        'html.' + FROZEN_CLASS + ' *{transition-duration:0.01ms !important;transition-delay:0ms !important;}',
      ];
      if (cfg.aggressive) {
        rules.push('html.' + FROZEN_CLASS + ' *{backdrop-filter:none !important;-webkit-backdrop-filter:none !important;}');
      }
      st.textContent = rules.join('\n');
    } catch (e) { pushErr('ensureStyle', e); }
  }

  function removeStyle() {
    try { const st = document.getElementById(STYLE_ID); if (st) st.remove(); } catch {}
  }

  // ----------------------------- congelar animações -----------------------------
  function freeze() {
    try {
      if (!document.documentElement) return;
      ensureStyle();
      if (!document.documentElement.classList.contains(FROZEN_CLASS)) state.stats.freezes++;
      document.documentElement.classList.add(FROZEN_CLASS);
      state.frozen = true;
    } catch (e) { pushErr('freeze', e); }
  }

  function unfreeze() {
    try {
      if (document.documentElement) document.documentElement.classList.remove(FROZEN_CLASS);
      state.frozen = false;
    } catch (e) { pushErr('unfreeze', e); }
  }

  // ----------------------------- mídia -----------------------------
  function isAudible(el) {
    try { return !!el && !el.paused && !el.muted && !(el.volume === 0); } catch { return false; }
  }

  // userVisible=false: aba oculta OU entrada do IntersectionObserver fora da tela
  // (entry.isVisible === false, quando disponível). Nunca pausa mídia audível,
  // salvo no modo aggressive.
  function shouldSuspend(el, reason) {
    try {
      if (!el || el.paused) return false;
      const tag = (el.tagName || '').toLowerCase();
      // REGRA: v?deo nunca ? pausado/suspenso.
      if (tag === 'video') return false;
      if (tag === 'audio') {
        if (!cfg.pauseAudioWhenHidden) return false;
        const hiddenTab = document.visibilityState === 'hidden' || document.hidden === true;
        return hiddenTab || reason === 'hidden';
      }
      return false;
    } catch { return false; }
  }

  function pauseMediaEl(el, reason) {
    try {
      if (!el || el.paused || pausedMedia.has(el)) return 0;
      if (!shouldSuspend(el, reason)) return 0;
      el.pause();
      pausedMedia.set(el, true); try{ pausedMediaSet.add(el); }catch{}
      state.stats.mediaPaused++;
      return 1;
    } catch (e) { pushErr('pauseMedia:' + reason, e); return 0; }
  }

  function prunePausedMediaSet() {
    for (const el of Array.from(pausedMediaSet)) {
      try { if (!el || !el.isConnected) { pausedMediaSet.delete(el); pausedMedia.delete(el); } } catch { try { pausedMediaSet.delete(el); } catch {} }
    }
  }

  function resumePausedMedia() {
    let n = 0;
    prunePausedMediaSet();
    for (const el of Array.from(pausedMediaSet)) {
      try {
        pausedMedia.delete(el); try{ pausedMediaSet.delete(el); }catch{}
        if (!el.paused) continue;
        const p = el.play && el.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
        state.stats.mediaResumed++; n++;
      } catch (e) { pushErr('resumeMedia', e); }
    }
    return n;
  }

  function pauseHiddenMedia() {
    let n = 0;
    try {
      // REGRA: v?deo N?O ? pausado. Apenas ?udio pode ser pausado.
      if (cfg.pauseAudioWhenHidden) {
        document.querySelectorAll('audio').forEach((a) => { n += pauseMediaEl(a, 'hidden'); });
      }
    } catch (e) { pushErr('pauseHiddenMedia', e); }
    return n;
  }

  // ----------------------------- timers próprios -----------------------------
  // registerTimer(id, resumeFn?): registra um timer já criado pela página/módulo.
  // registerTimer(fn, ms, type?): cria o intervalo/timeout, registra e retorna o id.
  // Ao ocultar a aba o timer é suspenso (clearInterval/clearTimeout); ao voltar,
  // é recriado via fn/ms ou via resumeFn() (que pode retornar o novo id).
  function registerTimer(idOrFn, msOrResume, type) {
    try {
      if (typeof idOrFn === 'function') {
        const fn = idOrFn;
        const ms = Math.max(0, Number(msOrResume) || 0);
        const t = type === 'timeout' ? 'timeout' : 'interval';
        const id = t === 'timeout' ? setTimeout(fn, ms) : setInterval(fn, ms);
        timers.set(id, { timerId: id, fn, ms, type: t, resume: null, paused: false });
        return id;
      }
      const id = idOrFn;
      if (id === null || id === undefined) return id;
      const resume = typeof msOrResume === 'function' ? msOrResume : null;
      timers.set(id, { timerId: id, fn: null, ms: null, type: 'interval', resume, paused: false });
      return id;
    } catch (e) { pushErr('registerTimer', e); return idOrFn; }
  }

  function clearTimer(id) {
    try {
      const entry = timers.get(id);
      if (entry) timers.delete(id);
      // limpa também o timer subjacente (era esse o pedido de quem chamou)
      try { clearInterval(id); } catch {}
      try { clearTimeout(id); } catch {}
      return !!entry;
    } catch (e) { pushErr('clearTimer', e); return false; }
  }

  function pauseRegisteredTimers() {
    let n = 0;
    for (const entry of timers.values()) {
      try {
        if (!entry || entry.paused || entry.timerId == null) continue;
        try { clearInterval(entry.timerId); } catch {}
        try { clearTimeout(entry.timerId); } catch {}
        entry.paused = true;
        state.stats.timersPaused++; n++;
      } catch (e) { pushErr('pauseTimer', e); }
    }
    return n;
  }

  function resumeRegisteredTimers() {
    let n = 0;
    for (const [key, entry] of timers.entries()) {
      try {
        if (!entry || !entry.paused) continue;
        let newId = null;
        if (typeof entry.resume === 'function') {
          const r = entry.resume();
          if (r !== null && r !== undefined) newId = r;
        } else if (typeof entry.fn === 'function') {
          newId = entry.type === 'timeout' ? setTimeout(entry.fn, entry.ms) : setInterval(entry.fn, entry.ms);
        }
        if (newId !== null && newId !== undefined) {
          timers.delete(key);
          entry.timerId = newId;
          timers.set(newId, entry);
        }
        entry.paused = false;
        state.stats.timersResumed++; n++;
      } catch (e) { pushErr('resumeTimer', e); }
    }
    return n;
  }

  // ----------------------------- mídia fora da tela -----------------------------
  function startObserver() {
    try {
      if (typeof IntersectionObserver !== 'function') return;
      if (!state.observer) {
      state.observer = new IntersectionObserver((entries) => {
        if (!cfg.enabled || !cfg.suspendOffscreenMedia) return;
        for (const entry of entries || []) {
          try {
            const el = entry.target;
            if (!el || el.tagName !== 'VIDEO') continue;
            const notVisible = entry.isIntersecting === false && entry.isVisible !== true;
            if (notVisible) pauseMediaEl(el, 'offscreen');
            else if (pausedMedia.has(el)) {
              // só retoma o que suspendemos por estar fora da tela nesta sessão
              pausedMedia.delete(el); try{ pausedMediaSet.delete(el); }catch{}
              if (el.paused) { const p = el.play && el.play(); if (p && p.catch) p.catch(() => {}); state.stats.mediaResumed++; }
            }
          } catch (e) { pushErr('observer', e); }
        }
      }, { threshold: 0 });
      }
      // observa v?deos existentes (idempotente; observar de novo ? seguro)
      document.querySelectorAll('video').forEach((v) => { try { state.observer.observe(v); } catch {} });
    } catch (e) { pushErr('startObserver', e); }
  }

  function stopObserver() {
    try { if (state.observer) state.observer.disconnect(); } catch {}
    state.observer = null;
  }

  // ----------------------------- visibilitychange -----------------------------
  function onVisibilityChange() {
    try {
      if (!cfg.enabled) return;
      const hidden = document.visibilityState === 'hidden' || document.hidden === true;
      if (hidden) {
        if (cfg.freezeAnimationsWhenHidden) freeze();
        if (cfg.suspendOffscreenMedia) pauseHiddenMedia();
        if (cfg.pauseTimersWhenHidden) pauseRegisteredTimers();
        log('aba oculta: congelado/pausado', { timers: timers.size, mediaPaused: pausedMediaSet.size });
      } else {
        unfreeze();
        resumePausedMedia();
        resumeRegisteredTimers();
        log('aba visível: retomado');
      }
    } catch (e) { pushErr('onVisibilityChange', e); }
  }

  function ensureListener() {
    try {
      if (state.listening) return;
      document.addEventListener('visibilitychange', onVisibilityChange);
      state.listening = true;
    } catch (e) { pushErr('ensureListener', e); }
  }

  // ----------------------------- scan (só contagens DOM honestas) -----------------------------
  function scan(root) {
    const report = {
      at: new Date().toISOString(),
      enabled: !!cfg.enabled,
      elements: 0, truncated: false,
      img: 0, video: 0, iframe: 0, canvas: 0, heavyNodes: 0,
      withBackdropFilter: 0, withAnimation: 0,
      playingMedia: 0, audibleMedia: 0, pausedByModule: (prunePausedMediaSet(), pausedMediaSet.size),
      registeredTimers: timers.size,
    };
    try {
      const scope = root && root.querySelectorAll ? root : document;
      const count = (sel) => { try { return scope.querySelectorAll(sel).length; } catch { return 0; } };
      report.img = count('img');
      report.video = count('video');
      report.iframe = count('iframe');
      report.canvas = count('canvas');
      report.heavyNodes = report.img + report.video + report.iframe + report.canvas;

      const all = scope.querySelectorAll ? Array.from(scope.querySelectorAll('*')) : [];
      report.elements = all.length;
      if (all.length > SCAN_ELEMENT_LIMIT) report.truncated = true;
      const limit = Math.min(all.length, SCAN_ELEMENT_LIMIT);
      for (let i = 0; i < limit; i++) {
        const el = all[i];
        try {
          const tag = (el.tagName || '').toLowerCase();
          if (tag === 'video' || tag === 'audio') {
            if (!el.paused) { report.playingMedia++; if (isAudible(el)) report.audibleMedia++; }
          }
          const cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
          if (cs) {
            if (cs.backdropFilter && cs.backdropFilter !== 'none') report.withBackdropFilter++;
            if (cs.animationName && cs.animationName !== 'none') report.withAnimation++;
          }
        } catch {}
      }
      state.stats.scans++;
      state.lastScan = report;
      if (cfg.enabled && cfg.suspendOffscreenMedia) startObserver();
      log('scan', report);
    } catch (e) { pushErr('scan', e); }
    return report;
  }

  // ----------------------------- apply / revert / config -----------------------------
  function apply() {
    try {
      if (!cfg.enabled) return getStatus();
      ensureStyle();
      ensureListener();
      if (cfg.suspendOffscreenMedia) startObserver();
      else stopObserver();
      if (document.visibilityState === 'hidden' || document.hidden === true) onVisibilityChange();
      log('apply');
    } catch (e) { pushErr('apply', e); }
    return getStatus();
  }

  function revert() {
    try {
      unfreeze();
      resumePausedMedia();
      resumeRegisteredTimers();
      stopObserver();
      removeStyle();
      log('revert');
    } catch (e) { pushErr('revert', e); }
    return getStatus();
  }

  function setConfig(patch) {
    try {
      const allowed = ['enabled', 'pauseTimersWhenHidden', 'freezeAnimationsWhenHidden', 'suspendOffscreenMedia', 'aggressive'];
      for (const k of allowed) {
        if (patch && Object.prototype.hasOwnProperty.call(patch, k)) cfg[k] = !!patch[k];
      }
      save();
      if (cfg.enabled) apply();
      else revert();
    } catch (e) { pushErr('setConfig', e); }
    return getStatus();
  }

  function getStatus() {
    return {
      name: 'extreme-ram-optimizer',
      enabled: !!cfg.enabled,
      aggressive: !!cfg.aggressive,
      hidden: document.visibilityState === 'hidden' || document.hidden === true,
      frozen: !!state.frozen,
      config: { ...cfg },
      registeredTimers: timers.size,
      pausedTimers: Array.from(timers.values()).filter((t) => t && t.paused).length,
      pausedMedia: pausedMediaSet.size,
      observing: !!state.observer,
      stats: { ...state.stats },
      lastScan: state.lastScan,
      errors: state.errors.slice(-8),
    };
  }

  function start() {
    if (state.started) return;
    state.started = true;
    apply();
    log('pronto.', { enabled: cfg.enabled, aggressive: cfg.aggressive });
  }

  const api = {
    name: 'extreme-ram-optimizer',
    scan: (root) => scan(root),
    getStatus,
    getConfig: () => ({ ...cfg }),
    setConfig,
    apply,
    revert,
    registerTimer,
    clearTimer,
  };

  try { if (typeof CTX.register === 'function') CTX.register('extreme-ram-optimizer', api); } catch (e) { pushErr('register', e); }
  try { window.__EXTENSIOON_EXTREME_RAM__ = api; } catch {}

  start();
})();
