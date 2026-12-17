import { addDaysStr, daysBetween, fmtDMs, isoWeekStart } from 'obsidian-kit';

// Contagens por semana ISO (segunda a domingo), da mais antiga para a atual.
// created/concluida: 'YYYY-MM-DD'. Em aberto = criada até o fim da semana (ou hoje, na semana atual) e ainda não concluída nesse momento.
export function weeklyStats(tasks, today, weeks) {
  const n = weeks || 8;
  const monday = isoWeekStart(today);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const start = addDaysStr(monday, -7 * i);
    const end = addDaysStr(start, 6);
    const cut = end > today ? today : end;
    let created = 0;
    let done = 0;
    let open = 0;
    let leadSum = 0;
    let leadN = 0;
    for (const t of tasks) {
      const c = t.created || '';
      if (c && c >= start && c <= end) created++;
      if (t.done && t.concluida && t.concluida >= start && t.concluida <= end) {
        done++;
        if (c) { leadSum += Math.max(0, daysBetween(c, t.concluida)); leadN++; }
      }
      if (c && c <= cut && (!t.done || (t.concluida && t.concluida > cut))) open++;
    }
    out.push({ start, end, label: fmtDMs(start), created, done, open, lead: leadN ? leadSum / leadN : null });
  }
  return out;
}

// Ritmo (últimas 4 semanas), lead time e conclusão no prazo (concluídas nos últimos 30 dias).
export function perfSummary(tasks, today) {
  const from28 = addDaysStr(today, -27);
  const from30 = addDaysStr(today, -29);
  let n28 = 0;
  let leadSum = 0;
  let leadN = 0;
  let dueN = 0;
  let onTime = 0;
  for (const t of tasks) {
    if (!t.done || !t.concluida || t.concluida > today) continue;
    if (t.concluida >= from28) n28++;
    if (t.concluida < from30) continue;
    if (t.created) { leadSum += Math.max(0, daysBetween(t.created, t.concluida)); leadN++; }
    if (t.due) { dueN++; if (t.concluida <= t.due) onTime++; }
  }
  return { rhythm: n28 / 4, leadAvg: leadN ? leadSum / leadN : null, onTimePct: dueN ? (onTime / dueN) * 100 : null, onTimeN: dueN };
}

// Concluídas nos últimos `days` dias por projeto: top N + "Outros".
export function doneByProject(tasks, today, days, top) {
  const from = addDaysStr(today, -((days || 30) - 1));
  const m = new Map();
  for (const t of tasks) {
    if (!t.done || !t.concluida || t.concluida < from || t.concluida > today) continue;
    const k = t.projectName ? String(t.projectName) : 'Sem projeto';
    m.set(k, (m.get(k) || 0) + 1);
  }
  const rows = Array.from(m, ([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'pt-BR'));
  const k = top || 6;
  if (rows.length <= k) return rows;
  return rows.slice(0, k).concat([{ name: 'Outros', n: rows.slice(k).reduce((s, r) => s + r.n, 0) }]);
}

// Previsão de conclusão de um projeto: abertas ÷ ritmo das últimas 4 semanas.
// project = { status, prazo }. Projeto concluído ainda pode ter tarefas (manutenção): ignora o prazo e vira state 'maint'.
export function projectEta(tasks, today, project) {
  const concluded = !!project && project.status === 'Concluído';
  const prazo = !concluded && project && project.prazo ? String(project.prazo) : '';
  const open = tasks.filter((t) => !t.done);
  const doneAll = tasks.filter((t) => t.done);
  const from = addDaysStr(today, -27);
  const velocity = doneAll.filter((t) => t.concluida && t.concluida >= from && t.concluida <= today).length / 4;
  const imped = open.filter((t) => t.imped).length;
  const res = { state: 'none', date: '', weeks: 0, velocity, remaining: open.length, imped, lateVsDue: null, lateKind: '', late: false, prazo, concluded };
  if (!open.length) { if (concluded || doneAll.length) res.state = 'done'; return res; }
  let weeks = 0;
  let date = '';
  let pace = 'nopace';
  if (velocity > 0) {
    weeks = open.length / velocity;
    date = addDaysStr(today, Math.ceil(weeks * 7));
    pace = weeks < 1 ? 'thisweek' : 'eta';
  }
  Object.assign(res, { weeks, date });
  if (concluded) { res.state = 'maint'; res.pace = pace; return res; }
  res.state = pace;
  let latest = '';
  for (const t of open) if (t.due && t.due > latest) latest = t.due;
  const limit = prazo || latest;
  const kind = prazo ? 'project' : 'tasks';
  if (prazo && prazo < today) Object.assign(res, { late: true, lateVsDue: prazo, lateKind: 'project' }); // prazo vencido com tarefas abertas
  else if (date && limit && limit < date) Object.assign(res, { late: true, lateVsDue: limit, lateKind: kind });
  return res;
}
