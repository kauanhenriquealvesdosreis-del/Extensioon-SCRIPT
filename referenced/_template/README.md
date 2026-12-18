# Template de site

Use esta pasta como base para um novo site.

## Checklist
- Criar `referenced/<site>/README.md`
- Adicionar perfil em `referenced/site-profiles.json`
- Adicionar perfil no `main.js` (SITE_PROFILES) se precisar de acao/menu especifico
- Criar `modules/sites/<site>/` e registrar modulos no `manifest.json` com `match`
- Definir storage keys (namespace global `extensioon-script:*` + chave por site)
