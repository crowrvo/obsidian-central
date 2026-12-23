# Central (plugin Obsidian)

Painel central do vault: dashboard com indicadores e atalhos, agenda (com calendários ICS), páginas de projeto e de tarefa, e sincronização com um Cloudflare Worker próprio.

## Instalar no celular (BRAT)
1. Instale o plugin **BRAT** pela loja do Obsidian e ative.
2. BRAT → *Add Beta plugin* → `crowrvo/obsidian-central`.
3. Ative **Trabalho** e configure a sincronização (URL do Worker + token).

## Desenvolvimento
Código em `src/` (ESM), empacotado pelo esbuild em `main.js` (não versionado). Helpers genéricos vêm de [`obsidian-kit`](https://github.com/crowrvo/obsidian-kit).

```
npm install
npm run dev      # rebuild contínuo
npm run lint && npm run build && npm test
```

| Pasta | Conteúdo |
|---|---|
| `src/main.js` | plugin: ciclo de vida, settings, views |
| `src/plugin/` | métodos do plugin por assunto (agenda, trabalho, atalhos, sync) |
| `src/views/` | dashboard e agenda |
| `src/panels/` | painéis embutidos nas notas (projeto, tarefa, concessão) |
| `src/modals/` | modais |
| `src/domain/` | regras de tarefas, estatísticas, concessões, calendário (feriados, folgas, dia útil) |
| `src/agenda/` | parser ICS/RRULE e itens da agenda |
| `src/sync/` | motor de sincronização com o Worker |

## Publicar nova versão
1. Atualize `version` em `manifest.json`.
2. `git tag <versão> && git push --tags` — a action gera o `main.js` e cria o release.

Configurações locais (`data.json`) e o estado da sincronização nunca vão para este repositório.
