// ==UserScript==
// @name         Extensioon-SCRIPT Loader
// @namespace    https://github.com/kauanhenriquealvesdosreis-del/Extensioon-SCRIPT
// @version      1.0.0
// @description  Loader leve: puxa e executa os módulos do repo GitHub.
// @author       kauanhenriquealvesdosreis-del
// @match        *://*/*
// @run-at       document-end
// @grant        GM_xmlhttpRequest
// @connect      raw.githubusercontent.com
// @downloadURL  https://raw.githubusercontent.com/kauanhenriquealvesdosreis-del/Extensioon-SCRIPT/main/loader.user.js
// @updateURL    https://raw.githubusercontent.com/kauanhenriquealvesdosreis-del/Extensioon-SCRIPT/main/loader.user.js
// ==/UserScript==

(() => {
  'use strict';

  // Ajuste aqui se o repo/branch mudar.
  const REPO = 'kauanhenriquealvesdosreis-del/Extensioon-SCRIPT';
  const BRANCH = 'main';
  const ENTRY = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/src/main.js`;

  const bust = (u) => u + (u.includes('?') ? '&' : '?') + 't=' + Date.now();

  function get(url) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url: bust(url),
        onload: (r) => (r.status >= 200 && r.status < 300)
          ? resolve(r.responseText)
          : reject(new Error('HTTP ' + r.status + ' em ' + url)),
        onerror: () => reject(new Error('Falha de rede: ' + url)),
        ontimeout: () => reject(new Error('Timeout: ' + url)),
      });
    });
  }

  get(ENTRY)
    .then((code) => {
      new Function('LOADER', code)({
        get,
        repo: REPO,
        branch: BRANCH,
        root: `https://raw.githubusercontent.com/${REPO}/${BRANCH}`,
        log: (...a) => console.log('[Extensioon-SCRIPT]', ...a),
        error: (...a) => console.error('[Extensioon-SCRIPT]', ...a),
      });
    })
    .catch((e) => console.error('[Extensioon-SCRIPT] erro ao carregar:', e.message || e));
})();
