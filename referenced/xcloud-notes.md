# xCloud (play.xbox.com) - notas / correções

## Observado (logs do usuário)
- 401 em `browser.events.data.microsoft.com/OneCollector/...` (telemetria Microsoft; não é causado pelo script).
- Avisos de Permissions Policy / unload / Sentry do próprio site.
- Erros de rede/transient (RTA websocket, FetchEvent/network error) vindos do app xCloud.

## Correções seguras aplicadas pelo módulo `modules/xcloud-fixes.js`
- Guarda de `beforeunload` para evitar prompt acidental de saída (configurável, desligado por padrão).
- Monitor de estado do stream (detecta `<video>` do xCloud, pronto/playing, resolução).
- Utilitários de diagnóstico (snapshot de estado, logs, última screenshot).
- Hook de erros (`window.error` / `unhandledrejection`) para registrar no buffer de logs.
- API exposta em `window.__EXTENSIOON_XCLOUD_FIXES__`.

## Limitações (NÃO OBSERVADO/sem garantia)
- Captura de screenshot do stream pode falhar se o frame estiver protegido/tainted (DRM/CORS).
- Erros 401 de telemetria da Microsoft são externos; o módulo não bloqueia endpoints internos do Xbox.
- Não há correção invasiva no player xCloud (risco de quebrar streaming). Correções são conservadoras.