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

  function run(root) {
    if (!cfg.enabled) return { count: 0 };
    applyFlags();
    let count = 0;
    count += enhanceThumbs(root || document);
    count += tamePreviews(root || document);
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
