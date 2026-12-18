# Extensioon-SCRIPT

Sistema modular de scripts para Tampermonkey, carregado pelo GitHub.

## Como funciona

- `loader.user.js` = **único script instalado no Tampermonkey** (leve). Ele só busca o `src/main.js` no GitHub.
- `src/main.js` = bootstrap: lê o `manifest.json`, carrega os módulos habilitados em ordem.
- `manifest.json` = registro dos módulos (liga/desliga, caminho, descrição, match opcional).
- `modules/` = seus scripts separados (um arquivo por funcionalidade).

Assim você edita/publica os módulos no GitHub e o navegador carrega a versão atual (o loader usa `?t=Date.now()` para evitar cache).

## Instalação (1 vez)

1. Instale a extensão Tampermonkey no navegador.
2. Crie um script novo no Tampermonkey.
3. Cole o conteúdo de `loader.user.js` (o script leve).
4. Salve. Pronto: o loader vai puxar o resto do GitHub.

## Pré-requisito (GitHub)

O loader busca os arquivos em:

`https://raw.githubusercontent.com/<REPO>/<BRANCH>/...`

Config padrão no `loader.user.js`:

- `REPO = "kauanhenriquealvesdosreis-del/Extensioon-SCRIPT"`
- `BRANCH = "main"`

Se o seu repositório/branch for outro, ajuste essas 2 linhas no loader.

> Observação: para o `raw.githubusercontent.com` funcionar sem token, o repositório precisa estar **público** (ou você precisa adaptar o loader para usar um token, o que não é recomendado colocar em script público).

## Adicionar um novo módulo

1. Crie um arquivo em `modules/`, por exemplo `modules/meu-script.js`.
2. Registre no `manifest.json`:

```json
{
  "id": "meu-script",
  "file": "modules/meu-script.js",
  "enabled": true,
  "description": "O que esse script faz."
}
```

3. Commit + push para o GitHub. O loader vai carregar automaticamente na próxima execução.

## Formato de um módulo

Cada módulo é executado com `ctx` (contexto compartilhado):

```js
(() => {
  const log = (ctx.state.logger && ctx.state.logger.info) || ctx.log;
  log('meu módulo rodou');
  ctx.register('meu-script', { ok: true });
})();
```

`ctx` disponível:
- `ctx.get(url)` - baixa texto (via GM_xmlhttpRequest do loader)
- `ctx.root` / `ctx.repo` / `ctx.branch`
- `ctx.log(...)` / `ctx.error(...)`
- `ctx.manifest` - manifest carregado
- `ctx.state` - estado compartilhado entre módulos
- `ctx.register(nome, api)` - registra API do módulo

## Match opcional por módulo

No `manifest.json`, um módulo pode ter `match` (lista de regex testadas contra `location.href`):

```json
{
  "id": "so-no-youtube",
  "file": "modules/meu-script.js",
  "enabled": true,
  "match": ["^https://(www\\.)?youtube\\.com/"]
}
```

## Debug

No console do navegador (F12):

- `window.__EXTENSIOON_SCRIPT__` mostra manifest, resultados e estado.
- Atalho do módulo de exemplo: `Alt+Shift+S` mostra status.

## Estrutura

```text
loader.user.js        # script leve para instalar no Tampermonkey
manifest.json         # registro dos módulos
src/
  main.js             # bootstrap
modules/
  utils/logger.js     # util compartilhado
  example-notify.js   # exemplo
  example-style.js    # exemplo (desativado)
  example-hotkey.js   # exemplo
```
