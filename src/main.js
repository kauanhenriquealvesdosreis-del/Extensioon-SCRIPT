/**
 * LEGADO/COMPAT: a fonte principal agora é /main.js (raiz).
 * Este arquivo é mantido apenas para compatibilidade.
 * O loader.user.js aponta para /main.js.
 */
(async (LOADER) => {
  const { get, root, log } = LOADER;

  function getNonce() {
    try { const s = document.querySelector('script[nonce]'); return (s && (s.nonce || s.getAttribute('nonce'))) || ''; } catch { return ''; }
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
        s.textContent = `(async()=>{const __id=${JSON.stringify(id)};const __b=window[__id];if(!__b)return;try{const __r=await (async function(${argName}){\n${code}\n})(__b.value); if(window[__id]&&!__b.done){__b.done=true;__b.resolve(__r);}}catch(e){if(window[__id]&&!__b.done){__b.done=true;__b.reject(e);}}finally{try{delete window[__id];}catch(_){} }})();`;
        s.onerror = () => { try { const b = window[id]; if (b && !b.done) { b.done = true; b.reject(new Error('Falha ao injetar script (CSP nonce bloqueado?)')); } delete window[id]; } catch (_) {} };
        (document.head || document.documentElement).appendChild(s);
        s.remove();
      });
    }
  }

  log('src/main.js é legado; redirecionando para /main.js ...');
  const code = await get(`${root}/main.js`);
  await runCode('LOADER', LOADER, code);
})(LOADER);
