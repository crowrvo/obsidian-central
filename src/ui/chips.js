import * as obsidian from 'obsidian';
import { fmt1, fmtDMs } from 'obsidian-kit';
import { tagLabel } from '../domain/tasks.js';

export function renderTagChips(meta, tags) {
  // Muitas concessionárias do mesmo grupo viram um chip só ("Grupo · 5"), para não estourar a linha.
  const groups = {};
  const out = [];
  for (const tag of tags || []) {
    const parts = tag.split('/');
    if (parts[0] === 'concessao' && parts.length > 2) {
      const g = parts.slice(0, 2).join('/');
      if (!groups[g]) { groups[g] = []; out.push({ group: g }); }
      groups[g].push(tag);
    } else out.push({ tag });
  }
  for (const o of out) {
    if (o.tag) { meta.createSpan({ cls: 'central-tag-chip' + (o.tag.startsWith('concessao/') ? ' is-concessao' : ''), text: tagLabel(o.tag), attr: { title: '#' + o.tag } }); continue; }
    const list = groups[o.group];
    if (list.length <= 2) { for (const t of list) meta.createSpan({ cls: 'central-tag-chip is-concessao', text: tagLabel(t), attr: { title: '#' + t } }); continue; }
    meta.createSpan({ cls: 'central-tag-chip is-concessao', text: tagLabel(o.group) + ' · ' + list.length, attr: { title: list.map((t) => tagLabel(t)).join(', ') } });
  }
}

export function makeRowOpenable(row, meta, open) {
  row.addClass('is-openable');
  row.addEventListener('click', (e) => {
    if (e.target && e.target.closest && e.target.closest('.central-check, .central-proj-chip, .central-open-btn, a, button')) return;
    open(e);
  });
  const b = meta.createEl('button', { cls: 'central-open-btn', attr: { 'aria-label': 'Abrir', title: 'Abrir' } });
  obsidian.setIcon(b, 'arrow-up-right');
  b.addEventListener('click', (e) => { e.stopPropagation(); open(e); });
}

// Cria os chips de ETA/prazo; devolve true se criou algum.
export function renderEtaChip(parent, eta) {
  if (!eta) return false;
  let made = false;
  const mk = (cls, text, title) => { parent.createSpan({ cls: 'central-eta ' + cls, text, attr: { title } }); made = true; };
  const lateTitle = () => (eta.lateKind === 'project' ? 'Prazo do projeto: ' : 'Prazo das tarefas: ') + fmtDMs(eta.lateVsDue);
  const pace = eta.state === 'maint' ? eta.pace : eta.state;
  const etaText = pace === 'thisweek' ? 'esta semana' : '~' + Math.max(1, Math.round(eta.weeks)) + ' sem';
  const why = eta.remaining + ' abertas ÷ ' + fmt1(eta.velocity) + ' concluídas/semana (últimas 4 semanas)';
  if (eta.state === 'done') mk('is-done', eta.concluded ? 'Concluído' : 'Sem tarefas abertas', 'Nenhuma tarefa aberta');
  else if (eta.state === 'maint') {
    let text = 'Manutenção · ' + eta.remaining + (eta.remaining === 1 ? ' aberta' : ' abertas');
    text += pace === 'nopace' ? ' · sem ritmo' : ' · ETA ' + fmtDMs(eta.date);
    mk(eta.imped ? 'is-warn' : '', text, pace === 'nopace' ? 'Nenhuma tarefa concluída nos últimos 28 dias' : why);
  } else if (eta.state === 'nopace') {
    mk(eta.late ? 'is-late' : 'is-muted', 'ETA: sem ritmo', 'Nenhuma tarefa concluída nos últimos 28 dias' + (eta.late ? '. ' + lateTitle() : ''));
  } else if (eta.state === 'eta' || eta.state === 'thisweek') {
    let text = 'ETA ' + fmtDMs(eta.date) + ' · ' + etaText;
    if (eta.imped) text += ' · ' + eta.imped + ' bloq.';
    mk(eta.late ? 'is-late' : eta.imped ? 'is-warn' : '', text, why + (eta.late ? '. ' + lateTitle() : ''));
  }
  if (eta.prazo) mk(eta.late && eta.lateKind === 'project' ? 'is-late' : 'is-muted', 'Prazo ' + fmtDMs(eta.prazo), 'Prazo do projeto');
  return made;
}
