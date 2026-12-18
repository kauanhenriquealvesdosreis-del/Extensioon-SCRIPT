/**
 * Módulo: hotkey (exemplo)
 * Atalho: Alt+Shift+S -> mostra status dos módulos no console e em um alerta leve.
 */
(() => {
  const HOTKEY = { alt: true, shift: true, key: 'S' };

  function getStatus() {
    const info = window.__EXTENSIOON_SCRIPT__;
    const results = (info && info.results) || [];
    const loaded = results.filter((r) => r.status === 'loaded').map((r) => r.id);
    const errors = results.filter((r) => r.status === 'error').map((r) => r.id);
    return {
      name: info && info.manifest && info.manifest.name,
      version: info && info.manifest && info.manifest.version,
      loaded,
      errors,
      total: results.length,
      at: info && info.loadedAt,
    };
  }

  function onKeydown(e) {
    const hit =
      e.altKey === HOTKEY.alt &&
      e.shiftKey === HOTKEY.shift &&
      (e.key === HOTKEY.key || e.key === HOTKEY.key.toLowerCase());
    if (!hit) return;

    const status = getStatus();
    const log = (ctx.state.logger && ctx.state.logger.info) || ctx.log;
    log('hotkey: status', status);
    // Aviso discreto e não bloqueante via console + título temporário.
    const msg = `[Extensioon-SCRIPT] v${status.version || '?'} | carregados: ${status.loaded.join(', ') || 'nenhum'} | erros: ${status.errors.join(', ') || 'nenhum'}`;
    console.info(msg);
    const old = document.title;
    document.title = msg;
    setTimeout(() => { document.title = old; }, 2500);
  }

  window.addEventListener('keydown', onKeydown, false);
  ctx.register('hotkey', { shortcut: 'Alt+Shift+S', getStatus });
  const log = (ctx.state.logger && ctx.state.logger.info) || ctx.log;
  log('hotkey: pronto (Alt+Shift+S para status).');
})();
