/**
 * Módulo: xcloud-fixes
 * Correções/diagnóstico conservadores para play.xbox.com (xCloud).
 * Não bloqueia telemetria da Microsoft nem altera o player de forma invasiva.
 */
(() => {
  if (window.__EXTENSIOON_XCLOUD_FIXES__ && window.__EXTENSIOON_XCLOUD_FIXES__.__installed) return;

  const CFG_KEY = 'xcloudFixes';
  const defaults = {
    enabled: true,
    blockBeforeUnloadPrompt: false, // desligado por padrão (seguro)
    captureWindowErrors: true,
    logStreamStatus: true,
    perfStyle: true, // CSS leve de performance para UI do xCloud
    maxErrors: 60,
  };

  const cfg = Object.assign({}, defaults, (ctx.storage && ctx.storage.get(CFG_KEY)) || {});
  const state = {
    errors: [],
    lastStream: null,
    beforeUnloadPatched: false,
    styleApplied: false,
    disposed: false,
  };

  function saveCfg() { try { if (ctx.storage) ctx.storage.set(CFG_KEY, cfg); } catch {} }

  function pushError(entry) {
    if (!cfg.enabled) return;
    state.errors.push(entry);
    const max = Math.max(20, Number(cfg.maxErrors) || 60);
    if (state.errors.length > max) state.errors.splice(0, state.errors.length - max);
    try { (ctx.state.logger?.warn || ctx.log)('[xcloud-fixes]', entry.type, entry.message); } catch {}
  }

  function hookErrors() {
    if (!cfg.captureWindowErrors || window.__EXTENSIOON_XCLOUD_ERROR_HOOK__) return;
    window.__EXTENSIOON_XCLOUD_ERROR_HOOK__ = true;

    window.addEventListener('error', (ev) => {
      try {
        pushError({
          type: 'error',
          message: ev && ev.message ? String(ev.message).slice(0, 800) : String(ev),
          source: ev && ev.filename ? String(ev.filename).slice(0, 300) : '',
          line: ev && ev.lineno ? ev.lineno : 0,
          at: new Date().toISOString(),
        });
      } catch {}
    });

    window.addEventListener('unhandledrejection', (ev) => {
      try {
        const reason = ev && ev.reason;
        const msg = reason && reason.message ? reason.message : (typeof reason === 'string' ? reason : JSON.stringify(reason));
        pushError({ type: 'unhandledrejection', message: String(msg || 'unhandled rejection').slice(0, 800), at: new Date().toISOString() });
      } catch {}
    });
  }

  function patchBeforeUnload() {
    if (!cfg.blockBeforeUnloadPrompt || state.beforeUnloadPatched) return;
    state.beforeUnloadPatched = true;
    window.addEventListener('beforeunload', (e) => {
      try { e.stopImmediatePropagation(); } catch {}
    }, true);
    try { (ctx.state.logger?.info || ctx.log)('xcloud-fixes: beforeunload guard ativo (configurável).'); } catch {}
  }

  function getStreamStatus() {
    const videos = Array.from(document.querySelectorAll('video'));
    let best = null;
    let bestArea = 0;
    for (const v of videos) {
      const area = (v.clientWidth || 0) * (v.clientHeight || 0);
      if (area >= bestArea) { best = v; bestArea = area; }
    }
    const v = best;
    const status = v ? {
      found: true,
      readyState: v.readyState,
      paused: v.paused,
      ended: v.ended,
      currentTime: Number(v.currentTime || 0),
      videoWidth: v.videoWidth || 0,
      videoHeight: v.videoHeight || 0,
      src: (v.currentSrc || v.src || '').slice(0, 160),
    } : { found: false };
    state.lastStream = { ...status, at: new Date().toISOString() };
    return state.lastStream;
  }

  function ensurePerfStyle() {
    const id = 'extensioon-xcloud-perf-style';
    let st = document.getElementById(id);
    if (!cfg.enabled || !cfg.perfStyle) { if (st) st.remove(); state.styleApplied = false; return; }
    if (!st) { st = document.createElement('style'); st.id = id; (document.head || document.documentElement).appendChild(st); }
    st.textContent = `
      /* Extensioon-SCRIPT: xCloud perf (leve, sem mexer no stream) */
      [class*="GameCard"], [class*="GameItem"], [class*="game-card"], [class*="CollectionLayout"] > * {
        content-visibility: auto;
        contain-intrinsic-size: 1px 220px;
      }
      nav, aside, [role="navigation"] { contain: layout style; }
      img { image-rendering: auto; }
    `;
    state.styleApplied = true;
  }

  function getStatus() {
    return {
      href: location.href,
      config: { ...cfg },
      errorsCaptured: state.errors.length,
      lastError: state.errors[state.errors.length - 1] || null,
      stream: getStreamStatus(),
      perfStyle: state.styleApplied,
    };
  }

  function setConfig(patch = {}) {
    Object.assign(cfg, patch || {});
    saveCfg();
    if (cfg.blockBeforeUnloadPrompt) patchBeforeUnload();
    ensurePerfStyle();
    return { ...cfg };
  }

  function dispose() { state.disposed = true; }

  hookErrors();
  patchBeforeUnload();
  ensurePerfStyle();

  // log de stream: só uma vez, e só se aba visível (economia)
  if (cfg.logStreamStatus) {
    setTimeout(() => {
      if (state.disposed || document.hidden) return;
      try {
        const s = getStreamStatus();
        (ctx.state.logger?.info || ctx.log)('xcloud-fixes: stream status', s);
      } catch {}
    }, 3500);
  }

  const api = {
    __installed: true,
    name: 'xcloud-fixes',
    getStatus,
    getStreamStatus,
    getErrors: (limit = 50) => state.errors.slice(Math.max(0, state.errors.length - Math.max(0, Number(limit) || 0))),
    clearErrors: () => { state.errors.length = 0; },
    getConfig: () => ({ ...cfg }),
    setConfig,
    dispose,
  };

  ctx.register('xcloud-fixes', api);
  window.__EXTENSIOON_XCLOUD_FIXES__ = api;
  try { (ctx.state.logger?.info || ctx.log)('xcloud-fixes pronto.'); } catch {}
})();
