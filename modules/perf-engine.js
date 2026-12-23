/**
 * Módulo: perf-engine (Framework/Engine de performance em tempo real)
 * - Scheduler adaptativo (idle + frame budget) para tarefas não-críticas.
 * - Observa long tasks / heap (quando disponível) e aplica modo de pressão.
 * - Orquestra os outros módulos (RAM/optimizer/runtime) em tempo real.
 * - NÃO controla hardware diretamente (GPU/CPU) — aplica otimizações reais de browser/DOM/CSS/JS.
 * - API: window.__VESSIE_PERF_ENGINE__
 */
(() => {
  'use strict';

  const ID = 'perf-engine';
  const STORE_KEY = 'perf-engine:config';
  const DEFAULTS = {
    enabled: true,
    auto: true,                 // adapta em tempo real
    targetFps: 60,
    frameBudgetMs: 8,           // orçamento por frame para tarefas da fila
    longTaskMs: 50,
    memoryPressureMb: 512,      // heurística (quando performance.memory existe)
    domNodePressure: 3500,
    aggressiveOnPressure: true,
    throttleMutationsOnPressure: true,
    reduceFxOnPressure: true,
    logActions: false,
  };

  function readConfig(storage) {
    try { const raw = storage?.get?.(STORE_KEY, null); return (raw && typeof raw === 'object') ? { ...DEFAULTS, ...raw } : { ...DEFAULTS }; }
    catch { return { ...DEFAULTS }; }
  }
  function writeConfig(storage, cfg) { try { storage?.set?.(STORE_KEY, cfg); } catch {} }

  function createApi(loaderCtx) {
    const storage = loaderCtx?.storage || { get: () => null, set: () => false };
    const fallbackLog = loaderCtx?.log || console.log;
    let cfg = readConfig(storage);
    const log = (...a) => { try { if (cfg.logActions) fallbackLog('[PerfEngine]', ...a); } catch {} };

    const state = {
      started: false, disposed: false, pressure: 'normal', // normal | high | critical
      lastLongTaskAt: 0, longTasks: 0, lastTick: 0, fps: 0,
      queue: [], running: false, rafId: 0, idleId: 0, intervalId: 0,
      metrics: { heapUsedMb: null, heapLimitMb: null, domNodes: 0, longTasks: 0, mode: 'normal' },
      styleId: 'vessie-perf-engine-style',
    };

    function now() { return (performance && performance.now) ? performance.now() : Date.now(); }

    function getHeapMb() {
      try {
        const m = performance && performance.memory;
        if (!m) return null;
        return { used: Math.round(m.usedJSHeapSize / 1048576), limit: Math.round(m.jsHeapSizeLimit / 1048576) };
      } catch { return null; }
    }

    function countDomNodes() {
      try { return document.getElementsByTagName('*').length; } catch { return 0; }
    }

    function sampleMetrics() {
      const heap = getHeapMb();
      state.metrics.heapUsedMb = heap ? heap.used : null;
      state.metrics.heapLimitMb = heap ? heap.limit : null;
      state.metrics.domNodes = countDomNodes();
      state.metrics.longTasks = state.longTasks;
      state.metrics.mode = state.pressure;
      return { ...state.metrics };
    }

    function computePressure() {
      const m = sampleMetrics();
      let score = 0;
      if (m.heapUsedMb != null && m.heapUsedMb >= cfg.memoryPressureMb) score += 2;
      if (m.heapUsedMb != null && m.heapLimitMb && m.heapUsedMb / Math.max(1, m.heapLimitMb) > 0.75) score += 2;
      if (m.domNodes >= cfg.domNodePressure) score += 1;
      if (m.domNodes >= cfg.domNodePressure * 2) score += 1;
      if (state.longTasks > 5) score += 1;
      if (state.longTasks > 15) score += 1;
      if (score >= 4) return 'critical';
      if (score >= 2) return 'high';
      return 'normal';
    }

    function ensureStyle() {
      try {
        let st = document.getElementById(state.styleId);
        if (!st) { st = document.createElement('style'); st.id = state.styleId; (document.head || document.documentElement).appendChild(st); }
        return st;
      } catch { return null; }
    }

    function applyPressureMode(mode) {
      state.pressure = mode;
      state.metrics.mode = mode;
      const root = document.documentElement;
      if (root) root.dataset.vessiePerf = mode;
      const st = ensureStyle();
      if (!st) return;

      if (mode === 'normal') {
        st.textContent = `
          html[data-vessie-perf="normal"] img, html[data-vessie-perf="normal"] video, html[data-vessie-perf="normal"] iframe { content-visibility: auto; }
        `;
        return;
      }

      const hard = mode === 'critical';
      st.textContent = `
        html[data-vessie-perf] * { scroll-behavior: auto !important; }
        html[data-vessie-perf] img, html[data-vessie-perf] video, html[data-vessie-perf] iframe, html[data-vessie-perf] canvas { content-visibility: auto; contain-intrinsic-size: 1px 240px; }
        ${hard ? `html[data-vessie-perf="critical"] *, html[data-vessie-perf="critical"] *::before, html[data-vessie-perf="critical"] *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; }` : ''}
        ${hard ? `html[data-vessie-perf="critical"] body { text-rendering: optimizeSpeed !important; }` : ''}
      `;

      // Orquestra módulos existentes (tempo real)
      try {
        const ram = window.__VESSIE_BROWSER_RAM_OPT__;
        if (ram && ram.setConfig) {
          ram.setConfig({ enabled: true, viewportUnload: true, restoreMarginPx: hard ? 250 : 450, pauseOffscreenAudio: true, unloadIframes: true, unloadImages: true });
          if (ram.runNow) ram.runNow();
        }
      } catch {}
      try {
        const bo = window.__EXTENSIOON_BROWSER_OPTIMIZER__;
        if (bo && bo.setConfig) {
          bo.setConfig({ enabled: true, aggressive: true, ultra: hard, contentVisibility: true, containLayout: true, reduceMotion: hard, compactWhitespace: hard, lazyMedia: true, hardenLinks: true, resourceHints: !hard });
        }
      } catch {}
      try {
        const rt = window.__EXTENSIOON_SITE_RUNTIME__;
        if (rt && rt.setConfig && hard) {
          rt.setConfig({ observeMutations: true, enhanceImages: true, enhanceLinks: true, enhanceMedia: true, enhanceText: false });
        }
      } catch {}
    }

    function tick() {
      if (state.disposed || !cfg.enabled) return;
      const mode = cfg.auto ? computePressure() : 'normal';
      if (mode !== state.pressure) {
        log('pressure ->', mode, sampleMetrics());
        applyPressureMode(mode);
      }
    }

    // Fila de tarefas com orçamento de frame (não bloqueia UI)
    function enqueue(fn, label) {
      if (typeof fn !== 'function') return false;
      state.queue.push({ fn, label: label || 'task' });
      schedulePump();
      return true;
    }

    function schedulePump() {
      if (state.running || state.disposed) return;
      if (typeof requestIdleCallback === 'function') {
        state.idleId = requestIdleCallback(pump, { timeout: 500 });
      } else {
        state.rafId = requestAnimationFrame(pump);
      }
    }

    function pump(deadline) {
      state.idleId = 0; state.rafId = 0; state.running = true;
      const budget = Math.max(2, Number(cfg.frameBudgetMs) || 8);
      const start = now();
      while (state.queue.length) {
        const hasTime = deadline && typeof deadline.timeRemaining === 'function'
          ? deadline.timeRemaining() > 1
          : (now() - start) < budget;
        if (!hasTime) break;
        const job = state.queue.shift();
        try { job.fn(); } catch (e) { /* não derruba engine */ }
      }
      state.running = false;
      if (state.queue.length) schedulePump();
    }

    function observeLongTasks() {
      try {
        if (typeof PerformanceObserver !== 'function') return;
        const po = new PerformanceObserver((list) => {
          try {
            for (const entry of (list.getEntries() || [])) {
              if (entry.duration >= (Number(cfg.longTaskMs) || 50)) {
                state.longTasks++;
                state.metrics.longTasks = state.longTasks;
                state.lastLongTaskAt = Date.now();
              }
            }
          } catch {}
        });
        po.observe({ entryTypes: ['longtask'] });
        state._longTaskObserver = po;
      } catch {}
    }

    function start() {
      if (state.started || state.disposed) return;
      state.started = true;
      cfg = readConfig(storage);
      if (!cfg.enabled) return;
      observeLongTasks();
      applyPressureMode('normal');
      sampleMetrics();
            state.intervalId = setInterval(() => {
        if (document.hidden) return; // economia: n?o trabalhar com aba oculta
        // decai contador de long tasks para manter adapta??o responsiva
        state.longTasks = Math.max(0, Math.floor(state.longTasks * 0.6));
        tick();
      }, 5000);
      document.addEventListener('visibilitychange', () => {
        if (!cfg.enabled) return;
        if (!document.hidden) { state.longTasks = Math.max(0, Math.floor(state.longTasks * 0.3)); tick(); }
      }, { passive: true });
      // tick inicial
      setTimeout(tick, 800);
      log('ativo', { auto: cfg.auto, budgetMs: cfg.frameBudgetMs });
    }

    function stop() {
      state.disposed = true;
      try { if (state.intervalId) clearInterval(state.intervalId); } catch {}
      try { if (state._longTaskObserver) state._longTaskObserver.disconnect(); } catch {}
      try { if (state.idleId && typeof cancelIdleCallback === 'function') cancelIdleCallback(state.idleId); } catch {}
      try { if (state.rafId) cancelAnimationFrame(state.rafId); } catch {}
      const st = document.getElementById(state.styleId); if (st) st.remove();
      if (document.documentElement) delete document.documentElement.dataset.vessiePerf;
    }

    function setConfig(patch) {
      cfg = { ...readConfig(storage), ...(patch || {}) };
      writeConfig(storage, cfg);
      if (cfg.enabled && !state.started) { state.disposed = false; start(); }
      if (!cfg.enabled) applyPressureMode('normal');
      tick();
      return { ...cfg };
    }

    function getStatus() {
      sampleMetrics();
      return { id: ID, enabled: !!cfg.enabled, pressure: state.pressure, config: { ...cfg }, metrics: { ...state.metrics }, queue: state.queue.length };
    }

    // utilitário real: minifica payload textual simples (remover espaços/linhas redundantes) para transporte/storage
    function compactText(input) {
      const s = String(input ?? '');
      return s.replace(/[\t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    }

    const api = {
      id: ID,
      start, stop, tick, enqueue,
      getStatus,
      getConfig: () => ({ ...cfg }),
      setConfig,
      sampleMetrics,
      compactText,
      // atalho: aplica modo manual
      setMode: (mode) => { const m = ['normal','high','critical'].includes(mode) ? mode : 'normal'; applyPressureMode(m); return getStatus(); },
    };
    return api;
  }

  function boot(ctxArg) {
    const loaderCtx = (ctxArg && typeof ctxArg === 'object') ? ctxArg : (window.__EXTENSIOON_SCRIPT__ || {});
    if (window.__VESSIE_PERF_ENGINE__ && window.__VESSIE_PERF_ENGINE__.__installed) {
      try { loaderCtx.register?.(ID, window.__VESSIE_PERF_ENGINE__); } catch {}
      return window.__VESSIE_PERF_ENGINE__;
    }
    const api = createApi(loaderCtx);
    api.__installed = true;
    window.__VESSIE_PERF_ENGINE__ = api;
    try { loaderCtx.register?.(ID, api); } catch {}
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { try { api.start(); } catch {} }, { once: true });
    else api.start();
    return api;
  }

  try { boot(typeof ctx !== 'undefined' ? ctx : undefined); }
  catch (e) { try { console.error('[PerfEngine] falha ao iniciar', e); } catch {} }
})();
