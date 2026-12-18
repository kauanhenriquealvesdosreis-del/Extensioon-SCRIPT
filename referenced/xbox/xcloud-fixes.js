/**
 * Módulo: xcloud-fixes
 * Correções/diagnóstico conservadores para play.xbox.com (xCloud).
 * Não bloqueia telemetria da Microsoft nem altera o player de forma invasiva.
 */
(() => {
  const CFG_KEY = 'xcloudFixes';
  const defaults = {
    blockBeforeUnloadPrompt: false, // desligado por padrão (seguro)
    captureWindowErrors: true,
    logStreamStatus: true,
  };

  const cfg = Object.assign({}, defaults, (ctx.storage && ctx.storage.get(CFG_KEY)) || {});
  const state = {
    errors: [],
    lastStream: null,
    beforeUnloadPatched: false,
  };

  function saveCfg() {
    if (ctx.storage) ctx.storage.set(CFG_KEY, cfg);
  }

  function pushError(entry) {
    state.errors.push(entry);
    if (state.errors.length > 100) state.errors.splice(0, state.errors.length - 100);
    const bridge = ctx.state && ctx.state['xbox-ai-bridge'];
    if (bridge && typeof bridge.getLogs === 'function') {
      // já temos captura de console no bridge; só registra também no console
    }
    (ctx.state.logger?.warn || ctx.log)('[xcloud-fixes]', entry.type, entry.message);
  }

  function hookErrors() {
    if (!cfg.captureWindowErrors || window.__EXTENSIOON_XCLOUD_ERROR_HOOK__) return;
    window.__EXTENSIOON_XCLOUD_ERROR_HOOK__ = true;

    window.addEventListener('error', (ev) => {
      pushError({
        type: 'error',
        message: ev && ev.message ? ev.message : String(ev),
        source: ev && ev.filename ? ev.filename : '',
        line: ev && ev.lineno ? ev.lineno : 0,
        at: new Date().toISOString(),
      });
    });

    window.addEventListener('unhandledrejection', (ev) => {
      const reason = ev && ev.reason;
      const msg = reason && reason.message ? reason.message : (typeof reason === 'string' ? reason : JSON.stringify(reason));
      pushError({
        type: 'unhandledrejection',
        message: msg || 'unhandled rejection',
        at: new Date().toISOString(),
      });
    });
  }

  function patchBeforeUnload() {
    if (!cfg.blockBeforeUnloadPrompt || state.beforeUnloadPatched) return;
    state.beforeUnloadPatched = true;
    window.addEventListener('beforeunload', (e) => {
      // Evita prompt acidental; não interfere no fechamento forçado do navegador.
      try { e.stopImmediatePropagation(); } catch {}
    }, true);
    (ctx.state.logger?.info || ctx.log)('xcloud-fixes: beforeunload guard ativo (configurável).');
  }

  function getStreamStatus() {
    const videos = Array.from(document.querySelectorAll('video'));
    const best = videos
      .map((v) => ({ el: v, area: (v.clientWidth || 0) * (v.clientHeight || 0) }))
      .sort((a, b) => b.area - a.area)[0];
    const v = best ? best.el : null;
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

  function getStatus() {
    return {
      href: location.href,
      config: { ...cfg },
      errorsCaptured: state.errors.length,
      lastError: state.errors[state.errors.length - 1] || null,
      stream: getStreamStatus(),
    };
  }

  function setConfig(patch = {}) {
    Object.assign(cfg, patch || {});
    saveCfg();
    if (cfg.blockBeforeUnloadPrompt) patchBeforeUnload();
    return { ...cfg };
  }

  hookErrors();
  patchBeforeUnload();
  if (cfg.logStreamStatus) {
    setTimeout(() => {
      const s = getStreamStatus();
      (ctx.state.logger?.info || ctx.log)('xcloud-fixes: stream status', s);
    }, 3000);
  }

  const api = {
    name: 'xcloud-fixes',
    getStatus,
    getStreamStatus,
    getErrors: (limit = 50) => state.errors.slice(Math.max(0, state.errors.length - limit)),
    clearErrors: () => { state.errors.length = 0; },
    getConfig: () => ({ ...cfg }),
    setConfig,
  };

  ctx.register('xcloud-fixes', api);
  window.__EXTENSIOON_XCLOUD_FIXES__ = api;
  (ctx.state.logger?.info || ctx.log)('xcloud-fixes pronto.');
})();
