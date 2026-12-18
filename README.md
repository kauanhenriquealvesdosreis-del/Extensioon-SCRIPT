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

## Better xCloud (integrado)

O Better xCloud v6.7.13 foi vendorizado no sistema como módulo (`referenced/xbox/better-xcloud.user.js`) e registrado no `manifest.json` para carregar nas páginas do xCloud/Xbox.

- Fonte/upstream: https://github.com/redphx/better-xcloud (MIT)
- Referência local: `referenced/better-xcloud.md`
- O script mantém a UI/config própria do Better xCloud; o menu `K` do Extensioon-SCRIPT mostra diagnóstico/detecção.

Limitação: o loader roda em `document-end` (o userscript original pede `document-start`), então alguns patches iniciais podem não pegar tão cedo. Se houver conflito com módulos locais, desative no `manifest.json`.

## Estrutura (por site)

```text
loader.user.js        # script leve para instalar no Tampermonkey
main.js               # FONTE PRINCIPAL (menu K universal + localStorage + bootstrap)
manifest.json         # registro dos módulos
referenced/           # referências POR SITE (cada site tem pasta própria)
  site-profiles.json  # perfis de detecção/menu por site
  _template/          # modelo para novo site
  xcloud/             # refs xCloud (better-xcloud.md, xcloud-notes.md)
  google/             # refs Google
  youtube/            # refs YouTube
  github/             # refs GitHub
  xbox/               # refs Xbox
  generic/            # refs fallback
src/
  main.js             # compat/legado (aponta para /main.js)
modules/
  utils/logger.js     # util compartilhado
  example-notify.js   # exemplo
  example-style.js    # exemplo (desativado)
  example-hotkey.js   # exemplo
  site-runtime.js     # runtime avançado por site (otimiza/aprimora conteúdo)
  browser-optimizer.js # otimizações brutas de navegador/DOM + comandos predefinidos
  audio-enhancer.js   # aprimoramento de áudio (Web Audio API) para video/audio
  sites/              # scripts POR SITE (uma pasta por site)
    google/
      google-enhance.js  # aprimoramento de conteúdo Google
    xcloud/              # (reservado p/ scripts específicos do site)
  (módulos Xbox/xCloud ficam em referenced/xbox/)
referenced/xbox/
  better-xcloud.user.js      # Better xCloud v6.7.13 (vendorizado, completo)
  xcloud-fixes.js            # correções/diagnóstico conservadores xCloud
  xcloud-pointerlock-fix.js  # mitigação de bug de pointer lock/trava de mouse (Alt+Shift+L)
  xbox-ai-bridge.js          # ponte Xbox/xCloud + IA + logs + screenshot + comandos
```

### Runtime por site (otimização de conteúdo)
- `modules/site-runtime.js` roda em todos os sites: otimiza imagens/links/mídia/texto (lazy/decoding/rel noopener/preload metadata/renderização) e observa DOM (SPA).
- Módulos em `modules/sites/<site>/` registram enhancers no runtime (`registerEnhancer`).
- Config por site fica no localStorage (`extensioon-script:site-runtime:<site>:*`).
- Google: `modules/sites/google/google-enhance.js` aplica melhorias seguras de leitura/links/mídia no conteúdo renderizado.

### Browser Optimizer + comandos predefinidos
- `modules/browser-optimizer.js`: otimizações de navegador/DOM (content-visibility/contain, lazy/async, hardening de links, hints de recursos, compactação opcional).
- Comandos no menu (campo `cmd`): `1` scan, `2` imagens, `3` links/mídia, `4` áudio ON, `5` ultra, `6` áudio boost, `7` status, `8` reset, `9` compact, `0` pause.
- Combinadores: `+` sequencia, `*` agressivo/all, `$` executa. Exemplo: `1+3*+5$`.
- API: `window.__EXTENSIOON_BROWSER_OPTIMIZER__` (`runCommand`, `setConfig`, `scan`, `getStatus`).

### Audio Enhancer
- `modules/audio-enhancer.js`: aprimoramento de áudio via Web Audio API (compressor + EQ low/high + ganho).
- Presets: `off`, `clarity`, `voice`, `bass`, `boost`, `night`.
- API: `window.__EXTENSIOON_AUDIO_ENHANCER__` (`enable`, `disable`, `setPreset`, `setConfig`, `getStatus`).
- Nota: em mídia cross-origin sem CORS o navegador pode bloquear o roteamento Web Audio; o módulo falha de forma segura (não quebra o player).
