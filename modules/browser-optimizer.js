/**
 * Módulo: browser-optimizer
 * Otimizações "brutas" (seguras/configuráveis) para navegador/conteúdo:
 * - CSS de performance (content-visibility/contain/reduce-motion opcional)
 * - compactação de elementos (whitespace/atributos redundantes leves)
 * - hints de recursos (preconnect/dns-prefetch de origens já usadas)
 * - otimização de mídia/imagens/iframes/links (complementa site-runtime)
 * - comandos predefinidos (ex.: 1+3*+5$)
 *
 * Integrado ao menu principal via window.__EXTENSIOON_BROWSER_OPTIMIZER__.
 */
(() => {
  const PROFILE = () => (ctx.profile && ctx.profile.id) || 'default';
  const CFG_KEY = 'browser-optimizer:config';
  const defaults = {
    enabled: true,
    aggressive: false,
    ultra: false,
    contentVisibility: true,
    containLayout: true,
    reduceMotion: false,
    compactWhitespace: false,
    lazyMedia: true,
    hardenLinks: true,
    resourceHints: true,
    pauseOffscreenMedia: false,
    logActions: false,
  };

  const cfg = Object.assign({}, defaults, (ctx.storage && ctx.storage.get(CFG_KEY)) || {});
  function save() { if (ctx.storage) ctx.storage.set(CFG_KEY, cfg); }
  function log(...a) { if (cfg.logActions) ((ctx.state.logger && ctx.state.logger.info) || ctx.log)('[browser-optimizer]', ...a); }

  const state = {
    started: false,
    styleId: 'extensioon-browser-optimizer-style',
    hintStyleId: 'extensioon-browser-optimizer-hints',
    observer: null,
    stats: { scanned: 0, images: 0, links: 0, media: 0, compacted: 0, hinted: 0, paused: 0, styles: 0 },
    errors: [],
    lastCommand: '',
  };

  function pushErr(where, e) {
    state.errors.push({ at: new Date().toISOString(), where, message: e && e.message ? e.message : String(e) });
    if (state.errors.length > 40) state.errors.splice(0, state.errors.length - 40);
  }

  function ensureStyle() {
    try {
      let st = document.getElementById(state.styleId);
      if (!st) {
        st = document.createElement('style');
        st.id = state.styleId;
        (document.head || document.documentElement).appendChild(st);
      }
      const rules = [];
      if (cfg.contentVisibility) {
        rules.push(`
          img,video,iframe,canvas,picture,figure{content-visibility:auto;contain-intrinsic-size:1px 320px;}
          [data-ext-cv="off"]{content-visibility:visible;contain-intrinsic-size:auto;}
        `);
      }
      if (cfg.containLayout) {
        rules.push(`
          main,article,section,aside,footer,header,nav{contain:layout style paint;}
        `);
      }
      if (cfg.reduceMotion || cfg.ultra) {
        rules.push(`
          *,*::before,*::after{animation-duration:0.01ms !important;animation-iteration-count:1 !important;transition-duration:0.01ms !important;scroll-behavior:auto !important;}
        `);
      }
      if (cfg.ultra) {
        rules.push(`
          img{image-rendering:auto;}
          body{overflow-wrap:anywhere;word-break:break-word;}
          [data-ext-hide-heavy="1"]{filter:none !important;backdrop-filter:none !important;}
        `);
      }
      st.textContent = rules.join('\n');
      state.stats.styles = rules.length;
    } catch (e) { pushErr('ensureStyle', e); }
  }

  function removeStyle() {
    try { const st = document.getElementById(state.styleId); if (st) st.remove(); } catch {}
  }

  function isSkippable(el) {
    if (!el || el.nodeType !== 1) return true;
    const tag = (el.tagName || '').toLowerCase();
    return tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'meta';
  }

  function optimizeImage(img) {
    if (!img || img.__extBoImg) return 0;
    try {
      if (!img.getAttribute('loading')) img.setAttribute('loading', 'lazy');
      if (!img.getAttribute('decoding')) img.setAttribute('decoding', 'async');
      if (!img.getAttribute('fetchpriority')) {
        const r = img.getBoundingClientRect ? img.getBoundingClientRect() : null;
        if (r && r.top < 250 && r.bottom > 0) img.setAttribute('fetchpriority', 'high');
        else img.setAttribute('fetchpriority', 'low');
      }
      img.__extBoImg = true;
      state.stats.images++;
      return 1;
    } catch (e) { pushErr('optimizeImage', e); return 0; }
  }

  function optimizeLink(a) {
    if (!cfg.hardenLinks || !a || a.__extBoLink) return 0;
    try {
      const target = (a.getAttribute('target') || '').toLowerCase();
      if (target === '_blank') {
        const rel = new Set((a.getAttribute('rel') || '').split(/\s+/).filter(Boolean));
        rel.add('noopener'); rel.add('noreferrer');
        a.setAttribute('rel', Array.from(rel).join(' '));
      }
      // marca links externos para estilo/diagnóstico
      const href = a.getAttribute('href') || '';
      if (/^https?:/i.test(href)) {
        try {
          const u = new URL(href, location.href);
          if (u.origin !== location.origin) a.setAttribute('data-ext-external', '1');
        } catch {}
      }
      a.__extBoLink = true;
      state.stats.links++;
      return 1;
    } catch (e) { pushErr('optimizeLink', e); return 0; }
  }

  function optimizeMedia(el) {
    if (!cfg.lazyMedia || !el || el.__extBoMedia) return 0;
    try {
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'iframe') {
        if (!el.getAttribute('loading')) el.setAttribute('loading', 'lazy');
        if (!el.getAttribute('referrerpolicy')) el.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      } else if (tag === 'video' || tag === 'audio') {
        if (!el.getAttribute('preload')) el.setAttribute('preload', 'metadata');
        if (cfg.pauseOffscreenMedia && tag === 'video' && !el.paused) {
          const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
          if (r && (r.bottom < -200 || r.top > (window.innerHeight || 800) + 200)) {
            try { el.pause(); state.stats.paused++; } catch {}
          }
        }
      }
      el.__extBoMedia = true;
      state.stats.media++;
      return 1;
    } catch (e) { pushErr('optimizeMedia', e); return 0; }
  }

  function compactElement(root) {
    if (!cfg.compactWhitespace && !cfg.ultra) return 0;
    let n = 0;
    const scope = root && root.querySelectorAll ? root : document;
    // remove comentários soltos (apenas modo ultra/compact explícito)
    if (cfg.ultra || cfg.compactWhitespace) {
      try {
        const walker = document.createTreeWalker(scope === document ? (document.body || scope) : scope, NodeFilter.SHOW_COMMENT);
        const toRemove = [];
        while (walker.nextNode()) {
          const v = walker.currentNode && walker.currentNode.nodeValue || '';
          // preserva comentários condicionais/licenças curtas; remove comentários longos comuns de build/debug
          if (v.length > 40 || /debug|todo|eslint|prettier|webpack|vite/i.test(v)) toRemove.push(walker.currentNode);
          if (toRemove.length > 200) break;
        }
        for (const c of toRemove) { try { c.remove(); n++; state.stats.compacted++; } catch {} }
      } catch (e) { pushErr('compactComments', e); }
    }
    // compacta atributos vazios seguros
    try {
      const els = scope.querySelectorAll ? scope.querySelectorAll('[style],[class]') : [];
      let checked = 0;
      for (const el of els) {
        if (checked++ > 800) break;
        if (el.getAttribute('style') === '') { el.removeAttribute('style'); n++; state.stats.compacted++; }
        if (el.getAttribute('class') === '') { el.removeAttribute('class'); n++; state.stats.compacted++; }
      }
    } catch (e) { pushErr('compactAttrs', e); }
    return n;
  }

  function addResourceHints() {
    if (!cfg.resourceHints) return 0;
    let n = 0;
    try {
      const origins = new Map();
      const collect = (url) => {
        try {
          const u = new URL(url, location.href);
          if ((u.protocol === 'http:' || u.protocol === 'https:') && u.origin !== location.origin) {
            origins.set(u.origin, (origins.get(u.origin) || 0) + 1);
          }
        } catch {}
      };
      document.querySelectorAll('img[src],script[src],link[href],iframe[src],source[src]').forEach((el) => {
        collect(el.getAttribute('src') || el.getAttribute('href') || '');
      });
      const top = Array.from(origins.entries()).sort((a,b) => b[1]-a[1]).slice(0, 6);
      for (const [origin] of top) {
        const key = 'preconnect:' + origin;
        if (document.head && !document.head.querySelector(`link[data-ext-bo="${CSS.escape(key)}"]`)) {
          const l = document.createElement('link');
          l.rel = 'preconnect';
          l.href = origin;
          l.crossOrigin = 'anonymous';
          l.setAttribute('data-ext-bo', key);
          document.head.appendChild(l);
          n++; state.stats.hinted++;
        }
      }
    } catch (e) { pushErr('resourceHints', e); }
    return n;
  }

  function scan(root) {
    if (!cfg.enabled) return { scanned: 0 };
    if (document.hidden) { state.__pendingScan = true; return { scanned: 0, deferred: true }; }
    const scope = (root && root.querySelectorAll) ? root : document;
    let scanned = 0;
    try {
      const imgs = scope.querySelectorAll ? scope.querySelectorAll('img') : [];
      imgs.forEach((el) => { scanned += optimizeImage(el); });
      const links = scope.querySelectorAll ? scope.querySelectorAll('a[target],a[href^="http"]') : [];
      links.forEach((el) => { scanned += optimizeLink(el); });
      const media = scope.querySelectorAll ? scope.querySelectorAll('video,audio,iframe') : [];
      media.forEach((el) => { scanned += optimizeMedia(el); });
      if (cfg.compactWhitespace || cfg.ultra) scanned += compactElement(scope);
      state.stats.scanned += scanned;
    } catch (e) { pushErr('scan', e); }
    return { scanned };
  }

  function observe() {
    if (state.observer || !document.documentElement) return;
    let pending = new Set();
    let timer = 0;
    const MAX_PER_FLUSH = 300;

    const flush = () => {
      timer = 0;
      if (!cfg.enabled) { pending.clear(); return; }
      const batch = Array.from(pending);
      pending.clear();
      let n = 0;
      for (const node of batch) {
        if (!node || (node.isConnected === false) || isSkippable(node)) continue;
        if (node.tagName) {
          const tag = node.tagName.toLowerCase();
          if (tag === 'img') optimizeImage(node);
          else if (tag === 'a') optimizeLink(node);
          else if (tag === 'video' || tag === 'audio' || tag === 'iframe') optimizeMedia(node);
        }
        if (node.querySelectorAll) scan(node);
        n++;
        if (n >= MAX_PER_FLUSH) { pending.clear(); break; }
      }
    };

    const schedule = (node) => {
      if (!node) return;
      pending.add(node);
      if (timer) return;
      timer = setTimeout(flush, 200);
    };

    state.observer = new MutationObserver((mutations) => {
      if (!cfg.enabled) return;
      for (const m of mutations) {
        for (const node of (m.addedNodes || [])) {
          if (!isSkippable(node)) schedule(node);
        }
      }
    });
    state.observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function stopObserver() {
    if (state.observer) { try { state.observer.disconnect(); } catch {} state.observer = null; }
  }

  function setConfig(patch) {
    Object.assign(cfg, patch || {});
    save();
    if (cfg.enabled) { ensureStyle(); scan(document); observe(); }
    else { removeStyle(); stopObserver(); }
    return getStatus();
  }

  function getStatus() {
    return {
      name: 'browser-optimizer',
      profile: PROFILE(),
      enabled: !!cfg.enabled,
      aggressive: !!cfg.aggressive,
      ultra: !!cfg.ultra,
      config: { ...cfg },
      stats: { ...state.stats },
      observing: !!state.observer,
      lastCommand: state.lastCommand,
      errors: state.errors.slice(-8),
    };
  }

  // -------------------------
  // Comandos predefinidos
  // Sintaxe: números/nomes separados por + ; sufixos: * = agressivo/all, $ = executar
  // Ex.: "1+3*+5$" => scan + links/media + ultra (agressivo)
  // -------------------------
  const COMMANDS = {
    '1': { name: 'scan', run: () => { scan(document); addResourceHints(); return 'scan DOM'; } },
    '2': { name: 'images', run: () => { setConfig({ enabled: true, lazyMedia: true }); scan(document); return 'imagens otimizadas'; } },
    '3': { name: 'links-media', run: () => { setConfig({ enabled: true, hardenLinks: true, lazyMedia: true }); scan(document); return 'links/mídia otimizados'; } },
    '4': { name: 'audio', run: () => { const a = window.__EXTENSIOON_AUDIO_ENHANCER__; if (a && a.enable) { a.enable(); return 'audio enhancer ON'; } return 'audio enhancer indisponível'; } },
    '5': { name: 'ultra', run: () => { setConfig({ enabled: true, ultra: true, contentVisibility: true, containLayout: true, compactWhitespace: true, aggressive: true }); scan(document); return 'ultra otimização ON'; } },
    '6': { name: 'audio-boost', run: () => { const a = window.__EXTENSIOON_AUDIO_ENHANCER__; if (a && a.setPreset) { a.enable && a.enable(); a.setPreset('boost'); return 'audio preset boost'; } return 'audio enhancer indisponível'; } },
    '7': { name: 'status', run: () => JSON.stringify(getStatus()) },
    '8': { name: 'reset', run: () => { Object.assign(cfg, defaults); save(); removeStyle(); ensureStyle(); return 'config reset'; } },
    '9': { name: 'compact', run: () => { setConfig({ enabled: true, compactWhitespace: true }); return 'compactação DOM ON'; } },
    '0': { name: 'pause', run: () => { setConfig({ enabled: false }); return 'optimizer pausado'; } },
    'scan': { alias: '1' }, 'images': { alias: '2' }, 'links': { alias: '3' }, 'media': { alias: '3' },
    'audio': { alias: '4' }, 'ultra': { alias: '5' }, 'brutal': { alias: '5' }, 'boost': { alias: '6' },
    'status': { alias: '7' }, 'reset': { alias: '8' }, 'compact': { alias: '9' }, 'pause': { alias: '0' },
    'all': { alias: '*' },
  };

  function runCommand(raw) {
    const input = String(raw || '').trim();
    if (!input) return { ok: false, error: 'Comando vazio', help: helpCommands() };
    state.lastCommand = input;
    const normalized = input.replace(/[\$()]/g, '').trim();
    const aggressive = normalized.includes('*');
    const tokens = normalized.split(/[+\s,;|]+/).map((t) => t.trim().toLowerCase().replace(/\*/g, '')).filter(Boolean);
    const explicit = tokens.filter((t) => t !== 'all');
    const out = [];
    const runOne = (tok) => {
      const key = (COMMANDS[tok] && COMMANDS[tok].alias) ? COMMANDS[tok].alias : tok;
      if (key === '*') return;
      const cmd = COMMANDS[key];
      if (!cmd || typeof cmd.run !== 'function') { out.push({ token: tok, ok: false, error: 'comando desconhecido' }); return; }
      try { out.push({ token: tok, name: cmd.name, ok: true, result: cmd.run({ aggressive }) }); }
      catch (e) { out.push({ token: tok, name: cmd.name, ok: false, error: e && e.message ? e.message : String(e) }); }
    };

    if (aggressive) {
      // '*' ativa modo agressivo; se não houver tokens explícitos, usa combo bruto padrão.
      if (explicit.length === 0) ['1','2','3','5'].forEach(runOne);
      else explicit.forEach(runOne);
      if (cfg.aggressive !== true) setConfig({ aggressive: true });
    } else {
      explicit.forEach(runOne);
    }

    if (!out.length) out.push({ ok: false, error: 'Nenhum comando executado', help: helpCommands() });
    log('command', input, out);
    return { ok: out.every((x) => x.ok !== false), input, aggressive, results: out, status: getStatus() };
  }

  function helpCommands() {
    return 'Comandos: 1=scan 2=imagens 3=links/mídia 4=audio 5=ultra 6=audio-boost 7=status 8=reset 9=compact 0=pause | combinadores: + sequencia, * agressivo/all, $ executa. Ex: 1+3*+5$';
  }

  const api = {
    name: 'browser-optimizer',
    start,
    scan: (root) => scan(root || document),
    getStatus,
    getConfig: () => ({ ...cfg }),
    setConfig,
    runCommand,
    helpCommands,
    enable: () => setConfig({ enabled: true }),
    disable: () => setConfig({ enabled: false }),
    ultra: (on = true) => setConfig({ enabled: true, ultra: !!on, aggressive: !!on, compactWhitespace: !!on, contentVisibility: true, containLayout: true }),
  };

  function start() {
    if (state.started) return;
    state.started = true;
    if (cfg.enabled) {
      ensureStyle();
      addResourceHints();
      scan(document);
      observe();
    }
    document.addEventListener('visibilitychange', () => {
      if (!cfg.enabled) return;
      if (!document.hidden && state.__pendingScan) { state.__pendingScan = false; scan(document); }
    }, { passive: true });
    (ctx.state.logger && ctx.state.logger.info || ctx.log)('browser-optimizer pronto.', { profile: PROFILE(), enabled: cfg.enabled, ultra: cfg.ultra });
  }

  // registra no runtime (aprimoramento por site / gen?rico)
  ctx.register('browser-optimizer', api);
  window.__EXTENSIOON_BROWSER_OPTIMIZER__ = api;

  const runtime = (ctx.state && ctx.state['site-runtime']) || window.__EXTENSIOON_SITE_RUNTIME__ || null;
  if (runtime && runtime.registerEnhancer) {
    runtime.registerEnhancer({
      id: 'browser-optimizer',
      matchProfile: '*',
      run: (root) => {
        if (!cfg.enabled) return { count: 0 };
        const r = scan(root || document);
        return { count: r.scanned || 0 };
      },
    });
    // runtime j? observa; evita observer duplicado (economia de RAM/CPU)
    if (cfg.enabled) { ensureStyle(); addResourceHints(); scan(document); }
    state.started = true;
    log('integrado ao site-runtime (sem observer duplicado)');
  } else {
    // fallback: sem runtime, observa por conta pr?pria
    start();
    log('rodando sem site-runtime (fallback ok)');
  }
})();