// ==UserScript==
// @name         Extensioon-SCRIPT Loader
// @namespace    https://github.com/kauanhenriquealvesdosreis-del/Extensioon-SCRIPT
// @version      1.3.0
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

  get(ENTRY)
    .then((code) => {
      new Function('LOADER', code)({
        get,
        request,
        repo: REPO,
        branch: BRANCH,
        root: `https://raw.githubusercontent.com/${REPO}/${BRANCH}`,
        log: (...a) => console.log('[Extensioon-SCRIPT]', ...a),
        error: (...a) => console.error('[Extensioon-SCRIPT]', ...a),
      });
    })
    .catch((e) => console.error('[Extensioon-SCRIPT] erro ao carregar:', e.message || e));
})();
