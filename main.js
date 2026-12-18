/**
 * Extensioon-SCRIPT - FONTE PRINCIPAL (raiz)
 * Carregado pelo loader.user.js (Tampermonkey). Dê F5 na página para atualizar.
 *
 * Responsabilidades:
 * - Menu customizado universal (tecla K) que se adapta ao site
 * - LocalStorage utilitário (namespace)
 * - Bootstrap do manifest.json e módulos em /modules
 * - API global de debug/controle
 */
(async (LOADER) => {
  'use strict';

  const { get, root, log, error } = LOADER;
  const MANIFEST_URL = `${root}/manifest.json`;
  const STORAGE_PREFIX = 'extensioon-script:';

  // -------------------------
  // Util
  // -------------------------
  function resolvePath(file) {
    if (/^https?:\/\//i.test(file)) return file;
    return `${root}/${file.replace(/^\//, '')}`;
  }

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function safeJsonParse(raw, fallback = null) {
    try { return JSON.parse(raw); } catch { return fallback; }
  }

  function getNonce() {
    try {
      const s = document.querySelector('script[nonce]');
      return (s && (s.nonce || s.getAttribute('nonce'))) || '';
    } catch { return ''; }
  }

  function runCode(argName, argValue, code) {
    try {
      const fn = new Function(argName, code);
      return Promise.resolve(fn(argValue));
    } catch (e) {
      const msg = String((e && e.message) || e || '');
      if (!/Content Security Policy|unsafe-eval|EvalError/i.test(msg)) throw e;
      return new Promise((resolve, reject) => {
        const id = '__EXTS_' + Math.random().toString(36).slice(2) + Date.now();
        const nonce = getNonce();
        window[id] = { value: argValue, resolve, reject, done: false };
        const s = document.createElement('script');
        if (nonce) s.setAttribute('nonce', nonce);
        s.textContent = `(async()=>{const __id=${JSON.stringify(id)};const __b=window[__id];if(!__b)return;try{var ${argName}=__b.value;\n${code}\n;if(window[__id]&&!__b.done){__b.done=true;__b.resolve(undefined);}}catch(e){if(window[__id]&&!__b.done){__b.done=true;__b.reject(e);}}finally{try{delete window[__id];}catch(_){} }})();`;
        s.onerror = () => {
          try {
            const b = window[id];
            if (b && !b.done) { b.done = true; b.reject(new Error('Falha ao injetar script (CSP nonce bloqueado?)')); }
            delete window[id];
          } catch (_) {}
        };
        (document.head || document.documentElement).appendChild(s);
        s.remove();
      });
    }
  }

  // -------------------------
  // LocalStorage (namespace)
  // -------------------------
  const storage = {
    key(name) { return STORAGE_PREFIX + String(name); },
    get(name, fallback = null) {
      try {
        const raw = localStorage.getItem(storage.key(name));
        if (raw == null) return fallback;
        return safeJsonParse(raw, raw);
      } catch (e) {
        return fallback;
      }
    },
    set(name, value) {
      try {
        localStorage.setItem(storage.key(name), JSON.stringify(value));
        return true;
      } catch (e) {
        error('storage.set falhou:', name, e && e.message ? e.message : e);
        return false;
      }
    },
    remove(name) {
      try { localStorage.removeItem(storage.key(name)); return true; } catch { return false; }
    },
    keys() {
      const out = [];
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith(STORAGE_PREFIX)) out.push(k.slice(STORAGE_PREFIX.length));
        }
      } catch {}
      return out.sort();
    },
    dump() {
      const obj = {};
      for (const k of storage.keys()) obj[k] = storage.get(k);
      return obj;
    },
  };

  // -------------------------
  // Perfis por site (menu universal/adaptável)
  // -------------------------
  const SITE_PROFILES = [
    {
      id: 'xcloud',
      match: ['^https://play\\.xbox\\.com/', '^https://www\\.xbox\\.com/play'],
      label: 'Xbox Cloud Gaming',
      menuTitle: 'Extensioon-SCRIPT • xCloud',
      accent: '#107c10',
    },
    {
      id: 'xbox',
      match: ['^https://(www\\.)?xbox\\.com/'],
      label: 'Xbox',
      menuTitle: 'Extensioon-SCRIPT • Xbox',
      accent: '#107c10',
    },
    {
      id: 'youtube',
      match: ['^https://(www\\.)?youtube\\.com/'],
      label: 'YouTube',
      menuTitle: 'Extensioon-SCRIPT • YouTube',
      accent: '#ff0033',
    },
    {
      id: 'github',
      match: ['^https://(www\\.)?github\\.com/'],
      label: 'GitHub',
      menuTitle: 'Extensioon-SCRIPT • GitHub',
      accent: '#2f81f7',
    },
    {
      id: 'default',
      match: ['.*'],
      label: 'Site',
      menuTitle: 'Extensioon-SCRIPT',
      accent: '#7c3aed',
    },
  ];

  function detectProfile(url = location.href) {
    for (const p of SITE_PROFILES) {
      const ok = (p.match || []).some((pattern) => {
        try { return new RegExp(pattern).test(url); } catch { return false; }
      });
      if (ok) return p;
    }
    return SITE_PROFILES[SITE_PROFILES.length - 1];
  }

  // -------------------------
  // Estado global
  // -------------------------
  const APP = {
    name: 'Extensioon-SCRIPT',
    version: '1.5.2',
    root,
    manifest: null,
    results: [],
    ctx: null,
    loadedAt: new Date().toISOString(),
    profile: detectProfile(),
    storage,
  };

  // -------------------------
  // Menu (tecla K) - adaptável ao site (Shadow DOM para isolar CSS do xCloud)
  // -------------------------
  function getMenuHost() { return document.getElementById('extensioon-menu-host'); }
  function getMenuRoot() { const h = getMenuHost(); return h && h.shadowRoot ? h.shadowRoot : null; }
  function menuEl(id) { const r = getMenuRoot(); return r ? r.getElementById(id) : null; }

  function ensureMenu() {
    if (getMenuHost()) return;
    const p = APP.profile || detectProfile();

    const host = document.createElement('div');
    host.id = 'extensioon-menu-host';
    host.style.cssText = 'position:fixed;top:0;right:0;z-index:2147483647;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; }
      * { box-sizing: border-box; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
      .fab {
        position: fixed; top: 12px; right: 12px; z-index: 2147483647;
        width: 38px; height: 38px; border-radius: 10px;
        border: 1px solid ${p.accent}; background: rgba(17,17,20,.92); color: #fff;
        cursor: pointer; pointer-events: auto; font-size: 14px; font-weight: 700;
        box-shadow: 0 6px 18px rgba(0,0,0,.35);
      }
      .fab:hover { background: #1f1f1f; }
      .panel {
        position: fixed; top: 58px; right: 12px; z-index: 2147483647;
        width: 360px; max-width: calc(100vw - 24px);
        background: rgba(17,17,20,.96); color: #f3f3f3;
        border: 1px solid ${p.accent}; border-radius: 10px;
        box-shadow: 0 10px 30px rgba(0,0,0,.45);
        font-size: 12px; line-height: 1.4; display: none; pointer-events: auto;
        backdrop-filter: blur(4px);
      }
      .header {
        display:flex; align-items:center; justify-content:space-between;
        padding:10px 12px; border-bottom:1px solid #2f2f2f; font-weight:700; color:#fff;
      }
      .title { display:flex; gap:8px; align-items:center; }
      .dot { width:8px; height:8px; border-radius:50%; background:${p.accent}; display:inline-block; }
      .body { padding:10px 12px; }
      .status { white-space:pre-wrap; color:#d8d8d8; margin-bottom:10px; max-height:220px; overflow:auto; }
      .actions { display:flex; flex-wrap:wrap; gap:6px; }
      button.action {
        background:#232323; color:#f2f2f2; border:1px solid #444; border-radius:6px;
        padding:6px 8px; cursor:pointer; font: inherit;
      }
      button.action:hover { background:#2d2d2d; border-color:${p.accent}; }
      .muted { color:#9aa0a6; margin-top:8px; }
      .close { background:transparent; border:none; color:#bbb; font-size:14px; padding:2px 6px; cursor:pointer; }
      .close:hover { color:#fff; background:#2a2a2a; border-radius:4px; }
    `;

    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <button class="fab" id="ex-fab" title="Abrir menu (K)">K</button>
      <div class="panel" id="extensioon-main-menu">
        <div class="header">
          <span class="title"><span class="dot"></span><span id="ex-title-text">${p.menuTitle}</span></span>
          <button class="close" id="ex-close" title="Fechar (K/ESC)">x</button>
        </div>
        <div class="body">
          <div class="status" id="ex-status"></div>
          <div class="actions" id="ex-actions"></div>
          <div class="muted">Tecla <b>K</b> ou botão K abre/fecha. F5 recarrega do GitHub.</div>
        </div>
      </div>
    `;

    shadow.appendChild(style);
    shadow.appendChild(wrap);
    (document.body || document.documentElement).appendChild(host);

    menuEl('ex-close').onclick = () => hideMenu();
    menuEl('ex-fab').onclick = () => toggleMenu();
    renderMenuActions();
  }

  function getSiteActions() {
    const p = APP.profile || detectProfile();
    const base = [
      { id: 'reload', label: 'Recarregar (F5)', onClick: () => location.reload() },
      { id: 'status', label: 'Atualizar status', onClick: () => renderMenuStatus() },
      { id: 'copy', label: 'Copiar logs', onClick: copyLogs },
      { id: 'storage', label: 'Ver storage', onClick: showStorage },
    ];

    if (p.id === 'xcloud' || p.id === 'xbox') {
      base.splice(2, 0, { id: 'screenshot', label: 'Screenshot', onClick: takeScreenshot });
      base.splice(3, 0, { id: 'xbox-panel', label: 'Painel Xbox', onClick: openXboxPanel });
      base.push({ id: 'release-mouse', label: 'Soltar mouse', onClick: releaseMouseLock });
      base.push({ id: 'xcloud-diag', label: 'Diag xCloud', onClick: showXcloudDiag });
    } else if (p.id === 'youtube') {
      base.splice(2, 0, { id: 'video', label: 'Info vídeo', onClick: showVideoInfo });
    } else {
      base.splice(2, 0, { id: 'screenshot', label: 'Screenshot', onClick: takeScreenshot });
    }

    return base;
  }

  function renderMenuActions() {
    ensureMenu();
    const wrap = menuEl('ex-actions');
    if (!wrap) return;
    wrap.innerHTML = '';
    for (const action of getSiteActions()) {
      const btn = document.createElement('button');
      btn.className = 'action';
      btn.textContent = action.label;
      btn.onclick = async () => {
        try { await action.onClick(); }
        catch (e) { renderMenuStatus('Erro: ' + (e && e.message ? e.message : String(e))); }
      };
      wrap.appendChild(btn);
    }
  }

  async function copyLogs() {
    const api = window.__EXTENSIOON_XBOX_AI_BRIDGE__;
    const data = {
      profile: APP.profile && APP.profile.id,
      results: APP.results,
      logs: api && api.getLogs ? api.getLogs(150) : [],
      storageKeys: storage.keys(),
    };
    const text = JSON.stringify(data, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      renderMenuStatus('Logs/dados copiados.');
    } catch {
      console.log('[Extensioon-SCRIPT] dump:', text);
      renderMenuStatus('Clipboard indisponível; dump no console.');
    }
  }

  async function takeScreenshot() {
    const api = window.__EXTENSIOON_XBOX_AI_BRIDGE__;
    if (api && api.captureScreenshot) {
      const shot = await api.captureScreenshot();
      window.__EXTENSIOON_LAST_SCREENSHOT__ = shot;
      return renderMenuStatus(`Screenshot OK (${shot.source} ${shot.width}x${shot.height}).`);
    }

    // fallback genérico: tenta capturar primeiro video/canvas da página
    const video = Array.from(document.querySelectorAll('video')).find((v) => (v.videoWidth || v.clientWidth));
    const canvas = Array.from(document.querySelectorAll('canvas')).find((c) => (c.width || c.clientWidth));
    const source = video || canvas;
    if (!source) return renderMenuStatus('Nenhum video/canvas encontrado para screenshot.');
    const w = source.videoWidth || source.width || source.clientWidth;
    const h = source.videoHeight || source.height || source.clientHeight;
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const g = out.getContext('2d');
    g.drawImage(source, 0, 0, w, h);
    const dataUrl = out.toDataURL('image/jpeg', 0.75);
    window.__EXTENSIOON_LAST_SCREENSHOT__ = { dataUrl, width: w, height: h, source: video ? 'video' : 'canvas', at: new Date().toISOString() };
    renderMenuStatus(`Screenshot OK (${video ? 'video' : 'canvas'} ${w}x${h}).`);
  }

  function openXboxPanel() {
    const api = window.__EXTENSIOON_XBOX_AI_BRIDGE__;
    if (!api) return renderMenuStatus('Módulo xbox-ai-bridge não disponível nesta página.');
    if (api.showPanel) api.showPanel();
    renderMenuStatus('Painel Xbox acionado.');
  }

  function releaseMouseLock() {
    const pl = window.__EXTENSIOON_XCLOUD_POINTERLOCK_FIX__;
    if (pl && pl.release) {
      pl.release('menu');
      return renderMenuStatus('Pointer lock liberado (safe mode: ' + (pl.getStatus().paused ? 'PAUSADO' : 'ativo') + '). Alt+Shift+L alterna pausa.');
    }
    // fallback direto
    try { if (document.pointerLockElement) document.exitPointerLock(); } catch {}
    renderMenuStatus('Solicitado exitPointerLock (módulo pointerlock-fix não ativo).');
  }

  function showXcloudDiag() {
    const fixes = window.__EXTENSIOON_XCLOUD_FIXES__;
    const xbox = window.__EXTENSIOON_XBOX_AI_BRIDGE__;
    const pointerLock = window.__EXTENSIOON_XCLOUD_POINTERLOCK_FIX__;
    const diag = {
      profile: APP.profile && APP.profile.id,
      href: location.href,
      pointerLock: pointerLock && pointerLock.getStatus ? pointerLock.getStatus() : null,
      xcloudFixes: fixes && fixes.getStatus ? fixes.getStatus() : null,
      xboxBridge: xbox && xbox.getStatus ? xbox.getStatus() : null,
      storageKeys: storage.keys(),
    };
    renderMenuStatus(JSON.stringify(diag, null, 2));
  }

  function showVideoInfo() {
    const videos = Array.from(document.querySelectorAll('video')).map((v, i) => ({
      i, readyState: v.readyState, paused: v.paused, currentTime: Number(v.currentTime || 0).toFixed(1),
      duration: Number(v.duration || 0).toFixed(1), w: v.videoWidth, h: v.videoHeight, src: (v.currentSrc || v.src || '').slice(0, 120),
    }));
    renderMenuStatus(videos.length ? JSON.stringify(videos, null, 2) : 'Nenhum <video> encontrado.');
  }

  function showStorage() {
    const keys = storage.keys();
    const preview = {};
    for (const k of keys.slice(0, 20)) preview[k] = storage.get(k);
    renderMenuStatus(`localStorage (namespace ${STORAGE_PREFIX}*)\nkeys: ${keys.length}\n` + JSON.stringify(preview, null, 2));
  }

  function getMenuSummary() {
    const loaded = APP.results.filter((r) => r.status === 'loaded').map((r) => r.id);
    const failed = APP.results.filter((r) => r.status === 'error').map((r) => r.id);
    const skipped = APP.results.filter((r) => r.status && r.status.startsWith('skipped')).map((r) => r.id);
    const xbox = window.__EXTENSIOON_XBOX_AI_BRIDGE__;
    const xboxStatus = xbox && xbox.getStatus ? xbox.getStatus() : null;
    return {
      version: APP.version,
      profile: APP.profile && APP.profile.id,
      loaded,
      failed,
      skipped,
      href: location.host,
      xbox: xboxStatus ? { logs: xboxStatus.logs, polling: xboxStatus.polling, ai: xboxStatus.aiEndpointSet } : null,
    };
  }

  function renderMenuStatus(extra) {
    ensureMenu();
    const el = menuEl('ex-status');
    if (!el) return;
    const s = getMenuSummary();
    const lines = [
      `versão: ${s.version}`,
      `perfil: ${s.profile}`,
      `host: ${s.href}`,
      `módulos ok: ${s.loaded.join(', ') || '-'}`,
      `falhas: ${s.failed.join(', ') || '-'}`,
      `ignorados: ${s.skipped.join(', ') || '-'}`,
    ];
    if (s.xbox) lines.push(`xbox: logs=${s.xbox.logs} poll=${s.xbox.polling} ai=${s.xbox.ai ? 'set' : 'off'}`);
    if (extra) lines.push('', String(extra));
    el.textContent = lines.join('\n');
  }

  function showMenu() {
    ensureMenu();
    const menu = menuEl('extensioon-main-menu');
    if (!menu) return;
    menu.style.display = 'block';
    renderMenuStatus();
  }

  function hideMenu() {
    const menu = menuEl('extensioon-main-menu');
    if (menu) menu.style.display = 'none';
  }

  function toggleMenu() {
    ensureMenu();
    const menu = menuEl('extensioon-main-menu');
    if (!menu) return;
    if (menu.style.display === 'none' || !menu.style.display) showMenu();
    else hideMenu();
  }

  function bindMenuKeys() {
    if (window.__EXTENSIOON_MENU_KEYS__) return;
    window.__EXTENSIOON_MENU_KEYS__ = true;
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { hideMenu(); return; }
      if (isTypingTarget(document.activeElement)) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        toggleMenu();
      }
    }, false);
  }

  // -------------------------
  // Bootstrap de módulos
  // -------------------------
  async function loadModule(mod, ctx) {
    if (!mod || !mod.enabled) return { id: mod && mod.id, status: 'skipped' };

    if (Array.isArray(mod.match) && mod.match.length > 0) {
      const ok = mod.match.some((pattern) => {
        try { return new RegExp(pattern).test(location.href); }
        catch { return false; }
      });
      if (!ok) return { id: mod.id, status: 'skipped-match' };
    }

    const url = resolvePath(mod.file);
    const code = await get(url);
    await runCode('ctx', ctx, code);
    return { id: mod.id, status: 'loaded' };
  }

  async function bootstrap() {
    log('main.js (raiz): bootstrap iniciando...', { profile: APP.profile.id, href: location.href });
    const raw = await get(MANIFEST_URL);
    const manifest = JSON.parse(raw);
    const modules = Array.isArray(manifest.modules) ? manifest.modules : [];
    APP.manifest = manifest;
    log(`manifest: ${manifest.name || 'sem-nome'} v${manifest.version || '0.0.0'} (${modules.length} módulos)`);

    const ctx = {
      ...LOADER,
      manifest,
      state: {},
      app: APP,
      storage,
      profile: APP.profile,
      register(name, api) {
        ctx.state[name] = api;
        log('registrado:', name);
      },
    };
    APP.ctx = ctx;

    const results = [];
    for (const mod of modules) {
      try {
        const r = await loadModule(mod, ctx);
        results.push(r);
        if (r.status === 'loaded') log('módulo ok:', mod.id);
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        results.push({ id: mod.id, status: 'error', error: msg });
        error('módulo falhou:', mod.id, msg);
      }
    }

    APP.results = results;
    window.__EXTENSIOON_SCRIPT__ = APP;
    log('bootstrap concluído.', results);
  }

  // -------------------------
  // Start
  // -------------------------
  APP.toggleMenu = toggleMenu;
  APP.showMenu = showMenu;
  APP.hideMenu = hideMenu;
  bindMenuKeys();
  ensureMenu();

  try {
    await bootstrap();
    renderMenuStatus('Pronto. Use F5 para recarregar do GitHub.');
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    error('falha no bootstrap:', msg);
    APP.results = [{ id: 'bootstrap', status: 'error', error: msg }];
    window.__EXTENSIOON_SCRIPT__ = APP;
    renderMenuStatus('Erro no bootstrap: ' + msg);
  }
})(LOADER);
