/**
 * Módulo: site-runtime
 * Runtime avançado por site para otimizar/aprimorar conteúdo da página.
 * - Carrega por perfil (cada site tem pasta própria em referenced/ e modules/sites/)
 * - Aplica melhorias seguras no DOM (imagens, links, mídia, texto/renderização)
 * - Observa mudanças (SPA) e reaplica
 * - Permite que módulos por site registrem enhancers
 */
(() => {
  const ns = (name) => `site-runtime:${(APP_PROFILE_ID() || 'default')}:${name}`;
  function APP_PROFILE_ID() {
    try { return (ctx.profile && ctx.profile.id) || 'default'; } catch { return 'default'; }
  }

  const defaults = {
    enabled: true,
    enhanceImages: true,
    enhanceLinks: true,
    enhanceMedia: true,
    enhanceText: true,
    observeMutations: true,
    logActions: false,
  };

  function readCfg() {
    const out = { ...defaults };
    for (const k of Object.keys(defaults)) {
      const v = ctx.storage && ctx.storage.get(ns(k), undefined);
      if (v !== undefined && v !== null) out[k] = v;
    }
    // fallback global
    const g = (ctx.storage && ctx.storage.get('site-runtime:enabled', null));
    if (g === false) out.enabled = false;
    return out;
  }

  function writeCfg(patch) {
    for (const [k, v] of Object.entries(patch || {})) {
      if (ctx.storage) ctx.storage.set(ns(k), v);
    }
    Object.assign(cfg, patch || {});
    return getStatus();
  }

  const cfg = readCfg();
  const state = {
    started: false,
    observer: null,
    enhanced: { images: 0, links: 0, media: 0, text: 0, custom: 0 },
    errors: [],
    enhancers: [], // {id, matchProfile?, run(root, api)}
  };

  function logDebug(...a) {
    if (!cfg.logActions) return;
    (ctx.state.logger?.info || ctx.log)('[site-runtime]', ...a);
  }

  function pushError(e, where) {
    state.errors.push({ at: new Date().toISOString(), where, message: e && e.message ? e.message : String(e) });
    if (state.errors.length > 50) state.errors.splice(0, state.errors.length - 50);
  }

  function isEligibleElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript') return false;
    return true;
  }

  function enhanceImage(img) {
    if (!cfg.enhanceImages || !img || img.__extSrImg) return;
    try {
      if (!img.getAttribute('loading')) img.setAttribute('loading', 'lazy');
      if (!img.getAttribute('decoding')) img.setAttribute('decoding', 'async');
      // não mexe em imagens críticas sem dimensões conhecidas além de atributos seguros
      if (!img.getAttribute('fetchpriority') && (img.closest('main,article') || img.getBoundingClientRect().top < 200)) {
        // deixa o browser decidir; não forçar
      }
      img.__extSrImg = true;
      state.enhanced.images++;
    } catch (e) { pushError(e, 'enhanceImage'); }
  }

  function enhanceLink(a) {
    if (!cfg.enhanceLinks || !a || a.__extSrLink) return;
    try {
      const target = (a.getAttribute('target') || '').toLowerCase();
      if (target === '_blank') {
        const rel = (a.getAttribute('rel') || '').split(/\s+/).filter(Boolean);
        const set = new Set(rel.map((x) => x.toLowerCase()));
        set.add('noopener');
        set.add('noreferrer');
        a.setAttribute('rel', Array.from(set).join(' '));
      }
      a.__extSrLink = true;
      state.enhanced.links++;
    } catch (e) { pushError(e, 'enhanceLink'); }
  }

  function enhanceMedia(el) {
    if (!cfg.enhanceMedia || !el || el.__extSrMedia) return;
    try {
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'video' || tag === 'audio') {
        if (!el.getAttribute('preload')) el.setAttribute('preload', 'metadata');
        // não força autoplay/muted; apenas otimiza preload
      }
      if (tag === 'iframe') {
        if (!el.getAttribute('loading')) el.setAttribute('loading', 'lazy');
        if (!el.getAttribute('referrerpolicy')) el.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      }
      el.__extSrMedia = true;
      state.enhanced.media++;
    } catch (e) { pushError(e, 'enhanceMedia'); }
  }

  function enhanceTextContainer(root) {
    if (!cfg.enhanceText || !root || root.__extSrText) return;
    try {
      const doc = root.nodeType === 9 ? root : (root.ownerDocument || document);
      const html = doc.documentElement;
      if (html && !html.__extSrTextApplied) {
        html.style.setProperty('-webkit-font-smoothing', 'antialiased');
        html.style.setProperty('text-rendering', 'optimizeLegibility');
        html.__extSrTextApplied = true;
        state.enhanced.text++;
      }
      if (root.nodeType === 1) root.__extSrText = true;
    } catch (e) { pushError(e, 'enhanceTextContainer'); }
  }

  function runCustomEnhancers(root) {
    for (const enh of state.enhancers) {
      try {
        if (enh.matchProfile && enh.matchProfile !== APP_PROFILE_ID() && enh.matchProfile !== '*') continue;
        if (enh.enabled === false) continue;
        const r = enh.run(root, api);
        if (r && typeof r.count === 'number') state.enhanced.custom += r.count;
      } catch (e) { pushError(e, `enhancer:${enh.id || 'unknown'}`); }
    }
  }

  function scan(root) {
    if (!cfg.enabled) return;
    if (document.hidden) { state.__pendingScan = true; return; }
    const scope = (root && root.querySelectorAll) ? root : document;
    try { enhanceTextContainer(scope === document ? document : scope); } catch {}

    const imgs = scope.querySelectorAll ? scope.querySelectorAll('img') : [];
    imgs.forEach(enhanceImage);

    const links = scope.querySelectorAll ? scope.querySelectorAll('a[target]') : [];
    links.forEach(enhanceLink);

    const media = scope.querySelectorAll ? scope.querySelectorAll('video,audio,iframe') : [];
    media.forEach(enhanceMedia);

    runCustomEnhancers(scope);
  }

  function observe() {
    if (!cfg.observeMutations || state.observer || !document.documentElement) return;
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
        if (!node || (node.isConnected === false) || !isEligibleElement(node)) continue;
        if (node.tagName) {
          const tag = node.tagName.toLowerCase();
          if (tag === 'img') enhanceImage(node);
          else if (tag === 'a') enhanceLink(node);
          else if (tag === 'video' || tag === 'audio' || tag === 'iframe') enhanceMedia(node);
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
          if (isEligibleElement(node)) schedule(node);
        }
      }
    });
    state.observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function start() {
    if (state.started) return;
    state.started = true;
    scan(document);
    observe();
    document.addEventListener('visibilitychange', () => {
      if (!cfg.enabled) return;
      if (!document.hidden && state.__pendingScan) { state.__pendingScan = false; scan(document); }
    }, { passive: true });
    (ctx.state.logger?.info || ctx.log)('site-runtime pronto.', { profile: APP_PROFILE_ID(), enabled: cfg.enabled });
  }

  function stopObserver() {
    if (state.observer) { try { state.observer.disconnect(); } catch {} state.observer = null; }
  }

  function getStatus() {
    return {
      profile: APP_PROFILE_ID(),
      enabled: !!cfg.enabled,
      config: { ...cfg },
      enhanced: { ...state.enhanced },
      enhancers: state.enhancers.map((e) => ({ id: e.id, matchProfile: e.matchProfile || '*' })),
      errors: state.errors.slice(-10),
      observing: !!state.observer,
    };
  }

  const api = {
    name: 'site-runtime',
    start,
    scan: (root) => scan(root || document),
    getStatus,
    getConfig: () => ({ ...cfg }),
    setConfig: (patch) => { const r = writeCfg(patch || {}); if (cfg.enabled) { scan(document); observe(); } else { stopObserver(); } return r; },
    registerEnhancer: (enhancer) => {
      if (!enhancer || !enhancer.id || typeof enhancer.run !== 'function') throw new Error('Enhancer inválido (id + run)');
      state.enhancers.push(enhancer);
      if (cfg.enabled) {
        try { enhancer.run(document, api); } catch (e) { pushError(e, `enhancer:${enhancer.id}:init`); }
      }
      return true;
    },
    // utilitários para enhancers por site
    utils: {
      qsa: (sel, root = document) => Array.from((root || document).querySelectorAll(sel)),
      mark: (el, key) => { if (!el) return false; const k = '__extSr_' + key; if (el[k]) return false; el[k] = true; return true; },
      profileId: APP_PROFILE_ID,
    },
  };

  ctx.register('site-runtime', api);
  window.__EXTENSIOON_SITE_RUNTIME__ = api;
  start();
})();
