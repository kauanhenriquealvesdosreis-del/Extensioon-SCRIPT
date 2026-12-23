/**
 * Módulo: xbox-ai-bridge
 * Objetivo: ponte de ferramentas para Xbox/xCloud (play.xbox.com) com captura de logs,
 * screenshot e integração com endpoint de IA/comandos (configurável).
 *
 * Seguro por padrão: não executa código arbitrário recebido remotamente.
 * Comandos suportados: ping, status, getLogs, clearLogs, screenshot, askAi.
 */
(() => {
  const KEY = 'extensioonScript.xboxAiBridge';
  const DEFAULTS = {
    enabled: true,
    // Endpoint de IA (OpenAI-compatible: POST /v1/chat/completions). Ex.: https://api.openai.com/v1/chat/completions
    aiEndpoint: '',
    apiKey: '',
    model: 'gpt-4o-mini',
    // Endpoint para buscar comandos (GET -> JSON). Opcional.
    commandsUrl: '',
    // Endpoint para postar resultados (POST JSON). Se vazio, usa commandsUrl.
    resultsUrl: '',
    commandsPollMs: 0, // 0 = desativado
    logLimit: 120,
    maxLogChars: 1200,
    keepLastScreenshot: false, // false = n?o guarda dataUrl grande em mem?ria
    screenshotFormat: 'image/jpeg', // image/jpeg | image/png
    screenshotQuality: 0.68,
    screenshotScale: 0.65,
    autoSendLogs: false,
  };

  function loadConfig() {
    try {
      const raw = localStorage.getItem(KEY);
      return { ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}) };
    } catch {
      return { ...DEFAULTS };
    }
  }

  function saveConfig(cfg) {
    localStorage.setItem(KEY, JSON.stringify(cfg));
  }

  const config = loadConfig();
  const logs = [];
  const commandState = { lastPollAt: null, lastResult: null, polling: false, timer: null };

  function pushLog(level, args) {
    const maxChars = Math.max(200, Number(config.maxLogChars) || 1200);
    const entry = {
      ts: new Date().toISOString(),
      level,
      message: args.map((a) => {
        if (typeof a === 'string') return a;
        try { return JSON.stringify(a); } catch { return String(a); }
      }).join(' ').slice(0, maxChars),
    };
    logs.push(entry);
    const limit = Math.max(20, Number(config.logLimit) || 120);
    if (logs.length > limit) logs.splice(0, logs.length - limit);
    return entry;
  }

  function hookConsole() {
    if (window.__EXTENSIOON_XBOX_LOG_HOOKED__) return;
    window.__EXTENSIOON_XBOX_LOG_HOOKED__ = true;
    ['log', 'info', 'warn', 'error', 'debug'].forEach((level) => {
      const orig = console[level].bind(console);
      console[level] = (...args) => {
        try { pushLog(level, args); } catch {}
        orig(...args);
      };
    });
  }

  function getLogs(limit = 50) {
    const n = Math.max(0, Math.min(limit, logs.length));
    return logs.slice(logs.length - n);
  }

  function clearLogs() {
    logs.length = 0;
  }

  function findCaptureTarget() {
    const videos = Array.from(document.querySelectorAll('video'));
    const canvases = Array.from(document.querySelectorAll('canvas'));
    const pickLargest = (els) => {
      let best = null;
      let bestArea = 0;
      for (const el of els) {
        const r = el.getBoundingClientRect();
        const area = Math.max(0, r.width) * Math.max(0, r.height);
        if (area > bestArea) { best = el; bestArea = area; }
      }
      return best;
    };
    return { video: pickLargest(videos), canvas: pickLargest(canvases) };
  }

  async function captureScreenshot() {
    const { video, canvas } = findCaptureTarget();
    const source = video || canvas;
    if (!source) throw new Error('Nenhum <video> ou <canvas> encontrado para screenshot.');

    const w0 = source.videoWidth || source.width || source.clientWidth || 0;
    const h0 = source.videoHeight || source.height || source.clientHeight || 0;
    if (!w0 || !h0) throw new Error('Fonte de captura sem dimensões válidas.');

    const scale = Math.max(0.1, Math.min(1, Number(config.screenshotScale) || 0.75));
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));

    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const g = out.getContext('2d');
    if (!g) throw new Error('Canvas 2D indisponível.');

    try {
      g.drawImage(source, 0, 0, w, h);
    } catch (e) {
      throw new Error('Falha ao desenhar frame (possível DRM/CORS/taint): ' + (e && e.message ? e.message : e));
    }

    let dataUrl;
    try {
      dataUrl = out.toDataURL(config.screenshotFormat, config.screenshotQuality);
    } catch (e) {
      throw new Error('Falha ao exportar screenshot (canvas tainted?): ' + (e && e.message ? e.message : e));
    }

    return {
      dataUrl,
      width: w,
      height: h,
      source: video ? 'video' : 'canvas',
      at: new Date().toISOString(),
    };
  }

  async function postJson(url, payload) {
    if (!ctx.request) throw new Error('Loader sem suporte a request(); atualize o loader.user.js.');
    const headers = { 'Content-Type': 'application/json' };
    if (config.apiKey) headers.Authorization = 'Bearer ' + config.apiKey;
    const res = await ctx.request(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      noBust: true,
      timeout: 45000,
    });
    return res.text;
  }

  async function askAI({ prompt, includeScreenshot = false, includeLogs = false, logLimit = 30 }) {
    if (!config.aiEndpoint) throw new Error('aiEndpoint não configurado (veja config).');

    const content = [{ type: 'text', text: prompt || 'Analise o estado atual.' }];
    let shot = null;
    if (includeScreenshot) {
      shot = await captureScreenshot();
      content.push({ type: 'image_url', image_url: { url: shot.dataUrl } });
    }
    if (includeLogs) {
      content.push({ type: 'text', text: 'LOGS:\n' + JSON.stringify(getLogs(logLimit), null, 2) });
    }

    const body = {
      model: config.model,
      messages: [
        { role: 'system', content: 'Você é um assistente técnico. Responda de forma objetiva e prática.' },
        { role: 'user', content },
      ],
      temperature: 0.2,
    };

    const raw = await postJson(config.aiEndpoint, body);
    let parsed;
    try { parsed = JSON.parse(raw); } catch { parsed = { raw }; }
    const answer = parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].message
      ? parsed.choices[0].message.content
      : raw;
    return { answer, raw: parsed, screenshot: shot ? { width: shot.width, height: shot.height, source: shot.source, at: shot.at } : null };
  }

  async function postResult(result) {
    const url = config.resultsUrl || config.commandsUrl;
    if (!url) return { posted: false, reason: 'resultsUrl/commandsUrl vazio' };
    const raw = await postJson(url, { type: 'extensioon-script-result', result, at: new Date().toISOString() });
    return { posted: true, raw };
  }

  async function executeCommand(cmd) {
    const type = cmd && cmd.type;
    const id = cmd && cmd.id;
    const base = { id, type, at: new Date().toISOString() };
    try {
      switch (type) {
        case 'ping':
          return { ...base, ok: true, pong: true };
        case 'status':
          return { ...base, ok: true, status: getStatus() };
        case 'getLogs':
          return { ...base, ok: true, logs: getLogs(Number(cmd.limit) || 50) };
        case 'clearLogs':
          clearLogs();
          return { ...base, ok: true, cleared: true };
        case 'screenshot': {
          const shot = await captureScreenshot();
          const payload = { ...base, ok: true, screenshot: { width: shot.width, height: shot.height, source: shot.source, at: shot.at, dataUrl: shot.dataUrl } };
          if (cmd.sendToAi) {
            payload.ai = await askAI({ prompt: cmd.prompt || 'Analise esta screenshot.', includeScreenshot: false, includeLogs: !!cmd.includeLogs, logLimit: Number(cmd.logLimit) || 30 });
          }
          return payload;
        }
        case 'askAi': {
          const ai = await askAI({
            prompt: cmd.prompt || 'Analise o estado atual.',
            includeScreenshot: !!cmd.includeScreenshot,
            includeLogs: !!cmd.includeLogs,
            logLimit: Number(cmd.logLimit) || 30,
          });
          return { ...base, ok: true, ai };
        }
        default:
          return { ...base, ok: false, error: 'Comando não suportado: ' + String(type) };
      }
    } catch (e) {
      return { ...base, ok: false, error: e && e.message ? e.message : String(e) };
    }
  }

  async function pollCommandsOnce() {
    if (!config.commandsUrl) return { ok: false, error: 'commandsUrl não configurado' };
    if (!ctx.request) return { ok: false, error: 'Loader sem suporte a request()' };
    commandState.lastPollAt = new Date().toISOString();
    const res = await ctx.request(config.commandsUrl, { method: 'GET', timeout: 30000 });
    let data;
    try { data = JSON.parse(res.text); } catch { data = res.text; }
    const commands = Array.isArray(data) ? data : (data && Array.isArray(data.commands) ? data.commands : []);
    const results = [];
    for (const cmd of commands) {
      const r = await executeCommand(cmd);
      results.push(r);
      try { await postResult(r); } catch (e) { r.postError = e && e.message ? e.message : String(e); }
    }
    // guarda vers?o leve (sem dataUrl/base64) para n?o vazar RAM
    const lightResults = results.map((r) => {
      if (!r || typeof r !== 'object') return r;
      const copy = { ...r };
      if (copy.screenshot && copy.screenshot.dataUrl) {
        copy.screenshot = { ...copy.screenshot, dataUrl: undefined, omitted: true };
      }
      if (copy.ai && copy.ai.raw && typeof copy.ai.raw === 'object') {
        // evita reter payload bruto grande
        copy.ai = { ...copy.ai, raw: undefined };
      }
      return copy;
    });
    commandState.lastResult = { at: new Date().toISOString(), count: commands.length, results: lightResults };
    // limita reten??o
    if (commandState.lastResult.results.length > 20) {
      commandState.lastResult.results = commandState.lastResult.results.slice(-20);
    }
    return commandState.lastResult;
  }

  function startPolling() {
    stopPolling();
    const ms = Number(config.commandsPollMs) || 0;
    if (!ms || !config.commandsUrl) return;
    commandState.timer = setInterval(() => {
      if (commandState.polling) return;
      commandState.polling = true;
      pollCommandsOnce()
        .catch((e) => { commandState.lastResult = { at: new Date().toISOString(), error: e && e.message ? e.message : String(e) }; })
        .finally(() => { commandState.polling = false; });
    }, Math.max(1500, ms));
  }

  function stopPolling() {
    if (commandState.timer) clearInterval(commandState.timer);
    commandState.timer = null;
  }

  function getStatus() {
    return {
      enabled: !!config.enabled,
      href: location.href,
      logs: logs.length,
      aiEndpointSet: !!config.aiEndpoint,
      commandsUrlSet: !!config.commandsUrl,
      commandsPollMs: Number(config.commandsPollMs) || 0,
      polling: !!commandState.timer,
      lastPollAt: commandState.lastPollAt,
      ua: navigator.userAgent,
    };
  }

  // UI mínima (painel)
  function ensurePanel() {
    if (document.getElementById('xbox-ai-bridge-panel')) return;
    const panel = document.createElement('div');
    panel.id = 'xbox-ai-bridge-panel';
    panel.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483647;background:#111;color:#eee;font:12px/1.4 monospace;padding:10px;border:1px solid #444;border-radius:8px;max-width:320px;box-shadow:0 4px 16px rgba(0,0,0,.4);display:none';
    panel.innerHTML = `
      <div style="font-weight:bold;margin-bottom:6px">Extensioon Xbox AI Bridge</div>
      <div id="xbox-ai-bridge-status" style="margin-bottom:8px;white-space:pre-wrap"></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button id="xbox-ai-bridge-shot">Screenshot</button>
        <button id="xbox-ai-bridge-logs">Copiar logs</button>
        <button id="xbox-ai-bridge-poll">Poll cmds</button>
        <button id="xbox-ai-bridge-close">Fechar</button>
      </div>
      <div style="margin-top:6px;color:#aaa">Alt+Shift+X abre/fecha</div>
    `;
    document.documentElement.appendChild(panel);

    const byId = (id) => panel.querySelector('#' + id);
    byId('xbox-ai-bridge-close').onclick = () => { panel.style.display = 'none'; };
    byId('xbox-ai-bridge-shot').onclick = async () => {
      try {
        const shot = await captureScreenshot();
        window.__EXTENSIOON_LAST_SCREENSHOT__ = config.keepLastScreenshot ? shot : { ...shot, dataUrl: undefined, omitted: true };
        (ctx.state.logger?.info || ctx.log)('screenshot capturado', { width: shot.width, height: shot.height, source: shot.source });
        refreshPanel();
      } catch (e) { (ctx.state.logger?.error || ctx.error)('screenshot falhou:', e.message || e); refreshPanel(e.message || String(e)); }
    };
    byId('xbox-ai-bridge-logs').onclick = async () => {
      const text = JSON.stringify(getLogs(100), null, 2);
      try { await navigator.clipboard.writeText(text); (ctx.state.logger?.info || ctx.log)('logs copiados'); }
      catch { console.log('[Extensioon-SCRIPT] logs:', text); }
      refreshPanel();
    };
    byId('xbox-ai-bridge-poll').onclick = async () => {
      try { await pollCommandsOnce(); refreshPanel(); }
      catch (e) { refreshPanel(e.message || String(e)); }
    };
  }

  function refreshPanel(extra) {
    const panel = document.getElementById('xbox-ai-bridge-panel');
    if (!panel) return;
    const el = panel.querySelector('#xbox-ai-bridge-status');
    const s = getStatus();
    el.textContent = `logs: ${s.logs}\nai: ${s.aiEndpointSet ? 'set' : 'não setado'}\ncmds: ${s.commandsUrlSet ? 'set' : 'não setado'}\npoll: ${s.polling ? s.commandsPollMs + 'ms' : 'off'}${extra ? '\n' + extra : ''}`;
  }

  function togglePanel() {
    ensurePanel();
    const panel = document.getElementById('xbox-ai-bridge-panel');
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    refreshPanel();
  }

  function onKeydown(e) {
    if (e.altKey && e.shiftKey && (e.key === 'X' || e.key === 'x')) {
      e.preventDefault();
      togglePanel();
    }
  }

  // Boot
  hookConsole();
  ensurePanel();
  if (!window.__EXTENSIOON_XBOX_AI_BRIDGE_KEYBOUND__) {
    window.__EXTENSIOON_XBOX_AI_BRIDGE_KEYBOUND__ = true;
    window.addEventListener('keydown', onKeydown, false);
  }
  if (config.commandsPollMs > 0 && config.commandsUrl) startPolling();

  function dispose() {
    stopPolling();
    try { window.removeEventListener('keydown', onKeydown, false); } catch {}
    try { window.__EXTENSIOON_XBOX_AI_BRIDGE_KEYBOUND__ = false; } catch {}
  }

  const api = {
    name: 'xbox-ai-bridge',
    getStatus,
    getLogs,
    clearLogs,
    captureScreenshot,
    askAI,
    executeCommand,
    pollCommandsOnce,
    startPolling,
    stopPolling,
    dispose,
    getConfig: () => ({ ...config, apiKey: config.apiKey ? '***set***' : '' }),
    setConfig: (patch = {}) => {
      Object.assign(config, patch || {});
      // limites de seguran?a (RAM)
      config.logLimit = Math.max(20, Math.min(500, Number(config.logLimit) || 120));
      config.maxLogChars = Math.max(200, Math.min(8000, Number(config.maxLogChars) || 1200));
      config.screenshotScale = Math.max(0.1, Math.min(1, Number(config.screenshotScale) || 0.65));
      config.screenshotQuality = Math.max(0.1, Math.min(1, Number(config.screenshotQuality) || 0.68));
      saveConfig(config);
      if (config.commandsPollMs > 0 && config.commandsUrl) startPolling(); else stopPolling();
      refreshPanel();
      return api.getConfig();
    },
    showPanel: () => { ensurePanel(); document.getElementById('xbox-ai-bridge-panel').style.display = 'block'; refreshPanel(); },
    hidePanel: () => { const p = document.getElementById('xbox-ai-bridge-panel'); if (p) p.style.display = 'none'; },
  };

  ctx.register('xbox-ai-bridge', api);
  window.__EXTENSIOON_XBOX_AI_BRIDGE__ = api;
  (ctx.state.logger?.info || ctx.log)('xbox-ai-bridge pronto (Alt+Shift+X).');
})();
