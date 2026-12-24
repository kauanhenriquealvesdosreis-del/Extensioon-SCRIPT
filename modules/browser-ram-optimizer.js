/**
 * Módulo: browser-ram-optimizer (otimização BRUTA de RAM)
 * - Descarrega mídia pesada FORA do campo de visão (img/iframe/video/audio/source)
 *   guardando src/srcset/poster em WeakMap e restaurando ao entrar no viewport.
 * - Pausa vídeo/áudio fora da tela (sem mexer em áudio que está tocando).
 * - Dicas leves de memória (loading/decoding/fetchPriority) só perto do viewport.
 * - Um único IntersectionObserver + MutationObserver com throttle (sem scan periódico caro).
 * - API: window.__VESSIE_BROWSER_RAM_OPT__ / ctx.register('browser-ram-optimizer', api)
 */
(() => {
  'use strict';

  const ID = 'browser-ram-optimizer';
  const STORE_KEY = 'browser-ram-optimizer:config';
  const DEFAULTS = {
    enabled: true,
    viewportUnload: true,           // descarrega fora do viewport
    restoreMarginPx: 800,           // margem para pré-carregar antes de entrar
    unloadMarginPx: 0,              // 0 = só quando saiu do viewport
    pauseOffscreenVideos: true,
    pauseOffscreenAudio: false,     // não pausar áudio por padrão (pode ser música)
    unloadIframes: true,
    unloadImages: true,
    unloadVideos: true,
    minImageSize: 48,               // não mexer em ícones pequenos
    throttleMs: 350,
    maxMutationsPerFlush: 250,
    logActions: false,
  };

  const TRANSPARENT_1PX = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
  const BLANK_IFRAME = 'about:blank';

  function readConfig(storage) {
    try {
      const raw = storage?.get?.(STORE_KEY, null);
      if (!raw || typeof raw !== 'object') return { ...DEFAULTS };
      return { ...DEFAULTS, ...raw };
    } catch { return { ...DEFAULTS }; }
  }
  function writeConfig(storage, cfg) {
    try { storage?.set?.(STORE_KEY, cfg); } catch {}
  }

  function makeLogger(getCfg, fallbackLog) {
    return (...args) => {
      try { if (getCfg().logActions) (fallbackLog || console.log)('[VessieRAM]', ...args); } catch {}
    };
  }

  function isAudibleMedia(el) {
    try {
      if (!el) return false;
      const tag = (el.tagName || '').toLowerCase();
      if (tag !== 'video' && tag !== 'audio') return false;
      return !el.paused && !el.muted && (el.volume ?? 1) > 0;
    } catch { return false; }
  }

  function rectNearViewport(rect, margin, vw, vh) {
    if (!rect) return false;
    return rect.bottom >= -margin && rect.top <= vh + margin && rect.right >= -margin && rect.left <= vw + margin;
  }

  function isXcloudStreamEl(el) {
    try {
      if (!el || el.nodeType !== 1) return false;
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'video' || tag === 'canvas') {
        const host = location.hostname || '';
        if (/xbox\.com$|play\.xbox\.com$/.test(host)) {
          if (el.closest && (el.closest('#game-stream') || el.closest('[data-testid*="stream"]') || el.closest('.StreamPage') || el.closest('.GameStream'))) return true;
          if (tag === 'video' && (el.autoplay || el.srcObject)) return true;
          if (tag === 'canvas' && (el.width >= 640 || el.height >= 360)) return true;
        }
      }
    } catch {}
    return false;
  }

  function isKeep(el) {
    try {
      if (!el || el.nodeType !== 1) return true;
      if (el.dataset?.extKeep === '1' || el.getAttribute?.('data-ext-keep') === '1') return true;
      if (el.closest?.('[data-ext-keep="1"]')) return true;
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'link' || tag === 'meta') return true;
      if (isXcloudStreamEl(el)) return true;
      return false;
    } catch { return true; }
  }

  function createApi(loaderCtx) {
    const storage = loaderCtx?.storage || { get: () => null, set: () => false };
    const fallbackLog = loaderCtx?.log || console.log;
    let cfg = readConfig(storage);
    const getCfg = () => cfg;
    const log = makeLogger(getCfg, fallbackLog);

    // Estado (WeakMap/WeakSet => sem vazar nós DOM removidos)
    const stash = new WeakMap();      // el -> { src, srcset, poster, sources: [{el,src,srcset,type}], kind, wasPausedByUs }
    const observed = new WeakSet();
    const unloaded = new WeakSet();
    let io = null;
    let mo = null;
    let pending = new Set();
    let flushTimer = 0;
    let disposed = false;

    const stats = { observed: 0, unloaded: 0, restored: 0, paused: 0, skipped: 0, flushes: 0, errors: 0 };

    function remember(el, data) {
      const prev = stash.get(el) || {};
      stash.set(el, { ...prev, ...data });
    }

    function getStash(el) { return stash.get(el) || null; }

    function markUnloaded(el, yes) {
      try {
        if (yes) { unloaded.add(el); el.dataset.extUnloaded = '1'; }
        else { unloaded.delete(el); delete el.dataset.extUnloaded; }
      } catch {}
    }

    function isUnloaded(el) { return unloaded.has(el) || (el?.dataset?.extUnloaded === '1'); }

    function pauseMedia(el) {
      try {
        if (!el) return false;
        const tag = (el.tagName || '').toLowerCase();
        // REGRA: v?deo nunca ? pausado por este m?dulo.
        if (tag === 'video') return false;
        if (tag !== 'audio') return false;
        if (el.paused) return false;
        if (!cfg.pauseOffscreenAudio) return false;
        el.pause();
        remember(el, { wasPausedByUs: true });
        stats.paused++;
        return true;
      } catch { return false; }
    }

    function stashSources(parent) {
      const out = [];
      try {
        const sources = parent.querySelectorAll ? parent.querySelectorAll('source') : [];
        for (const s of sources) {
          const src = s.getAttribute('src');
          const srcset = s.getAttribute('srcset');
          const type = s.getAttribute('type');
          if (src || srcset) out.push({ el: s, src, srcset, type });
        }
      } catch {}
      return out;
    }

    function restoreSources(parent) {
      const st = getStash(parent);
      if (!st || !Array.isArray(st.sources)) return;
      for (const item of st.sources) {
        try {
          if (item.src && !item.el.getAttribute('src')) item.el.setAttribute('src', item.src);
          if (item.srcset && !item.el.getAttribute('srcset')) item.el.setAttribute('srcset', item.srcset);
        } catch {}
      }
    }

    function unloadImage(img) {
      try {
        if (!cfg.unloadImages || !img || isKeep(img)) return false;
        if (isUnloaded(img)) return false;
        const src = img.currentSrc || img.getAttribute('src') || img.src || '';
        const srcset = img.getAttribute('srcset') || '';
        if (!src && !srcset) return false;
        // não mexer em ícones muito pequenos
        const w = img.naturalWidth || img.width || parseInt(img.getAttribute('width') || '0', 10) || 0;
        const h = img.naturalHeight || img.height || parseInt(img.getAttribute('height') || '0', 10) || 0;
        if (w > 0 && h > 0 && w <= cfg.minImageSize && h <= cfg.minImageSize) { stats.skipped++; return false; }
        const picture = img.closest ? img.closest('picture') : null;
        const picSources = picture ? stashSources(picture) : [];
        remember(img, { kind: 'img', src, srcset, fetchPriority: img.getAttribute('fetchpriority'), picture, picSources });
        img.setAttribute('data-ext-orig-src', src);
        if (srcset) img.setAttribute('data-ext-orig-srcset', srcset);
        for (const item of picSources) {
          try { if (item.srcset) item.el.removeAttribute('srcset'); if (item.src) item.el.removeAttribute('src'); } catch {}
        }
        img.setAttribute('srcset', '');
        img.setAttribute('src', TRANSPARENT_1PX);
        img.loading = 'lazy';
        img.decoding = 'async';
        img.fetchPriority = 'low';
        markUnloaded(img, true);
        stats.unloaded++;
        return true;
      } catch (e) { stats.errors++; return false; }
    }

    function restoreImage(img) {
      try {
        if (!img) return false;
        const st = getStash(img);
        const src = st?.src || img.getAttribute('data-ext-orig-src') || '';
        const srcset = st?.srcset || img.getAttribute('data-ext-orig-srcset') || '';
        if (!src && !srcset) return false;
        if (st && Array.isArray(st.picSources)) {
          for (const item of st.picSources) {
            try { if (item.srcset && !item.el.getAttribute('srcset')) item.el.setAttribute('srcset', item.srcset); if (item.src && !item.el.getAttribute('src')) item.el.setAttribute('src', item.src); } catch {}
          }
        }
        if (srcset) img.setAttribute('srcset', srcset); else img.removeAttribute('srcset');
        if (src) img.setAttribute('src', src);
        img.fetchPriority = 'auto';
        markUnloaded(img, false);
        stats.restored++;
        return true;
      } catch { stats.errors++; return false; }
    }

    function unloadIframe(frame) {
      try {
        if (!cfg.unloadIframes || !frame || isKeep(frame)) return false;
        if (isUnloaded(frame)) return false;
        const src = frame.getAttribute('src') || frame.src || '';
        if (!src || src === BLANK_IFRAME || src.startsWith('javascript:')) return false;
        remember(frame, { kind: 'iframe', src });
        frame.setAttribute('data-ext-orig-src', src);
        frame.setAttribute('src', BLANK_IFRAME);
        frame.loading = 'lazy';
        markUnloaded(frame, true);
        stats.unloaded++;
        return true;
      } catch { stats.errors++; return false; }
    }

    function restoreIframe(frame) {
      try {
        const st = getStash(frame);
        const src = st?.src || frame?.getAttribute?.('data-ext-orig-src') || '';
        if (!src) return false;
        frame.setAttribute('src', src);
        markUnloaded(frame, false);
        stats.restored++;
        return true;
      } catch { stats.errors++; return false; }
    }

    function unloadMedia(media) {
      try {
        if (!cfg.unloadVideos || !media || isKeep(media)) return false;
        const tag = (media.tagName || '').toLowerCase();
        if (tag === 'audio') return false; // áudio: só pausa (abaixo), não descarrega src por padrão
        if (isUnloaded(media)) return false;
        if (isAudibleMedia(media)) return false;
        const src = media.currentSrc || media.getAttribute('src') || media.src || '';
        const poster = media.getAttribute('poster') || '';
        const sources = stashSources(media);
        if (!src && !sources.length) { pauseMedia(media); return false; }
        remember(media, { kind: tag, src, poster, sources });
        pauseMedia(media);
        // remover sources primeiro
        for (const item of sources) {
          try { item.el.removeAttribute('src'); item.el.removeAttribute('srcset'); } catch {}
        }
        if (src) {
          media.setAttribute('data-ext-orig-src', src);
          media.removeAttribute('src');
          try { media.load(); } catch {}
        }
        media.preload = 'none';
        markUnloaded(media, true);
        stats.unloaded++;
        return true;
      } catch { stats.errors++; return false; }
    }

    function restoreMedia(media) {
      try {
        const st = getStash(media);
        if (!st) return false;
        const src = st.src || media?.getAttribute?.('data-ext-orig-src') || '';
        restoreSources(media);
        if (src) {
          media.setAttribute('src', src);
          try { media.load(); } catch {}
        }
        media.preload = 'metadata';
        markUnloaded(media, false);
        stats.restored++;
        return true;
      } catch { stats.errors++; return false; }
    }

    function shouldManage(el) {
      if (!el || el.nodeType !== 1 || isKeep(el)) return false;
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'img') return !!cfg.unloadImages;
      if (tag === 'iframe') return !!cfg.unloadIframes;
      // v?deo: nunca pausar; s? gerenciar se unloadVideos for explicitamente ligado
      if (tag === 'video') return !!cfg.unloadVideos;
      if (tag === 'audio') return !!cfg.pauseOffscreenAudio;
      return false;
    }

    function unloadElement(el) {
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'img') return unloadImage(el);
      if (tag === 'iframe') return unloadIframe(el);
      if (tag === 'video') return cfg.unloadVideos ? unloadMedia(el) : false; // nunca pausar v?deo
      if (tag === 'audio') { pauseMedia(el); return false; }
      return false;
    }

    function restoreElement(el) {
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'img') return restoreImage(el);
      if (tag === 'iframe') return restoreIframe(el);
      if (tag === 'video') return restoreMedia(el);
      return false;
    }

    function observeEl(el) {
      if (!io || !el || el.nodeType !== 1 || observed.has(el) || !shouldManage(el)) return;
      try { io.observe(el); observed.add(el); stats.observed++; } catch {}
    }

    function scanRoot(root) {
      if (!cfg.enabled || !root) return 0;
      const scope = (root.querySelectorAll ? root : document);
      let n = 0;
      const selector = 'img,iframe,video,audio';
      try {
        if (scope.nodeType === 1 && shouldManage(scope)) { observeEl(scope); n++; }
        const els = scope.querySelectorAll ? scope.querySelectorAll(selector) : [];
        for (const el of els) { observeEl(el); n++; if (n >= cfg.maxMutationsPerFlush) break; }
      } catch (e) { stats.errors++; }
      return n;
    }

    function onIntersect(entries) {
      if (!cfg.enabled || !cfg.viewportUnload) return;
      const vh = window.innerHeight || document.documentElement.clientHeight || 800;
      const vw = window.innerWidth || document.documentElement.clientWidth || 600;
      for (const entry of entries) {
        const el = entry.target;
        if (!el) continue;
        const near = entry.isIntersecting || rectNearViewport(entry.boundingClientRect, cfg.restoreMarginPx, vw, vh);
        if (near) {
          if (isUnloaded(el)) restoreElement(el);
          // se estiver perto mas ainda não descarregado, garante hints leves
          try {
            if ((el.tagName || '').toLowerCase() === 'img') {
              if (!el.getAttribute('decoding')) el.decoding = 'async';
              if (!el.getAttribute('loading')) el.loading = 'lazy';
            }
          } catch {}
        } else {
          // longe do viewport: descarregar
          unloadElement(el);
        }
      }
    }

    function ensureObserver() {
      if (io || typeof IntersectionObserver !== 'function') return;
      const margin = Math.max(100, Number(cfg.restoreMarginPx) || 600);
      io = new IntersectionObserver(onIntersect, {
        root: null,
        rootMargin: `${margin}px ${margin}px ${margin}px ${margin}px`,
        threshold: [0, 0.01],
      });
    }

    function flush() {
      flushTimer = 0;
      if (disposed || !cfg.enabled) { pending.clear(); return; }
      const batch = Array.from(pending);
      pending.clear();
      const limit = Math.max(50, cfg.maxMutationsPerFlush || 400);
      let n = 0;
      for (const node of batch) {
        if (!node || (node.nodeType !== 1 && node.nodeType !== 9)) continue;
        scanRoot(node);
        n++;
        if (n >= limit) break;
      }
      stats.flushes++;
    }

    function scheduleFlush(node) {
      if (disposed || !cfg.enabled) return;
      if (node) pending.add(node);
      if (flushTimer) return;
      const delay = Math.max(50, Number(cfg.throttleMs) || 250);
      flushTimer = setTimeout(flush, delay);
    }

    function onMutations(mutations) {
      if (!cfg.enabled) return;
      for (const m of mutations) {
        for (const node of (m.addedNodes || [])) {
          if (node && node.nodeType === 1) scheduleFlush(node);
        }
      }
    }

    function ensureMutationObserver() {
      if (mo || !document.documentElement || typeof MutationObserver !== 'function') return;
      mo = new MutationObserver(onMutations);
      mo.observe(document.documentElement, { childList: true, subtree: true });
    }

    function disconnect() {
      if (flushTimer) { try { clearTimeout(flushTimer); } catch {} flushTimer = 0; }
      pending.clear();
      try { if (mo) mo.disconnect(); } catch {}
      mo = null;
      try { if (io) io.disconnect(); } catch {}
      io = null;
    }

    function runNow() {
      if (!cfg.enabled) return getStatus();
      ensureObserver();
      scanRoot(document);
      log('runNow', { ...stats });
      return getStatus();
    }

    function restoreAll() {
      // restaura o que estiver marcado (busca limitada aos elementos marcados)
      let restored = 0;
      try {
        const els = document.querySelectorAll('[data-ext-unloaded="1"]');
        for (const el of els) { if (restoreElement(el)) restored++; }
      } catch {}
      return restored;
    }

    function applyEconomyMode(on) {
      const root = document.documentElement;
      if (!root) return;
      const styleId = 'vessie-ram-style';
      if (on) {
        root.dataset.vessieRamMode = 'on';
        if (!document.getElementById(styleId)) {
          const style = document.createElement('style');
          style.id = styleId;
          style.textContent = `
            html[data-vessie-ram-mode="on"] * { scroll-behavior: auto !important; }
            html[data-vessie-ram-mode="on"] img, html[data-vessie-ram-mode="on"] video, html[data-vessie-ram-mode="on"] iframe { content-visibility: auto; contain-intrinsic-size: 1px 300px; }
            html[data-vessie-ram-mode="on"] [data-vessie-heavy="1"] { animation: none !important; transition: none !important; }
          `;
          (document.head || root).appendChild(style);
        }
      } else {
        delete root.dataset.vessieRamMode;
        document.getElementById(styleId)?.remove();
      }
    }

    function onVisibilityChange() {
      if (disposed || !cfg.enabled) return;
      if (document.hidden) {
        // aba oculta: descarrega/pausa mídia visível agressivamente
        try {
          document.querySelectorAll('video,audio').forEach((m) => {
            const tag = (m.tagName || '').toLowerCase();
            if (tag === 'audio' && !cfg.pauseOffscreenAudio) return;
            if (!m.paused) pauseMedia(m);
          });
        } catch {}
      }
      // ao voltar: o IntersectionObserver vai restaurar naturalmente quando os elementos estiverem no viewport
    }

    function start() {
      if (disposed) return;
      cfg = readConfig(storage);
      if (!cfg.enabled) { applyEconomyMode(false); return; }
      applyEconomyMode(true);
      ensureObserver();
      ensureMutationObserver();
      scanRoot(document);
      document.addEventListener('visibilitychange', onVisibilityChange, { passive: true });
      log('ativo', { restoreMarginPx: cfg.restoreMarginPx, viewportUnload: cfg.viewportUnload });
    }

    function dispose() {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      disconnect();
      applyEconomyMode(false);
    }

    function setConfig(patch) {
      cfg = { ...readConfig(storage), ...(patch || {}) };
      writeConfig(storage, cfg);
      if (cfg.enabled) { disposed = false; applyEconomyMode(true); ensureObserver(); ensureMutationObserver(); scanRoot(document); }
      else { restoreAll(); disconnect(); applyEconomyMode(false); }
      return { ...cfg };
    }

    function getStatus() {
      return {
        id: ID,
        enabled: !!cfg.enabled,
        config: { ...cfg },
        stats: { ...stats, pending: pending.size, observing: !!io, mutationObserver: !!mo, unloadedInDom: (document.querySelectorAll('[data-ext-unloaded="1"]').length || 0) },
      };
    }

    const api = {
      id: ID,
      start,
      runNow,
      scan: runNow,
      restoreAll,
      getStatus,
      getConfig: () => ({ ...cfg }),
      setConfig,
      enable: () => setConfig({ enabled: true }),
      disable: () => setConfig({ enabled: false }),
      dispose,
    };

    return api;
  }

  // ---- bootstrap compatível com loader (ctx arg) e standalone ----
  function boot(ctxArg) {
    const loaderCtx = (ctxArg && typeof ctxArg === 'object') ? ctxArg : (window.__EXTENSIOON_SCRIPT__ || {});
    // evitar dupla instalação
    if (window.__VESSIE_BROWSER_RAM_OPT__ && window.__VESSIE_BROWSER_RAM_OPT__.__installed) {
      // mas ainda registra no ctx se necessário
      try { loaderCtx.register?.(ID, window.__VESSIE_BROWSER_RAM_OPT__); } catch {}
      return window.__VESSIE_BROWSER_RAM_OPT__;
    }
    const api = createApi(loaderCtx);
    api.__installed = true;
    window.__VESSIE_BROWSER_RAM_OPT__ = api;
    window.__VESSIE_BROWSER_RAM_OPT_INIT__ = (c) => boot(c || loaderCtx);
    try { loaderCtx.register?.(ID, api); } catch {}
    // iniciar quando DOM pronto
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => { try { api.start(); } catch {} }, { once: true });
    } else {
      api.start();
    }
    return api;
  }

  try { boot(typeof ctx !== 'undefined' ? ctx : undefined); }
  catch (e) { try { console.error('[VessieRAM] falha ao iniciar', e); } catch {} }
})();
