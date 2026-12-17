import * as obsidian from 'obsidian';
import { copyText } from 'obsidian-kit';
import { concessaoParts } from '../domain/concessao.js';
import { conflictPaths, conflictsFor } from '../domain/services.js';
import { ServiceModal } from '../modals/service.js';

// Cliente de um serviço: tag de concessão mais específica.
export function serviceClientTag(s) {
  return s.tags.filter((t) => concessaoParts(t).length).sort((a, b) => b.length - a.length)[0] || '';
}

export function copyBtn(parent, value, label) {
  const b = parent.createEl('button', { cls: 'central-open-btn', attr: { 'aria-label': 'Copiar ' + label, title: 'Copiar ' + label } });
  obsidian.setIcon(b, 'copy');
  b.addEventListener('click', async () => { new obsidian.Notice((await copyText(value)) ? 'Copiado' : 'Não foi possível copiar.'); });
}

// Seção "Serviços" (projeto e concessão): tabela servidor · pasta · porta(s) · serviço. pre: preenchimento do "+ Serviço".
export function renderServicesCard(parent, plugin, list, all, pre) {
  const card = parent.createDiv({ cls: 'central-card' });
  const head = card.createDiv({ cls: 'central-cc-head' });
  head.createEl('h2', { text: 'Serviços' });
  const add = head.createEl('button', { cls: 'central-small-btn', text: '+ Serviço' });
  add.addEventListener('click', () => new ServiceModal(plugin.app, plugin, null, pre).open());
  if (!list.length) { card.createDiv({ cls: 'central-empty-text', text: 'Nenhum serviço cadastrado.' }); return card; }
  const bad = conflictPaths(all);
  const tbl = card.createEl('table', { cls: 'central-svc-table' });
  const tr = tbl.createEl('thead').createEl('tr');
  for (const h of ['Servidor', 'Pasta', 'Porta(s)', 'Serviço']) tr.createEl('th', { text: h });
  const body = tbl.createEl('tbody');
  const sorted = list.slice().sort((a, b) => a.servidor.localeCompare(b.servidor, 'pt-BR') || a.name.localeCompare(b.name, 'pt-BR'));
  for (const s of sorted) {
    const row = body.createEl('tr', { cls: bad.has(s.file.path) ? 'is-conflict' : '' });
    if (bad.has(s.file.path)) row.setAttr('title', 'Porta em conflito com: ' + conflictsFor(s, all).map((c) => c.name).join(', '));
    row.createEl('td', { text: s.servidor || '–' });
    const tdp = row.createEl('td', { cls: 'central-svc-path' });
    tdp.createSpan({ text: s.pasta || '–' });
    if (s.pasta) copyBtn(tdp, s.pasta, 'pasta');
    row.createEl('td', { cls: 'central-svc-ports', text: s.portsText || '–' });
    const tds = row.createEl('td');
    const a = tds.createEl('a', { text: s.name });
    a.addEventListener('click', (e) => { e.preventDefault(); plugin.openNote(s.file, e); });
  }
  return card;
}
