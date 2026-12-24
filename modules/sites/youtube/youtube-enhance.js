/**
 * Módulo por site: YouTube
 * Otimiza e refina conteúdo no YouTube (feed, watch, shorts) para menor RAM/CPU.
 * - content-visibility em cards/comentários/renderers pesados
 * - lazy em thumbnails/iframes, preload metadata em vídeos
 * - reduz animações/efeitos caros (modo lite)
 * - pausa previews/mini players fora de visão (sem pausar o vídeo principal)
 * - integra com site-runtime
 */
(() => {
  const PROFILE = 'youtube';
  const CFG_KEY = 'youtube-enhance:config';
  const defaults = {
    enabled: true,
    liteMode: true,
    lazyThumbs: true,
    deferOffscreen: true,
    reduceFx: true,
    tamePreviews: true,
    shelveOffscreen: true,      // esconde se??es pesadas longe do viewport (menos layout/RAM de render)
    shelveMarginPx: 1600,
  };
  const cfg = Object.assign({}, defaults, (ctx.storage && ctx.storage.get(CFG_KEY)) || {});
  function save() { if (ctx.storage) ctx.storage.set(CFG_KEY, cfg); }
  function getRuntime() { return (ctx.state && ctx.state['site-runtime']) || window.__EXTENSIOON_SITE_RUNTIME__ || null; }

  const STYLE_ID = 'extensioon-youtube-enhance-style';
  function ensureStyle() {
    let st = document.getElementById(STYLE_ID);
    if (!st) { st = document.createElement('style'); st.id = STYLE_ID; (document.head || document.documentElement).appendChild(st); }
    st.textContent = cfg.enabled ? `
      /* Extensioon-SCRIPT: YouTube perf/lite */
      html.ext-yt-lite ytd-rich-item-renderer,
      html.ext-yt-lite ytd-video-renderer,
      html.ext-yt-lite ytd-compact-video-renderer,
      html.ext-yt-lite ytd-grid-video-renderer,
      html.ext-yt-lite ytd-reel-item-renderer,
      html.ext-yt-lite ytd-comment-thread-renderer,
      html.ext-yt-lite ytd-playlist-video-renderer {
        content-visibility: auto;
        contain-intrinsic-size: 1px 280px;
        contain: layout style paint;
      }
      html.ext-yt-lite #secondary,
      html.ext-yt-lite #related,
      html.ext-yt-lite ytd-watch-next-secondary-results-renderer {
        content-visibility: auto;
        contain-intrinsic-size: 1px 600px;
      }
      html.ext-yt-reducefx * { scroll-behavior: auto !important; }
      html.ext-yt-reducefx ytd-thumbnail-overlay-toggle-button-renderer,
      html.ext-yt-reducefx .ytp-animated-ellipsis { animation: none !important; transition: none !important; }
      html.ext-yt-lite img { image-rendering: auto; }
    ` : '';
  }

  function applyFlags() {
    const html = document.documentElement;
    if (!html) return;
    html.classList.toggle('ext-yt-lite', !!(cfg.enabled && cfg.liteMode));
    html.classList.toggle('ext-yt-reducefx', !!(cfg.enabled && cfg.reduceFx));
    ensureStyle();
  }

  function isMainPlayerVideo(v) {
    try {
      if (!v) return false;
      if (v.closest('.html5-video-player')) {
        if (location.pathname === '/watch' || location.pathname.startsWith('/shorts/') || location.pathname.startsWith('/live/')) return true;
      }
    } catch {}
    return false;
  }

  function enhanceThumbs(root) {
    if (!cfg.enabled || !cfg.lazyThumbs) return 0;
    let n = 0;
    const scope = root && root.querySelectorAll ? root : document;
    scope.querySelectorAll('img,iframe').forEach((el) => {
      if (el.__extYtMedia) return;
      el.__extYtMedia = true;
      try {
        const tag = el.tagName.toLowerCase();
        if (tag === 'img') {
          if (!el.getAttribute('loading')) el.setAttribute('loading', 'lazy');
          el.setAttribute('decoding', 'async');
          el.setAttribute('fetchpriority', 'low');
          n++;
        } else if (tag === 'iframe') {
          if (!el.getAttribute('loading')) el.setAttribute('loading', 'lazy');
          if (!el.getAttribute('referrerpolicy')) el.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
          n++;
        }
      } catch {}
    });
    return n;
  }

  function tamePreviews(root) {
    if (!cfg.enabled || !cfg.tamePreviews) return 0;
    let n = 0;
    const scope = root && root.querySelectorAll ? root : document;
    scope.querySelectorAll('video').forEach((v) => {
      try {
        if (isMainPlayerVideo(v)) return; // NUNCA tocar no player principal
        if (!v.__extYtPreview) {
          v.__extYtPreview = true;
          v.preload = 'metadata';
          if (!v.paused && v.muted) { v.pause(); n++; } // só previews mudos
        }
      } catch {}
    });
    return n;
  }

  const shelved = new WeakMap(); // el -> { ph, h }
  let shelveIO = null;

  function shelveSelectors() {
    // alvos pesados do YouTube (n?o incluir player principal)
    return [
      'ytd-comments#comments',
      '#secondary #related',
      'ytd-rich-section-renderer',
      'ytd-reel-shelf-renderer',
    ].join(',');
  }

  function ensureShelveObserver() {
    if (shelveIO || typeof IntersectionObserver !== 'function') return;
    const margin = Math.max(800, Number(cfg.shelveMarginPx) || 1600);
    shelveIO = new IntersectionObserver((entries) => {
      if (!cfg.enabled || !cfg.shelveOffscreen) return;
      for (const e of entries) {
        const el = e.target;
        if (!el) continue;
        if (e.isIntersecting) {
          unshelve(el);
        } else {
          // s? guarda se est? bem longe
          const r = e.boundingClientRect;
          const vh = window.innerHeight || 800;
          const far = r.bottom < -(margin) || r.top > (vh + margin);
          if (far) shelve(el);
        }
      }
    }, { root: null, rootMargin: margin + 'px 0px ' + margin + 'px 0px', threshold: 0 });
  }

  function shelve(el) {
    try {
      if (!el || shelved.has(el)) return;
      if (el.dataset.extShelved === '1') return;
      const rect = el.getBoundingClientRect();
      const h = Math.max(80, Math.round(rect.height || el.offsetHeight || 0));
      if (h < 80) return;
      const ph = document.createElement('div');
      ph.className = 'ext-yt-shelve-ph';
      ph.style.cssText = `height:${h}px;min-height:${h}px;content-visibility:auto;contain:strict;`;
      ph.dataset.extShelveFor = el.id || el.tagName.toLowerCase();
      el.style.display = 'none';
      el.dataset.extShelved = '1';
      el.parentNode && el.parentNode.insertBefore(ph, el);
      shelved.set(el, { ph, h });
    } catch {}
  }

  function unshelve(el) {
    try {
      const info = shelved.get(el);
      if (!info) {
        if (el && el.dataset && el.dataset.extShelved === '1') { el.style.display = ''; delete el.dataset.extShelved; }
        return;
      }
      if (info.ph && info.ph.parentNode) info.ph.parentNode.removeChild(info.ph);
      el.style.display = '';
      delete el.dataset.extShelved;
      shelved.delete(el);
    } catch {}
  }

  function scanShelve(root) {
    if (!cfg.enabled || !cfg.shelveOffscreen) return 0;
    ensureShelveObserver();
    if (!shelveIO) return 0;
    const scope = (root && root.querySelectorAll) ? root : document;
    let n = 0;
    try {
      scope.querySelectorAll(shelveSelectors()).forEach((el) => {
        if (el.__extYtShelveObs) return;
        el.__extYtShelveObs = true;
        shelveIO.observe(el);
        n++;
      });
    } catch {}
    return n;
  }

  function run(root) {
    if (!cfg.enabled) return { count: 0 };
    applyFlags();
    let count = 0;
    count += enhanceThumbs(root || document);
    count += tamePreviews(root || document);
    count += scanShelve(root || document);
    return { count };
  }

  function getStatus() { return { profile: PROFILE, enabled: !!cfg.enabled, config: { ...cfg }, host: location.host }; }
  const api = {
    name: 'youtube-enhance',
    getStatus,
    getConfig: () => ({ ...cfg }),
    setConfig: (patch) => { Object.assign(cfg, patch || {}); save(); run(document); return getStatus(); },
    run: () => run(document),
  };

  ctx.register('youtube-enhance', api);
  window.__EXTENSIOON_YOUTUBE_ENHANCE__ = api;

  const runtime = getRuntime();
  if (runtime && runtime.registerEnhancer) {
    runtime.registerEnhancer({ id: 'youtube-enhance', matchProfile: 'youtube', run: (root) => run(root || document) });
    (ctx.state.logger?.info || ctx.log)('youtube-enhance registrado no site-runtime.');
  } else {
    run(document);
    const obs = new MutationObserver((ms) => { for (const m of ms) for (const n of (m.addedNodes||[])) if (n && n.querySelectorAll) run(n); });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    (ctx.state.logger?.warn || ctx.log)('youtube-enhance rodando em fallback (site-runtime ausente).');
  }
})();
