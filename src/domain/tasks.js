import { applyPanel, daysBetween, fmtDM, frontmatterEnd, linkTarget, normDate } from 'obsidian-kit';
import { DONE_WORDS, IMPED_RE, PRIORITY_LABEL, PRIORITY_RANK, PROJECT_SECTIONS, TASK_PREFIX_RE, moment } from '../constants.js';

export function isDoneStatus(s) {
  return DONE_WORDS.includes(String(s == null ? '' : s).trim().toLowerCase());
}

export function isImpedStatus(s) {
  return String(s == null ? '' : s).trim().toLowerCase().startsWith('imped');
}

// Pendente | Em andamento | Impedimento | Concluída
export function normTaskStatus(s) {
  if (isDoneStatus(s)) return 'Concluída';
  if (isImpedStatus(s)) return 'Impedimento';
  if (String(s == null ? '' : s).toLowerCase().includes('andamento')) return 'Em andamento';
  return 'Pendente';
}

// Agenda mostra só tarefas acionáveis: Pendente e Em andamento (Impedimento depende de outros).
export function isAgendaTaskStatus(s) {
  return !isDoneStatus(s) && !isImpedStatus(s);
}

// Muda o status; sai de Impedimento => limpa "aguardando".
// Entrada/saída de Impedimento registra o período (impedimento_desde/ate); períodos anteriores vão para impedimento_historico.
export function setTaskStatus(f, st, today) {
  const was = isImpedStatus(f.status);
  const is = isImpedStatus(st);
  if (was !== is) {
    const day = today || moment().format('YYYY-MM-DD');
    const from = normDate(f.impedimento_desde);
    const to = normDate(f.impedimento_ate);
    if (is) {
      if (!from || to) {
        if (from) f.impedimento_historico = [].concat(f.impedimento_historico || [], from + ' a ' + to);
        f.impedimento_desde = day;
        delete f.impedimento_ate;
      }
      f.due = null; // impedimento não conta como atrasado
      f.today = false;
    } else if (from && !to) f.impedimento_ate = day;
  }
  f.status = st;
  if (st !== 'Impedimento' && 'aguardando' in f) f.aguardando = null;
}

// Progresso de um projeto = tarefas vinculadas concluídas / total (dashboard e painel).
export function taskProgress(list) {
  return { done: list.filter((t) => t.done).length, total: list.length };
}

// Atrasadas primeiro, depois prazo, depois prioridade (Urgente > Alta > Normal > Baixa).
export function compareTasks(a, b, today) {
  const ao = !a.done && a.due && a.due < today ? 0 : 1;
  const bo = !b.done && b.due && b.due < today ? 0 : 1;
  if (ao !== bo) return ao - bo;
  const ad = a.due || (a.today ? today : '9999-99-99');
  const bd = b.due || (b.today ? today : '9999-99-99');
  if (ad !== bd) return ad < bd ? -1 : 1;
  return (PRIORITY_RANK[b.priority] || 2) - (PRIORITY_RANK[a.priority] || 2);
}

// Conteúdo de uma nota de tarefa (usado por createTaskNote e pela migração).
export function buildTaskContent(o) {
  const imped = isImpedStatus(o.status);
  const lines = [
    '---',
    'type: task',
    ...(o.id ? ['id: ' + o.id] : []),
    'status: ' + (o.status || 'Pendente'),
    'priority: ' + (PRIORITY_LABEL[normPriority(o.priority)] || 'Normal'),
    'due: ' + (imped ? '' : normDate(o.due) || ''),
    'project: ' + JSON.stringify(o.project || ''),
    'created: ' + o.created,
    'today: false',
    'area: ' + (o.area || ''),
  ];
  if (o.aguardando) lines.push('aguardando: ' + JSON.stringify(o.aguardando));
  if (imped) lines.push('impedimento_desde: ' + o.created);
  if (o.concluida) lines.push('concluida: ' + o.concluida);
  if (o.servidor) lines.push('servidor: ' + JSON.stringify(String(o.servidor)));
  const tgs = (o.tags || []).map((x) => String(x).trim().replace(/^#/, '')).filter(Boolean);
  if (tgs.length) lines.push('tags:', ...tgs.map((x) => '  - ' + (/^[\w/-]+$/.test(x) ? x : JSON.stringify(x))));
  // sem H1: o título é o nome do arquivo (inline title). O texto completo só entra se diferir do nome.
  lines.push('cssclasses: [central-task]', '---', '', '```central-task', '```', '');
  if (o.intro && String(o.intro).trim() !== o.name) lines.push(o.intro, '');
  lines.push('## Próxima ação', '- [ ] ', '');
  if (o.details && o.details.length) lines.push('## Detalhes', ...o.details, '');
  return lines.join('\n');
}

export function normPriority(p) {
  const k = String(p == null ? '' : p).trim().toLowerCase();
  return PRIORITY_RANK[k] ? k : 'normal';
}

export function normProjectStatus(s) {
  const k = String(s == null ? '' : s).trim().toLowerCase();
  if (k.startsWith('conclu')) return 'Concluído';
  if (k.startsWith('paus')) return 'Pausado';
  if (k.includes('andamento')) return 'Em andamento';
  return 'Planejado';
}

// Outlook/Google mantêm reuniões canceladas com "Canceled:"/"Cancelado:" no título.
export function isCancelledTitle(t) {
  return /\b(cancel+ed|cancelad[oa]s?)\b/i.test(String(t == null ? '' : t));
}

export function dueLabel(due, today) {
  const diff = moment(due, 'YYYY-MM-DD').startOf('day').diff(moment(today, 'YYYY-MM-DD').startOf('day'), 'days');
  if (diff === 0) return 'hoje';
  if (diff === 1) return 'amanhã';
  if (diff === -1) return 'ontem';
  if (diff < 0) return 'há ' + Math.abs(diff) + ' dias';
  return fmtDM(due);
}

// Linha clicável que abre a nota; ignora checkbox, chip de projeto, links e botões.
// Tags do frontmatter (lista ou string), sem '#'. Só as de concessão mais específicas: 'concessao/grupo' some quando há 'concessao/grupo/rodovia-x'.
export function taskTags(fm) {
  let t = fm && fm.tags;
  if (t == null) return [];
  if (!Array.isArray(t)) t = String(t).split(/[,\s]+/);
  const all = t.map((x) => String(x == null ? '' : x).trim().replace(/^#/, '')).filter(Boolean);
  return all.filter((x) => !all.some((y) => y !== x && y.startsWith(x + '/')));
}

export function tagLabel(tag) {
  const parts = tag.split('/');
  const leaf = parts[parts.length - 1].replace(/-/g, ' ');
  const nice = leaf.replace(/\b(sp|rj|mg|pr)\b/gi, (m) => m.toUpperCase()).replace(/\b\p{L}/gu, (c) => c.toUpperCase());
  if (parts[0] === 'concessao' && parts.length > 2) return parts[1].replace(/\b\p{L}/gu, (c) => c.toUpperCase()) + ' · ' + nice;
  return nice;
}

// today: "YYYY-MM-DD" vale só no próprio dia (expira sozinho); true é legado.
export function isTodayFlag(v, todayStr) {
  if (v === true) return true;
  if (typeof v === 'string' && v.trim().toLowerCase() === 'true') return true;
  return normDate(v) === todayStr;
}

// id numérico da tarefa: inteiro positivo ou null.
export function taskIdOf(fm) {
  const v = fm ? fm.id : null;
  if (typeof v === 'number') return Number.isInteger(v) && v > 0 ? v : null;
  if (typeof v === 'string' && /^\s*\d+\s*$/.test(v)) { const n = parseInt(v, 10); return n > 0 ? n : null; }
  return null;
}

export function daysText(n) {
  return n === 1 ? '1 dia' : n + ' dias';
}

// Período de impedimento do frontmatter: { desde, ate ('' se aberto), days } ou null.
export function impedPeriod(fm, today) {
  const desde = normDate(fm.impedimento_desde);
  if (!desde) return null;
  const ate = normDate(fm.impedimento_ate);
  return { desde, ate, days: Math.max(0, daysBetween(desde, ate || today)) };
}

// Texto da pill nas listas: "Impedimento · N dias" (sem data registrada, só "Impedimento").
export function impedLabel(fm, today) {
  const p = impedPeriod(fm, today);
  if (!p || p.ate) return 'Impedimento';
  return 'Impedimento · ' + (p.days ? daysText(p.days) : 'hoje');
}

export function taskFromFile(app, f, fm) {
  const link = linkTarget(fm.project);
  const pf = link ? app.metadataCache.getFirstLinkpathDest(link, f.path) : null;
  return {
    id: taskIdOf(fm),
    file: f,
    title: f.basename,
    done: isDoneStatus(fm.status),
    status: String(fm.status == null ? 'Pendente' : fm.status),
    priority: normPriority(fm.priority),
    due: isImpedStatus(fm.status) ? '' : normDate(fm.due), // impedida não atrasa nem vence
    projectFile: pf,
    projectName: pf ? pf.basename : link,
    today: !isImpedStatus(fm.status) && isTodayFlag(fm.today, moment().format('YYYY-MM-DD')),
    imped: isImpedStatus(fm.status),
    impedLabel: impedLabel(fm, moment().format('YYYY-MM-DD')),
    st: normTaskStatus(fm.status),
    aguardando: isImpedStatus(fm.status) && fm.aguardando != null ? String(fm.aguardando).trim() : '',
    tags: taskTags(fm),
    servidor: fm.servidor != null ? String(fm.servidor).trim() : '',
    created: normDate(fm.criada) || normDate(fm.created) || moment(f.stat.ctime).format('YYYY-MM-DD'),
    concluida: normDate(fm.concluida) || (isDoneStatus(fm.status) ? moment(f.stat.mtime).format('YYYY-MM-DD') : ''),
    mtime: f.stat.mtime,
  };
}

// Itens "- [ ]" da nota com a seção (e se estão sob um heading de impedimento).
export function classifyProjectItems(listItems, headings, lines) {
  const hs = (headings || [])
    .map((h) => ({ text: String(h.heading || ''), level: h.level, line: h.position.start.line }))
    .sort((a, b) => a.line - b.line);
  const out = [];
  for (const li of listItems || []) {
    if (li.task === undefined) continue;
    const line = li.position.start.line;
    const raw = lines[line];
    if (raw == null || !TASK_PREFIX_RE.test(raw)) continue;
    const stack = [];
    for (const h of hs) {
      if (h.line > line) break;
      while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
      stack.push(h);
    }
    const text = raw.replace(TASK_PREFIX_RE, '').replace(/\r$/, '');
    if (!text.trim()) continue; // item vazio do modelo
    out.push({
      line,
      raw,
      text,
      done: /\[[^ ]\]/.test(raw),
      section: stack.length ? stack[stack.length - 1].text : '',
      imped: stack.some((h) => IMPED_RE.test(h.text)),
    });
  }
  return out;
}

export function appendActionToContent(content, text, names) {
  names = names || PROJECT_SECTIONS;
  const headRe = new RegExp('^##\\s+(' + names.join('|') + ')\\s*$', 'i');
  const nl = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const fmEnd = frontmatterEnd(lines);
  const item = '- [ ] ' + String(text).trim().replace(/\s*\n\s*/g, ' ');
  let h = -1;
  for (let i = fmEnd; i < lines.length; i++) {
    if (headRe.test(lines[i])) { h = i; break; }
  }
  if (h < 0) {
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    lines.push('', '## ' + names[0], item, '');
    return lines.join(nl);
  }
  let end = lines.length;
  for (let i = h + 1; i < lines.length; i++) {
    if (/^#{1,6}\s/.test(lines[i])) { end = i; break; }
  }
  let ins = end;
  while (ins > h + 1 && lines[ins - 1].trim() === '') ins--;
  if (ins > h + 1 && /^\s*-\s\[ \]\s*$/.test(lines[ins - 1])) lines[ins - 1] = item; // substitui o item vazio do modelo
  else lines.splice(ins, 0, item);
  return lines.join(nl);
}

export function applyProjectPanel(content) { return applyPanel(content, 'central-project', 'central-project'); }
export function applyTaskPanel(content) { return applyPanel(content, 'central-task', 'central-task'); }

export function kindSlug(status) {
  return status === 'Em andamento' ? 'andamento' : status === 'Concluído' ? 'concluido' : status === 'Pausado' ? 'pausado' : 'planejado';
}
