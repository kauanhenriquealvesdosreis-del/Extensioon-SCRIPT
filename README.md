# Extensioon-SCRIPT

Sistema modular de scripts para Tampermonkey, carregado pelo GitHub.

## Como funciona

- `loader.user.js` = **único script instalado no Tampermonkey** (leve). Ele só busca o `main.js` (raiz) no GitHub.
- `main.js` (raiz) = **fonte principal**: menu (tecla `K`) + bootstrap do `manifest.json` + carregamento dos módulos.
- `manifest.json` = registro dos módulos (liga/desliga, caminho, descrição, match opcional).
- `modules/` = seus scripts separados (um arquivo por funcionalidade).

Assim você edita/publica no GitHub e, ao dar **F5** na página, o loader baixa a versão atual (cache-bust com `?t=Date.now()`).

### Menu universal (adapta por site)
- Pressione `K` para abrir/fechar o menu (ignora quando você está digitando em input/textarea).
- O menu muda conforme o site (perfil): xCloud/Xbox, YouTube, GitHub, ou padrão genérico.
- Ações base: recarregar (F5), status, copiar logs, ver localStorage.
- No xCloud/Xbox: screenshot, painel Xbox, diagnóstico xCloud.
- `Esc` fecha.

### LocalStorage
- Namespace: `extensioon-script:*` (não mistura com outras chaves do site).
- API no console: `window.__EXTENSIOON_SCRIPT__.storage`
  - `storage.get('chave', default)`
  - `storage.set('chave', valor)`
  - `storage.remove('chave')`
  - `storage.keys()` / `storage.dump()`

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

## Módulo Xbox AI Bridge (`modules/xbox-ai-bridge.js`)

Módulo para `xbox.com` / `play.xbox.com` (xCloud). Recursos:
- captura de logs do console (buffer em memória)
- captura de screenshot do `<video>`/`<canvas>` da página
- envio para API de IA (formato OpenAI-compatible `/v1/chat/completions`)
- polling de comandos por endpoint (GET JSON) e postagem de resultado (POST JSON)
- painel rápido: `Alt+Shift+X`

Config (no console da página):

```js
// ver config (apiKey mascarada)
__EXTENSIOON_XBOX_AI_BRIDGE__.getConfig()

// configurar endpoint de IA
__EXTENSIOON_XBOX_AI_BRIDGE__.setConfig({
  aiEndpoint: 'https://api.openai.com/v1/chat/completions',
  apiKey: 'SEU_TOKEN',
  model: 'gpt-4o-mini'
})

// pedir análise com screenshot + logs
await __EXTENSIOON_XBOX_AI_BRIDGE__.askAI({
  prompt: 'Analise o que está na tela e os erros recentes.',
  includeScreenshot: true,
  includeLogs: true
})

// comandos remotos (polling)
__EXTENSIOON_XBOX_AI_BRIDGE__.setConfig({
  commandsUrl: 'https://seu-endpoint/commands',
  resultsUrl: 'https://seu-endpoint/results',
  commandsPollMs: 5000
})
```

Comandos suportados (JSON): `ping`, `status`, `getLogs`, `clearLogs`, `screenshot`, `askAi`.
Por segurança, o módulo **não executa JS arbitrário** recebido remotamente.

## Estrutura

```text
loader.user.js        # script leve para instalar no Tampermonkey
main.js               # FONTE PRINCIPAL (menu K universal + localStorage + bootstrap)
manifest.json         # registro dos módulos
referenced/           # referências (perfis de site, notas xCloud)
src/
  main.js             # compat/legado (aponta para /main.js)
modules/
  utils/logger.js     # util compartilhado
  example-notify.js   # exemplo
  example-style.js    # exemplo (desativado)
  example-hotkey.js   # exemplo
  xcloud-fixes.js            # correções/diagnóstico conservadores xCloud
  xcloud-pointerlock-fix.js  # mitigação de bug de pointer lock/trava de mouse (Alt+Shift+L)
  xbox-ai-bridge.js          # ponte Xbox/xCloud + IA + logs + screenshot + comandos
```
