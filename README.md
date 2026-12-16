# Central (plugin Obsidian)

Painel central do vault: dashboard com indicadores e atalhos, agenda (com calendários ICS), páginas de projeto e de tarefa, e sincronização com um Cloudflare Worker próprio.

## Instalar no celular (BRAT)
1. Instale o plugin **BRAT** pela loja do Obsidian e ative.
2. BRAT → *Add Beta plugin* → `crowrvo/obsidian-central`.
3. Ative **Trabalho** e configure a sincronização (URL do Worker + token).

## Publicar nova versão
1. Atualize `version` em `manifest.json`.
2. Commit e `gh release create <versão> main.js manifest.json styles.css`.

Configurações locais (`data.json`) e o estado da sincronização nunca vão para este repositório.
