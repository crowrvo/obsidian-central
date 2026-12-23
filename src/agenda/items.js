import * as obsidian from 'obsidian';
import { pad2, safeColor } from 'obsidian-kit';
import { moment } from '../constants.js';

export function kindKey(k) { return k === 'Folga' ? 'folga' : k === 'Impedimento' ? 'impedimento' : k === 'Reunião' ? 'reuniao' : 'compromisso'; }

export function itemKey(it) {
  if (it.source === 'task') return 'tarefa';
  if (it.source === 'ics') return 'externo';
  return kindKey(it.kind);
}

export function fmtHM(ms) {
  const d = new Date(ms);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

export function itemTimeLabel(it) {
  return it.allDay ? 'Dia todo' : fmtHM(it.start) + '–' + fmtHM(it.end);
}

export function fmtRangeLong(it) {
  const s = moment(it.start);
  const e = moment(it.allDay ? it.end - 1 : it.end);
  if (it.allDay) {
    return (s.isSame(e, 'day') ? s.format('DD/MM/YYYY') : s.format('DD/MM/YYYY') + ' – ' + e.format('DD/MM/YYYY')) + ' (dia todo)';
  }
  if (s.isSame(e, 'day')) return s.format('DD/MM/YYYY HH:mm') + '–' + e.format('HH:mm');
  return s.format('DD/MM/YYYY HH:mm') + ' – ' + e.format('DD/MM/YYYY HH:mm');
}

export function dayItemsOf(items, dayMoment) {
  const ds = dayMoment.valueOf();
  const de = dayMoment.clone().add(1, 'day').valueOf();
  return items
    .filter((i) => i.start < de && Math.max(i.end, i.start + 1) > ds)
    .sort((a, b) => (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || a.start - b.start);
}

export function renderItemChip(parent, it, plugin, block) {
  const key = itemKey(it);
  const chip = parent.createDiv({
    cls: 'central-ev central-k-' + key + ' central-src-' + it.source + (it.done ? ' is-done' : '') + (block ? ' is-block' : ''),
  });
  const col = safeColor(it.color);
  if (col) chip.style.setProperty('--evc', col);
  if (key === 'impedimento') {
    const ic = chip.createSpan({ cls: 'central-ev-icon' });
    obsidian.setIcon(ic, 'lock');
  }
  if (!it.allDay) {
    if (block) chip.createDiv({ cls: 'central-ev-time', text: itemTimeLabel(it) });
    else chip.createSpan({ cls: 'central-ev-time', text: fmtHM(it.start) });
  }
  chip.createSpan({ cls: 'central-ev-title', text: it.title });
  chip.setAttr('title', it.title + '\n' + itemTimeLabel(it) + (it.location ? '\n' + it.location : '') + (it.calName ? '\n' + it.calName : ''));
  chip.addEventListener('click', (e) => { e.stopPropagation(); plugin.openAgendaItem(it, e); });
  return chip;
}
