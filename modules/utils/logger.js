/**
 * Módulo: logger
 * Registra um utilitário de log no contexto compartilhado.
 * Uso por outros módulos: ctx.state.logger.info('msg')
 */
(() => {
  const prefix = '[Extensioon-SCRIPT]';
  const api = {
    info: (...a) => console.log(prefix, '[info]', ...a),
    warn: (...a) => console.warn(prefix, '[warn]', ...a),
    error: (...a) => console.error(prefix, '[error]', ...a),
  };
  ctx.register('logger', api);
  api.info('logger pronto');
})();
