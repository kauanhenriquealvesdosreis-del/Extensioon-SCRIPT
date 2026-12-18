# Better xCloud (vendorizado)

Fonte integrada ao sistema:
- Arquivo: `referenced/xbox/better-xcloud.user.js`
- Origem: https://github.com/redphx/better-xcloud
- Versão vendorizada: 6.7.13
- Licença: MIT (conforme header do userscript)
- Tipo: userscript `@grant none` (executado no contexto da página)

## Como é carregado
- Registrado no `manifest.json` como módulo `better-xcloud` (habilitado).
- Match: `www.xbox.com/*/play*`, `www.xbox.com/*/auth/msa*`, `play.xbox.com/*`.
- Carregado pelo bootstrap do `main.js` via `runCode` (mesmo fluxo dos outros módulos), com cache-bust do loader.

## O que integra (tudo do script)
O arquivo vendorizado contém o Better xCloud completo (bundle), incluindo:
- Patches de rede/player (fetch/RTC/AudioContext/streams) conforme o bundle
- UI/configurações do Better xCloud
- Preferências globais/stream (localStorage próprio `BetterXcloud.*`)
- Suporte a controle/touch/MKb, estatísticas, qualidade/codec, etc. (conforme versão 6.7.13)

## Integração com o Extensioon-SCRIPT
- Menu K (xCloud/Xbox): ação "Better xCloud" mostra detecção de globals (`BX_FLAGS`, `BX_EXPOSED`, `BxLogger`).
- Diagnóstico xCloud inclui bloco `betterXcloud`.
- Storage do Extensioon-SCRIPT continua separado (`extensioon-script:*`); o Better xCloud mantém o storage próprio.

## Limitações / notas
- O loader do Extensioon-SCRIPT roda em `document-end`; o userscript original declara `@run-at document-start`. Isso pode reduzir eficácia de patches que precisam acontecer muito cedo. NÃO VERIFICADO em runtime aqui.
- Script minificado/vendorizado: mudanças internas devem preferir atualizar o arquivo vendorizado por versão.
- Possível sobreposição com módulos locais (`xcloud-pointerlock-fix`, `xcloud-fixes`) em áreas de input/diagnóstico. Se houver conflito, desativar um módulo no `manifest.json`.
