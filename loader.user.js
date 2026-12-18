// ==UserScript==
// @name         Extensioon-SCRIPT Loader
// @namespace    https://github.com/kauanhenriquealvesdosreis-del/Extensioon-SCRIPT
// @version      1.5.0
// @description  Loader leve: puxa e executa os módulos do repo GitHub.
// @author       kauanhenriquealvesdosreis-del
// @match        *://*/*
// @run-at       document-end
// @grant        GM_xmlhttpRequest
// @connect      raw.githubusercontent.com
// @connect      *
// @downloadURL  https://raw.githubusercontent.com/kauanhenriquealvesdosreis-del/Extensioon-SCRIPT/main/loader.user.js
// @updateURL    https://raw.githubusercontent.com/kauanhenriquealvesdosreis-del/Extensioon-SCRIPT/main/loader.user.js
// ==/UserScript==

(() => {
  'use strict';

  // Ajuste aqui se o repo/branch mudar.
  const REPO = 'kauanhenriquealvesdosreis-del/Extensioon-SCRIPT';
  const BRANCH = 'main';
  // Fonte principal (raiz). Dê F5 na página para recarregar a versão mais recente.
  const ENTRY = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/main.js`;

  const bust = (u) => u + (u.includes('?') ? '&' : '?') + 't=' + Date.now();

  function request(url, options = {}) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: options.method || 'GET',
        url: options.noBust ? url : bust(url),
        headers: options.headers || {},
        data: options.body,
        responseType: options.responseType,
        timeout: options.timeout || 30000,
        onload: (r) => (r.status >= 200 && r.status < 300)
          ? resolve({ status: r.status, text: r.responseText, headers: r.responseHeaders })
          : reject(new Error('HTTP ' + r.status + ' em ' + url)),
        onerror: () => reject(new Error('Falha de rede: ' + url)),
        ontimeout: () => reject(new Error('Timeout: ' + url)),
      });
    });
  }

  function get(url) {
    return request(url).then((r) => r.text);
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
      // Fallback CSP (ex.: xCloud): injeta <script nonce="..."> com o nonce da página.
      return new Promise((resolve, reject) => {
        const id = '__EXTS_' + Math.random().toString(36).slice(2) + Date.now();
        const nonce = getNonce();
        window[id] = { value: argValue, resolve, reject, done: false };
        const s = document.createElement('script');
        if (nonce) s.setAttribute('nonce', nonce);
        s.textContent = `(async()=>{const __b=window[${JSON.stringify(id)}];try{const ${argName}=__b.value;const __r=await (async()=>{\n${code}\n})();__b.done=true;__b.resolve(__r);}catch(e){__b.done=true;__b.reject(e);}finally{delete window[${JSON.stringify(id)}];}})();`;
        s.onerror = () => {
          if (window[id] && !window[id].done) {
            window[id].reject(new Error('Falha ao injetar script (CSP nonce bloqueado?)'));
            delete window[id];
          }
        };
        (document.head || document.documentElement).appendChild(s);
        s.remove();
      });
    }
  }

  const LOADER = {
    get,
    request,
    repo: REPO,
    branch: BRANCH,
    root: `https://raw.githubusercontent.com/${REPO}/${BRANCH}`,
    log: (...a) => console.log('[Extensioon-SCRIPT]', ...a),
    error: (...a) => console.error('[Extensioon-SCRIPT]', ...a),
  };

  get(ENTRY)
    .then((code) => runCode('LOADER', LOADER, code))
    .catch((e) => console.error('[Extensioon-SCRIPT] erro ao carregar:', e.message || e));
})();
