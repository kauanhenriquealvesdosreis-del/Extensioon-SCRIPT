/**
 * Módulo: notify (exemplo)
 * Registra um evento simples de carregamento.
 */
(() => {
  const log = (ctx.state.logger && ctx.state.logger.info) || ctx.log;
  log('notify: página carregada ->', location.href);
  ctx.register('notify', { lastUrl: location.href, at: new Date().toISOString() });
})();
