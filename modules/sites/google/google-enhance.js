/**
 * Módulo por site: Google
 * Aprimora conteúdo renderizado nas páginas Google (melhor leitura/mídia/links) de forma segura.
 * Depende do site-runtime (modules/site-runtime.js).
 */
(() => {
  const PROFILE = 'google';
  const CFG_KEY = 'google-enhance:config';
  const defaults = {
    enabled: true,
    readability: true,
    cleanLinks: true,
    mediaHints: true,
  };

  const cfg = Object.assign({}, defaults, (ctx.storage && ctx.storage.get(CFG_KEY)) || {});
  function save() { if (ctx.storage) ctx.storage.set(CFG_KEY, cfg); }

  function getRuntime() {
    return (ctx.state && ctx.state['site-runtime']) || window.__EXTENSIOON_SITE_RUNTIME__ || null;
  }

  function ensureStyle() {
    if (document.getElementById('extensioon-google-enhance-style')) return;
    const st = document.createElement('style');
    st.id = 'extensioon-google-enhance-style';
    st.textContent = `
      /* Extensioon-SCRIPT: Google readability tweaks (safe/additive) */
      html.extensioon-google-enhance body {
        -webkit-font-smoothing: antialiased;
        text-rendering: optimizeLegibility;
      }
      html.extensioon-google-enhance #search a h3,
      html.extensioon-google-enhance a h3 {
        line-height: 1.3;
      }
      html.extensioon-google-enhance #rso,
      html.extensioon-google-enhance #search {
        --ext-line: 1.55;
      }
      html.extensioon-google-enhance #rso .VwiC3b,
      html.extensioon-google-enhance #rso [data-sncf],
      html.extensioon-google-enhance #search .VwiC3b {
        line-height: var(--ext-line) !important;
      }
      html.extensioon-google-enhance img {
        image-rendering: auto;
      }
      html.extensioon-google-enhance main,
      html.extensioon-google-enhance #center_col {
        min-width: 0;
      }
    `;
    (document.head || document.documentElement).appendChild(st);
  }

  function applyReadability() {
    if (!cfg.readability) return 0;
    ensureStyle();
    const html = document.documentElement;
    if (html.classList.contains('extensioon-google-enhance')) return 0;
    html.classList.add('extensioon-google-enhance');
    return 1;
  }

  function enhanceLinks(root) {
    if (!cfg.cleanLinks) return 0;
    let n = 0;
    const scope = root && root.querySelectorAll ? root : document;
    scope.querySelectorAll('a[href]').forEach((a) => {
      if (a.__extGoogleLink) return;
      a.__extGoogleLink = true;
      try {
        const href = a.getAttribute('href') || '';
        // links externos em nova aba: reforça noopener
        if (a.target === '_blank') {
          const rel = new Set((a.getAttribute('rel') || '').split(/\s+/).filter(Boolean));
          rel.add('noopener'); rel.add('noreferrer');
          a.setAttribute('rel', Array.from(rel).join(' '));
        }
        // otimiza links de resultado com texto longo (não altera href)
        if (href.startsWith('http') && !href.includes('google.')) {
          a.setAttribute('data-ext-outbound', '1');
        }
        n++;
      } catch {}
    });
    return n;
  }

  function enhanceMedia(root) {
    if (!cfg.mediaHints) return 0;
    let n = 0;
    const scope = root && root.querySelectorAll ? root : document;
    scope.querySelectorAll('img,video,iframe').forEach((el) => {
      if (el.__extGoogleMedia) return;
      el.__extGoogleMedia = true;
      try {
        const tag = el.tagName.toLowerCase();
        if (tag === 'img') {
          if (!el.getAttribute('decoding')) el.setAttribute('decoding', 'async');
          if (!el.getAttribute('loading') && el.getBoundingClientRect().top > 300) el.setAttribute('loading', 'lazy');
          n++;
        } else if (tag === 'iframe') {
          if (!el.getAttribute('loading')) el.setAttribute('loading', 'lazy');
          n++;
        } else if (tag === 'video') {
          if (!el.getAttribute('preload')) el.setAttribute('preload', 'metadata');
          n++;
        }
      } catch {}
    });
    return n;
  }

  function run(root) {
    if (!cfg.enabled) return { count: 0 };
    let count = 0;
    count += applyReadability();
    count += enhanceLinks(root || document);
    count += enhanceMedia(root || document);
    return { count };
  }

  function getStatus() {
    return { profile: PROFILE, enabled: !!cfg.enabled, config: { ...cfg }, host: location.host };
  }

  const api = {
    name: 'google-enhance',
    getStatus,
    getConfig: () => ({ ...cfg }),
    setConfig: (patch) => { Object.assign(cfg, patch || {}); save(); run(document); return getStatus(); },
    run: () => run(document),
  };

  ctx.register('google-enhance', api);
  window.__EXTENSIOON_GOOGLE_ENHANCE__ = api;

  const runtime = getRuntime();
  if (runtime && runtime.registerEnhancer) {
    runtime.registerEnhancer({ id: 'google-enhance', matchProfile: 'google', run: (root) => run(root || document) });
    (ctx.state.logger?.info || ctx.log)('google-enhance registrado no site-runtime.');
  } else {
    // fallback: roda sozinho se runtime não estiver presente
    run(document);
    const obs = new MutationObserver((ms) => { for (const m of ms) for (const n of (m.addedNodes||[])) if (n && n.querySelectorAll) run(n); });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    (ctx.state.logger?.warn || ctx.log)('google-enhance rodando em fallback (site-runtime ausente).');
  }
})();
