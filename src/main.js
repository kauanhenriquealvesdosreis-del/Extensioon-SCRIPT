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
        s.textContent = `(async()=>{const __b=window[${JSON.stringify(id)}];try{const ${argName}=__b.value;const __r=await (async()=>{\n${code}\n})();__b.done=true;__b.resolve(__r);}catch(e){__b.done=true;__b.reject(e);}finally{delete window[${JSON.stringify(id)}];}})();`;
        s.onerror = () => { if (window[id] && !window[id].done) { window[id].reject(new Error('Falha ao injetar script (CSP nonce bloqueado?)')); delete window[id]; } };
        (document.head || document.documentElement).appendChild(s);
        s.remove();
      });
    }
  }

  log('src/main.js é legado; redirecionando para /main.js ...');
  const code = await get(`${root}/main.js`);
  await runCode('LOADER', LOADER, code);
})(LOADER);
