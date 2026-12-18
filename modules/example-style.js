/**
 * Módulo: style (exemplo, desativado por padrão no manifest)
 * Aplica um contorno discreto no body para confirmar que o módulo rodou.
 * Para ativar: defina "enabled": true no manifest.json.
 */
(() => {
  const id = 'extensioon-script-style';
  if (document.getElementById(id)) return;

  const style = document.createElement('style');
  style.id = id;
  style.textContent = `
    body { outline: 3px solid #7c3aed !important; outline-offset: -3px; }
  `;
  document.documentElement.appendChild(style);

  const log = (ctx.state.logger && ctx.state.logger.info) || ctx.log;
  log('style: destaque visual aplicado (exemplo).');
  ctx.register('style', { applied: true });
})();
