(() => {
  'use strict';

  const ID = 'browser-ram-optimizer';
  const STORE_KEY = 'browser-ram-optimizer:config';
  const DEFAULTS = {
    enabled: true,
    autoSuspendHiddenMedia: true,
    pauseOffscreenVideos: true,
    trimImageDecoding: true,
    reduceTimersWhenHidden: true,
    aggressiveGcHints: true,
    logActions: false,
  };

  function readConfig(ctx) {
    try {
      const raw = ctx?.storage?.get?.(STORE_KEY, null);
      if (!raw || typeof raw !== 'object') return { ...DEFAULTS };
      return { ...DEFAULTS, ...raw };
    } catch {
      return { ...DEFAULTS };
    }
  }

  function writeConfig(ctx, cfg) {
    try { ctx?.storage?.set?.(STORE_KEY, cfg); } catch {}
  }

  function log(ctx, cfg, ...args) {
    if (!cfg.logActions) return;
    try { (ctx?.log || console.log)('[VessieRAM]', ...args); } catch {}
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect?.();
    if (!r) return true;
    if (r.width <= 0 || r.height <= 0) return false;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    return r.bottom >= -vh * 0.25 && r.top <= vh * 1.25 && r.right >= -vw * 0.25 && r.left <= vw * 1.25;
  }

  function optimizeMedia(cfg, ctx) {
    if (!cfg.pauseOffscreenVideos && !cfg.autoSuspendHiddenMedia) return 0;
    let touched = 0;
    const medias = document.querySelectorAll('video,audio');
    for (const m of medias) {
      try {
        const visible = isVisible(m);
        if (!visible && !m.paused && cfg.pauseOffscreenVideos) {
          // Não pausar mídia que o usuário claramente está ouvindo em background? Heurística: áudio sem vídeo visível pode ser música.
          const isAudioOnly = m.tagName.toLowerCase() === 'audio' || (m.videoWidth === 0 && m.audioTracks?.length);
          if (!isAudioOnly) {
            m.pause();
            m.dataset.vessiePausedOffscreen = '1';
            touched++;
          }
        }
        if (visible && m.dataset.vessiePausedOffscreen === '1' && m.paused) {
          // não auto-resume agressivo; apenas limpa marca
          delete m.dataset.vessiePausedOffscreen;
        }
        if (cfg.autoSuspendHiddenMedia && !visible) {
          m.preload = 'none';
          // remove src de media pesada só quando já pausada e marcada como offscreen por nós
          if (m.dataset.vessiePausedOffscreen === '1' && !m.currentSrc?.startsWith('blob:')) {
            // não destruir src por padrão (pode quebrar); só hint
          }
        }
      } catch {}
    }
    return touched;
  }

  function optimizeImages(cfg) {
    if (!cfg.trimImageDecoding) return 0;
    let touched = 0;
    for (const img of document.images || []) {
      try {
        if (!img.loading) img.loading = 'lazy';
        if (!img.decoding) img.decoding = 'async';
        if (!isVisible(img)) {
          img.fetchPriority = 'low';
          touched++;
        } else {
          img.fetchPriority = 'auto';
        }
      } catch {}
    }
    return touched;
  }

  function cleanupDetachedNodes() {
    // Heurística segura: remover overlays invisíveis comuns criados repetidamente.
    const selectors = [
      '[data-vessie-temp-overlay="1"]',
      '.vessie-ghost-overlay:not(:hover)',
    ];
    let removed = 0;
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        try { if (!isVisible(el)) { el.remove(); removed++; } } catch {}
      }
    }
    return removed;
  }

  function applyEconomyMode(enabled) {
    const root = document.documentElement;
    if (!root) return;
    if (enabled) {
      root.dataset.vessieRamMode = 'on';
      // Reduz custo visual sem quebrar layout.
      const styleId = 'vessie-ram-style';
      if (!document.getElementById(styleId)) {
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = `
          html[data-vessie-ram-mode="on"] * { scroll-behavior: auto !important; }
          html[data-vessie-ram-mode="on"] img, html[data-vessie-ram-mode="on"] video { content-visibility: auto; }
          html[data-vessie-ram-mode="on"] [data-vessie-heavy="1"] { animation: none !important; transition: none !important; }
        `;
        (document.head || root).appendChild(style);
      }
    } else {
      delete root.dataset.vessieRamMode;
      document.getElementById('vessie-ram-style')?.remove();
    }
  }

  function runOnce(ctx, cfg) {
    const media = optimizeMedia(cfg, ctx);
    const imgs = optimizeImages(cfg);
    const removed = cleanupDetachedNodes();
    applyEconomyMode(cfg.enabled);
    log(ctx, cfg, 'runOnce', { media, imgs, removed, hidden: document.hidden });
    return { media, imgs, removed };
  }

  function install(ctx) {
    const cfg = readConfig(ctx);
    if (!cfg.enabled) {
      applyEconomyMode(false);
      return;
    }

    // Primeira passada.
    runOnce(ctx, cfg);

    // Passadas periódicas leves.
    const interval = setInterval(() => {
      const current = readConfig(ctx);
      if (!current.enabled) return;
      if (document.hidden && current.reduceTimersWhenHidden) {
        // em aba oculta, faz limpeza mínima
        optimizeMedia(current, ctx);
        return;
      }
      runOnce(ctx, current);
    }, 15000);

    // Quando aba fica oculta, agir rápido.
    document.addEventListener('visibilitychange', () => {
      const current = readConfig(ctx);
      if (!current.enabled) return;
      if (document.hidden) {
        optimizeMedia(current, ctx);
        log(ctx, current, 'tab hidden: otimização aplicada');
      }
    }, { passive: true });

    // API para menu/debug.
    const api = {
      id: ID,
      getConfig: () => readConfig(ctx),
      setConfig: (patch) => { const next = { ...readConfig(ctx), ...(patch || {}) }; writeConfig(ctx, next); return next; },
      runNow: () => runOnce(ctx, readConfig(ctx)),
      enable: () => { const n = { ...readConfig(ctx), enabled: true }; writeConfig(ctx, n); applyEconomyMode(true); return n; },
      disable: () => { const n = { ...readConfig(ctx), enabled: false }; writeConfig(ctx, n); applyEconomyMode(false); return n; },
      dispose: () => clearInterval(interval),
    };

    try {
      window.__VESSIE_BROWSER_RAM_OPT__ = api;
      ctx?.register?.(ID, api);
    } catch {}
  }

  // Compat: módulos do Extensioon-SCRIPT podem ser carregados como função(ctx) ou IIFE.
  if (typeof module !== 'undefined' && module.exports) module.exports = { install };
  if (typeof window !== 'undefined') {
    // O loader chama módulos via contexto; também expomos init manual.
    window.__VESSIE_BROWSER_RAM_OPT_INIT__ = (ctx) => install(ctx || window.__EXTENSIOON_SCRIPT__ || {});
    // Auto-init quando carregado diretamente.
    try {
      const ctx = window.__EXTENSIOON_SCRIPT__ || { storage: { get: () => null, set: () => false }, log: console.log };
      install(ctx);
    } catch {}
  }
})();
