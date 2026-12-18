/**
 * Extensioon-SCRIPT - Entry point (executado pelo loader).
 * Contrato: recebe `LOADER` com { get, root, repo, branch, log, error }.
 * Carrega manifest.json e executa os módulos habilitados em ordem.
 */
(async (LOADER) => {
  'use strict';
  const { get, root, log, error } = LOADER;
  const MANIFEST_URL = `${root}/manifest.json`;

  function resolvePath(file) {
    if (/^https?:\/\//i.test(file)) return file;
    return `${root}/${file.replace(/^\//, '')}`;
  }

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
    // O módulo recebe `ctx` (contexto compartilhado). Pode ser sync ou async.
    const fn = new Function('ctx', code);
    await fn(ctx);
    return { id: mod.id, status: 'loaded' };
  }

  try {
    log('bootstrap: lendo manifest...');
    const raw = await get(MANIFEST_URL);
    const manifest = JSON.parse(raw);
    const modules = Array.isArray(manifest.modules) ? manifest.modules : [];
    log(`manifest: ${manifest.name || 'sem-nome'} v${manifest.version || '0.0.0'} (${modules.length} módulos)`);

    const ctx = {
      ...LOADER,
      manifest,
      state: {},
      register(name, api) {
        ctx.state[name] = api;
        log('registrado:', name);
      },
    };

    const results = [];
    for (const mod of modules) {
      try {
        const r = await loadModule(mod, ctx);
        results.push(r);
        if (r.status === 'loaded') log('módulo ok:', mod.id);
        else if (r.status !== 'skipped') log('módulo:', mod.id, r.status);
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        results.push({ id: mod.id, status: 'error', error: msg });
        error('módulo falhou:', mod.id, msg);
      }
    }

    log('bootstrap concluído.', results);
    // Exposto para debug no console do navegador.
    window.__EXTENSIOON_SCRIPT__ = { manifest, results, ctx, loadedAt: new Date().toISOString() };
  } catch (e) {
    error('falha no bootstrap:', e && e.message ? e.message : e);
  }
})(LOADER);
