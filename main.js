/**
 * Extensioon-SCRIPT - FONTE PRINCIPAL (raiz)
 * Carregado pelo loader.user.js (Tampermonkey). Dê F5 na página para atualizar.
 *
 * Responsabilidades:
 * - Menu customizado (tecla K)
 * - Bootstrap do manifest.json e módulos em /modules
 * - API global de debug/controle
 */
(async (LOADER) => {
  'use strict';

  const { get, root, log, error } = LOADER;
  const MANIFEST_URL = `${root}/manifest.json`;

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

  // -------------------------
  // Estado global
  // -------------------------
  const APP = {
    name: 'Extensioon-SCRIPT',
    version: '1.2.0',
    root,
    manifest: null,
    results: [],
    ctx: null,
    loadedAt: new Date().toISOString(),
  };

  // -------------------------
  // Menu (tecla K)
  // -------------------------
  function ensureMenu() {
    if (document.getElementById('extensioon-main-menu')) return;

    const style = document.createElement('style');
    style.id = 'extensioon-main-menu-style';
    style.textContent = `
      #extensioon-main-menu {
        position: fixed; top: 16px; right: 16px; z-index: 2147483647;
        width: 340px; max-width: calc(100vw - 32px);
        background: rgba(17,17,20,.96); color: #f3f3f3;
        border: 1px solid #3a3a3a; border-radius: 10px;
        box-shadow: 0 10px 30px rgba(0,0,0,.45);
        font: 12px/1.4 ui-monospace, SFMono-Regular, Consolas, monospace;
        display: none; backdrop-filter: blur(4px);
      }
      #extensioon-main-menu * { box-sizing: border-box; }
      #extensioon-main-menu .ex-header {
        display:flex; align-items:center; justify-content:space-between;
        padding:10px 12px; border-bottom:1px solid #2f2f2f;
        font-weight:700; color:#fff;
      }
      #extensioon-main-menu .ex-body { padding:10px 12px; }
      #extensioon-main-menu .ex-status { white-space:pre-wrap; color:#d8d8d8; margin-bottom:10px; }
      #extensioon-main-menu .ex-actions { display:flex; flex-wrap:wrap; gap:6px; }
      #extensioon-main-menu button {
        background:#232323; color:#f2f2f2; border:1px solid #444; border-radius:6px;
        padding:6px 8px; cursor:pointer; font: inherit;
      }
      #extensioon-main-menu button:hover { background:#2d2d2d; border-color:#666; }
      #extensioon-main-menu .ex-muted { color:#9aa0a6; margin-top:8px; }
      #extensioon-main-menu .ex-close { background:transparent; border:none; color:#bbb; font-size:14px; padding:2px 6px; }
      #extensioon-main-menu .ex-close:hover { color:#fff; background:#2a2a2a; }
    `;
    document.documentElement.appendChild(style);

    const menu = document.createElement('div');
    menu.id = 'extensioon-main-menu';
    menu.innerHTML = `
      <div class="ex-header">
        <span>Extensioon-SCRIPT</span>
        <button class="ex-close" id="ex-close" title="Fechar (K/ESC)">x</button>
      </div>
      <div class="ex-body">
        <div class="ex-status" id="ex-status"></div>
        <div class="ex-actions">
          <button id="ex-reload">Recarregar (F5)</button>
          <button id="ex-status-btn">Atualizar status</button>
          <button id="ex-screenshot">Screenshot</button>
          <button id="ex-copy-logs">Copiar logs</button>
          <button id="ex-xbox-panel">Painel Xbox</button>
        </div>
        <div class="ex-muted">Tecla <b>K</b>: abre/fecha menu. F5 recarrega scripts do GitHub.</div>
      </div>
    `;
    document.documentElement.appendChild(menu);

    const q = (id) => menu.querySelector('#' + id);
    q('ex-close').onclick = () => hideMenu();
    q('ex-reload').onclick = () => location.reload();
    q('ex-status-btn').onclick = () => renderMenuStatus();
    q('ex-screenshot').onclick = async () => {
      const api = window.__EXTENSIOON_XBOX_AI_BRIDGE__;
      if (!api || !api.captureScreenshot) return renderMenuStatus('Módulo xbox-ai-bridge não disponível nesta página.');
      try {
        const shot = await api.captureScreenshot();
        window.__EXTENSIOON_LAST_SCREENSHOT__ = shot;
        renderMenuStatus(`Screenshot OK (${shot.source} ${shot.width}x${shot.height}).`);
      } catch (e) {
        renderMenuStatus('Screenshot falhou: ' + (e && e.message ? e.message : String(e)));
      }
    };
    q('ex-copy-logs').onclick = async () => {
      const api = window.__EXTENSIOON_XBOX_AI_BRIDGE__;
      const logs = api && api.getLogs ? api.getLogs(150) : (APP.results || []);
      const text = JSON.stringify(logs, null, 2);
      try {
        await navigator.clipboard.writeText(text);
        renderMenuStatus('Logs/resultados copiados.');
      } catch {
        console.log('[Extensioon-SCRIPT] dump:', text);
        renderMenuStatus('Clipboard indisponível; dump no console.');
      }
    };
    q('ex-xbox-panel').onclick = () => {
      const api = window.__EXTENSIOON_XBOX_AI_BRIDGE__;
      if (!api) return renderMenuStatus('Módulo xbox-ai-bridge não disponível nesta página.');
      if (api.showPanel) api.showPanel();
      else if (api.togglePanel) api.togglePanel();
      renderMenuStatus('Painel Xbox acionado.');
    };
  }

  function getMenuSummary() {
    const loaded = APP.results.filter((r) => r.status === 'loaded').map((r) => r.id);
    const failed = APP.results.filter((r) => r.status === 'error').map((r) => r.id);
    const skipped = APP.results.filter((r) => r.status && r.status.startsWith('skipped')).map((r) => r.id);
    const xbox = window.__EXTENSIOON_XBOX_AI_BRIDGE__;
    const xboxStatus = xbox && xbox.getStatus ? xbox.getStatus() : null;
    return {
      version: APP.version,
      loaded,
      failed,
      skipped,
      href: location.host,
      xbox: xboxStatus ? { logs: xboxStatus.logs, polling: xboxStatus.polling, ai: xboxStatus.aiEndpointSet } : null,
    };
  }

  function renderMenuStatus(extra) {
    ensureMenu();
    const el = document.getElementById('ex-status');
    if (!el) return;
    const s = getMenuSummary();
    const lines = [
      `versão: ${s.version}`,
      `host: ${s.href}`,
      `módulos ok: ${s.loaded.join(', ') || '-'}`,
      `falhas: ${s.failed.join(', ') || '-'}`,
      `ignorados: ${s.skipped.join(', ') || '-'}`,
    ];
    if (s.xbox) lines.push(`xbox: logs=${s.xbox.logs} poll=${s.xbox.polling} ai=${s.xbox.ai ? 'set' : 'off'}`);
    else lines.push('xbox: módulo não ativo nesta página');
    if (extra) lines.push('', String(extra));
    el.textContent = lines.join('\n');
  }

  function showMenu() {
    ensureMenu();
    const menu = document.getElementById('extensioon-main-menu');
    menu.style.display = 'block';
    renderMenuStatus();
  }

  function hideMenu() {
    const menu = document.getElementById('extensioon-main-menu');
    if (menu) menu.style.display = 'none';
  }

  function toggleMenu() {
    ensureMenu();
    const menu = document.getElementById('extensioon-main-menu');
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
    const fn = new Function('ctx', code);
    await fn(ctx);
    return { id: mod.id, status: 'loaded' };
  }

  async function bootstrap() {
    log('main.js (raiz): bootstrap iniciando...');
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
