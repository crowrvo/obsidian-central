# Handoff — 2026-12-17

## Estado
| Repo | Versão | Conteúdo |
|---|---|---|
| [obsidian-kit](https://github.com/crowrvo/obsidian-kit) | v0.1.0 | helpers compartilhados (datas, notas, gráficos SVG, UI, mixins, dinheiro); só código-fonte, embutido no build de cada plugin |
| obsidian-central (este) | 1.10.0 | `main.js` dividido em `src/` (ESM + esbuild), release por tag via Action |
| [obsidian-financas](https://github.com/crowrvo/obsidian-financas) | 0.3.1 | contas, lançamentos mensais, orçamento, recorrentes, parcelas/empréstimos, OFX/CSV, nota da conta estilo banco |
| [obsidian-novel](https://github.com/crowrvo/obsidian-novel) | 0.2.2 | manuscrito, capítulos ordenáveis, metas diárias, compilação (pandoc), pastas de apoio |

Vault: `Documents\Obsidian\Central` (antes "Crowrvo novel"). A obra está em `Novel/` (livros em `Novel/03 - Livros/<livro>/Capítulos`). Backups em `Documents\Obsidian\Backups`.

## Próximo: levar os novos plugins ao sync (Worker)
O `SyncEngine` (`src/sync/`) foi escrito só com o Central em mente. Revisar:

1. **Exclusões por plugin** — `SYNC_BASE_EXCLUDES` (`src/sync/engine.js`) lista só arquivos do Central. Decidir por plugin:
   - `plugins/novel/data.json`: guarda `history` (meta diária) e é regravado a cada edição de capítulo; sincronizar de dois aparelhos gera conflito. Opções: excluir e manter local, ou mover `history` para uma nota no vault (ex.: `Novel/.metas.json`) e mesclar por dia.
   - `plugins/financas/data.json`: só preferências (`defaultAccount`, `hideValues`); pode sincronizar.
2. **Código de plugin** — `pluginCodeId` já pede confirmação (`PluginCodeModal`) para `main.js`/`manifest.json`/`styles.css` recebidos. Com BRAT nos dois aparelhos, decidir se o código dos plugins deve ser excluído do sync (BRAT atualiza) para evitar o prompt a cada release.
3. **Movimentação em massa** — a reorganização para `Novel/` e o rename do vault geraram delete+create de todos os arquivos da obra; conferir a 1ª sincronização (sem conflitos `*.conflict*`, sem duplicados no celular).
4. **Rename de capítulos pelo Novel** — reordenar usa nomes temporários `~novel-tmp-*`; se o sync rodar no meio, pode subir esses nomes. Considerar excluir `**/~novel-tmp-*` ou adiar o sync durante o reorder.
5. Testes: o motor não tem testes automatizados neste repo (`test/` só tem o smoke). Vale cobrir `decide`, `isSyncExcluded` e `conflictName` antes de mexer.

## Pendências menores
- Integrar KPI do Finanças no dashboard do Central via `app.plugins.plugins.financas.api` (`monthSummary`, `balances`).
- Testar no celular: nota da conta (layout estreito), Manuscrito e modais.
