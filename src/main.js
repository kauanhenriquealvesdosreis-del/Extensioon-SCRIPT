/**
 * LEGADO/COMPAT: a fonte principal agora é /main.js (raiz).
 * Este arquivo é mantido apenas para compatibilidade.
 * O loader.user.js aponta para /main.js.
 */
(async (LOADER) => {
  const { get, root, log } = LOADER;
  log('src/main.js é legado; redirecionando para /main.js ...');
  const code = await get(`${root}/main.js`);
  const fn = new Function('LOADER', code);
  await fn(LOADER);
})(LOADER);
