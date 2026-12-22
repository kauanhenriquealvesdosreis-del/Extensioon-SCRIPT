/**
 * Módulo: github-pages-bridge
 * Ponte LOCAL <-> GitHub Pages: classifica o host atual e resolve/abre a
 * contraparte configurada sob demanda. NUNCA faz fetch/chamada automática
 * entre as pontas (evita CORS/mixed-content) — só resolve e abre.
 *
 * Config em ctx.storage (namespace extensioon-script:*):
 *   'github-pages-bridge:pairs'  -> [{ local:'http://localhost:5173', pages:'https://USER.github.io/repo/' }]
 *   'github-pages-bridge:config' -> { showBadge:false } (badge desligado por padrão)
 *
 * API: window.__EXTENSIOON_PAGES_BRIDGE__ =
 *   { getStatus, setPairs, getPairs, classifyHost(url?), counterpart(url?), openCounterpart() }
 */
(() => {
  'use strict';

  const PAIRS_KEY = 'github-pages-bridge:pairs';
  const CFG_KEY = 'github-pages-bridge:config';
  const BADGE_ID = 'ext-github-pages-bridge-badge';

  function logInfo(...a) {
    try {
      const logger = (typeof ctx !== 'undefined' && ctx.state && ctx.state.logger) || null;
      ((logger && logger.info) || (typeof ctx !== 'undefined' && ctx.log) || console.log).apply(null, ['[github-pages-bridge]', ...a]);
    } catch (e) { try { console.log('[github-pages-bridge]', ...a); } catch (e2) {} }
  }

  function logWarn(...a) {
    try {
      const logger = (typeof ctx !== 'undefined' && ctx.state && ctx.state.logger) || null;
      if (logger && logger.warn) logger.warn('[github-pages-bridge]', ...a);
      else if (typeof ctx !== 'undefined' && ctx.log) ctx.log('[github-pages-bridge]', ...a);
      else console.warn('[github-pages-bridge]', ...a);
    } catch (e) { try { console.warn('[github-pages-bridge]', ...a); } catch (e2) {} }
  }

  // Fallback standalone (sem ctx.storage): localStorage com o mesmo namespace.
  const fallbackStorage = {
    get(name, fallback) {
      try {
        const raw = localStorage.getItem('extensioon-script:' + String(name));
        return raw == null ? (fallback === undefined ? null : fallback) : JSON.parse(raw);
      } catch (e) { return fallback === undefined ? null : fallback; }
    },
    set(name, value) {
      try { localStorage.setItem('extensioon-script:' + String(name), JSON.stringify(value)); return true; }
      catch (e) { return false; }
    },
  };

  const store = (typeof ctx !== 'undefined' && ctx.storage) ? ctx.storage : fallbackStorage;

  function loadPairs() {
    try {
      const raw = store.get(PAIRS_KEY, []);
      return sanitizePairs(Array.isArray(raw) ? raw : []);
    } catch (e) { return []; }
  }

  function loadConfig() {
    let saved = {};
    try { saved = store.get(CFG_KEY, {}) || {}; } catch (e) { saved = {}; }
    return { showBadge: false, ...(saved && typeof saved === 'object' ? saved : {}) };
  }

  function isLanIPv4(host) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (!m) return false;
    const a = Number(m[1]), b = Number(m[2]);
    if ([m[1], m[2], m[3], m[4]].some((p) => Number(p) > 255)) return false;
    return a === 10
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 169 && b === 254);
  }

  // Aceita URL completa ou apenas hostname; sem argumento usa a página atual.
  function hostOf(url) {
    const input = (url === undefined || url === null || url === '') ? String(location.href) : String(url);
    try { return new URL(input).hostname.toLowerCase(); }
    catch (e) {
      // Provável hostname puro (com/sem porta e sem protocolo).
      return input.replace(/^\[([^\]]+)\].*$/, '$1').split('/')[0].split(':')[0].toLowerCase();
    }
  }

  function classifyHost(url) {
    const host = hostOf(url).replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost')) return 'local';
    if (host === 'github.io' || host.endsWith('.github.io')) return 'pages';
    if (isLanIPv4(host)) return 'lan';
    return 'other';
  }

  function parseUrl(value) {
    try { return new URL(String(value)); } catch (e) { return null; }
  }

  function sanitizePairs(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const local = item.local != null ? String(item.local).trim() : '';
      const pages = item.pages != null ? String(item.pages).trim() : '';
      if (!local || !pages || !parseUrl(local) || !parseUrl(pages)) continue;
      out.push({ local, pages });
    }
    return out;
  }

  // Sufixo (path extra + query/hash) de `input` além da base `baseUrl`, ou null se não casar.
  function suffixBeyond(input, baseUrl) {
    if (!input || !baseUrl || input.origin !== baseUrl.origin) return null;
    const basePath = baseUrl.pathname.endsWith('/') ? baseUrl.pathname : baseUrl.pathname + '/';
    if ((input.pathname + '/') === basePath || input.pathname === baseUrl.pathname) return input.search + input.hash;
    if (!input.pathname.startsWith(basePath)) return null;
    return input.pathname.slice(basePath.length) + input.search + input.hash;
  }

  function joinSuffix(base, suffix) {
    if (!suffix) return base;
    return (base.endsWith('/') ? base : base + '/') + String(suffix).replace(/^\/+/, '');
  }

  let pairs = loadPairs();
  const config = loadConfig();

  function getPairs() { return pairs.map((p) => ({ local: p.local, pages: p.pages })); }

  function setPairs(list) {
    pairs = sanitizePairs(list);
    try { store.set(PAIRS_KEY, getPairs()); } catch (e) { logWarn('falha ao salvar pares:', e && e.message ? e.message : e); }
    logInfo('pares atualizados:', getPairs().length);
    return getPairs();
  }

  function counterpart(url) {
    const input = parseUrl(url === undefined || url === null || url === '' ? String(location.href) : String(url));
    if (!input) return null;
    for (const pair of pairs) {
      const localUrl = parseUrl(pair.local);
      const pagesUrl = parseUrl(pair.pages);
      const fromLocal = suffixBeyond(input, localUrl);
      if (fromLocal !== null) return joinSuffix(pair.pages, fromLocal);
      const fromPages = suffixBeyond(input, pagesUrl);
      if (fromPages !== null) return joinSuffix(pair.local, fromPages);
    }
    return null;
  }

  function getStatus() {
    return {
      mode: classifyHost(),
      host: hostOf(),
      href: String(location.href),
      pairs: getPairs().length,
      counterpart: counterpart(),
      showBadge: !!config.showBadge,
    };
  }

  function openCounterpart() {
    const target = counterpart();
    if (!target) {
      logWarn('sem par configurado para esta URL:', String(location.href), '— use setPairs([{local, pages}])');
      return false;
    }
    window.open(target, '_blank', 'noopener');
    return true;
  }

  function renderBadge() {
    if (!config.showBadge || !document || !document.body) return;
    if (document.getElementById(BADGE_ID)) return;
    const el = document.createElement('button');
    el.id = BADGE_ID;
    el.type = 'button';
    el.textContent = '⇄ ' + classifyHost();
    el.title = 'GitHub Pages Bridge — abrir contraparte';
    el.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:2147483647;'
      + 'padding:4px 8px;font:11px/1.4 system-ui,sans-serif;color:#fff;background:rgba(20,20,20,.72);'
      + 'border:0;border-radius:999px;cursor:pointer;opacity:.85;';
    el.addEventListener('click', () => { openCounterpart(); });
    document.body.appendChild(el);
  }

  const api = { getStatus, setPairs, getPairs, classifyHost, counterpart, openCounterpart };

  try {
    window.__EXTENSIOON_PAGES_BRIDGE__ = api;
    if (typeof ctx !== 'undefined' && ctx.register) ctx.register('github-pages-bridge', api);
    if (config.showBadge) {
      if (document.body) renderBadge();
      else document.addEventListener('DOMContentLoaded', renderBadge, { once: true });
    }
    logInfo('pronto — modo:', classifyHost(), '| pares:', pairs.length, '| badge:', !!config.showBadge);
  } catch (e) {
    try { console.warn('[github-pages-bridge] erro ao inicializar:', e && e.message ? e.message : e); } catch (e2) {}
  }
})();
