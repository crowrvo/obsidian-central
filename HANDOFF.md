# Handoff — 2026-12-23

## Estado
| Repo | Versão | Conteúdo |
|---|---|---|
| [obsidian-kit](https://github.com/crowrvo/obsidian-kit) | v0.1.0 | helpers compartilhados (datas, notas, gráficos SVG, UI, mixins, dinheiro); só código-fonte, embutido no build de cada plugin |
| obsidian-central (este) | 1.17.0 | `src/` (ESM + esbuild); id de tarefa, serviços/portas, conflitos de sync com escolha; plugins fora do sync; área Trabalho/Pessoal; favoritos por dispositivo; expediente 10–19, feriados/folgas e dia útil (`src/domain/calendar.js`); aviso de URL ICS ausente |
| [obsidian-financas](https://github.com/crowrvo/obsidian-financas) | 0.3.1 | contas, lançamentos mensais, orçamento, recorrentes, parcelas/empréstimos, OFX/CSV, nota da conta estilo banco |
| [obsidian-novel](https://github.com/crowrvo/obsidian-novel) | 0.2.2 | manuscrito, capítulos ordenáveis, metas diárias, compilação (pandoc), pastas de apoio |

Vault: `Documents\Obsidian\Central` (antes "Crowrvo novel"). A obra está em `Novel/` (livros em `Novel/03 - Livros/<livro>/Capítulos`). Backups em `Documents\Obsidian\Backups`.

## Próximo: levar os novos plugins ao sync (Worker)
O `SyncEngine` (`src/sync/`) foi escrito só com o Central em mente. Revisar:

1. ~~Exclusões por plugin~~ e 2. ~~Código de plugin~~ — feito na 1.13.0: `.obsidian/plugins/**` e `community-plugins.json` não sincronizam (cada aparelho instala só o que usa, via BRAT). O que já estiver no Worker nessas pastas fica lá, ignorado.
3. **Movimentação em massa** — a reorganização para `Novel/` e o rename do vault geraram delete+create de todos os arquivos da obra; conferir a 1ª sincronização (sem conflitos `*.conflict*`, sem duplicados no celular).
4. ~~Nomes temporários do Novel~~ — ignorados desde a 1.11.0.
5. Testes do motor: `test/sync-engine.test.mjs` (decide, exclusões).

## Por dispositivo (não sincroniza)
Desde a 1.13.0 `.obsidian/plugins/**` fica fora do sync, então o `data.json` de cada plugin é local. O Central usa isso para:
- `dashArea`: aba Tudo/Trabalho/Pessoal do dashboard (este PC: Pessoal; PC do trabalho: Trabalho).
- `favProjects`: projetos favoritos (estrela no card e no painel), que sobem para o topo junto com suas tarefas. Este PC: LOKI.
- Também locais: URL/token do Worker e calendários ICS — configurar em cada aparelho.

Área do projeto: `area: Trabalho|Pessoal` no frontmatter (sem área = Trabalho); tarefa herda do projeto. `Templates/Projeto.md` já cria com `area: Trabalho`.

## Vault
- Projeto **LOKI** (`Projetos/LOKI.md`, Pessoal) com passado/presente/futuro e tarefas #109–#125, montadas do git e do `docs/roadmap.md` de `D:\Projetos\loki`.

## Pendências menores
- Botões de comando/criação: relato de que não funcionam no PC do trabalho (aqui funcionaram). Investigar lá: QuickAdd/Buttons instalados? erros no console?
- Integrar KPI do Finanças no dashboard do Central via `app.plugins.plugins.financas.api` (`monthSummary`, `balances`).
- Testar no celular: nota da conta (layout estreito), Manuscrito e modais.
