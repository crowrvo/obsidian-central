'use strict';
const obsidian = require('obsidian');

const VIEW_TYPE = 'central-dashboard';
const AGENDA_TYPE = 'central-agenda';
const EVENTS_DIR = 'Agenda/';
const MONTHS_ABBR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const moment = obsidian.moment;
const TASKS_DIR = 'Tarefas/';
const PROJECTS_DIR = 'Projetos/';
const CONCESSOES_DIR = 'Concessoes/';
const RESUMOS_DIR = 'Resumos/';
const RESUMOS_BASE = 'Resumos.base';
// Projeto de onde o usuário veio ao abrir uma página de concessão (vale 60 s, por página).
let lastProjectContext = null;
const PRIORITY_RANK = { urgente: 4, alta: 3, normal: 2, baixa: 1 };
const PRIORITY_LABEL = { urgente: 'Urgente', alta: 'Alta', normal: 'Normal', baixa: 'Baixa' };
const DONE_WORDS = ['concluída', 'concluida', 'concluído', 'concluido', 'feito', 'done'];
const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const DEFAULT_SHORTCUTS = [
  { label: 'Nova tarefa', icon: 'plus', type: 'command', target: 'name:QuickAdd: Nova tarefa' },
  { label: 'Novo projeto', icon: 'folder-plus', type: 'command', target: 'name:QuickAdd: Novo projeto' },
  { label: 'Abrir Tarefas', icon: 'list-checks', type: 'file', target: 'Tarefas.base' },
  { label: 'Abrir Projetos', icon: 'folder-kanban', type: 'file', target: 'Projetos.base' },
  { label: 'Buscar', icon: 'search', type: 'command', target: 'global-search:open' },
  { label: 'Concessões', icon: 'building-2', type: 'command', target: 'central:open-concessao' },
  { label: 'Novo impedimento', icon: 'octagon-alert', type: 'command', target: 'central:new-impedimento' },
  { label: 'Paleta de comandos', icon: 'terminal', type: 'command', target: 'command-palette:open' },
  { label: 'Novo evento', icon: 'calendar-plus', type: 'command', target: 'central:new-event' },
  { label: 'Agenda', icon: 'calendar-days', type: 'command', target: 'central:open-agenda' },
];

const DEFAULT_SETTINGS = {
  openOnStart: true,
  syncMinutes: 30,
  workStart: 7,
  workEnd: 22,
  defaultView: 'month',
  agendaShortcutsAdded: false,
  concessaoShortcutsAdded: false,
  shortcuts: DEFAULT_SHORTCUTS.map((s) => Object.assign({}, s)),
};

// ---------- helpers ----------
function normDate(v) {
  if (v instanceof Date) return moment(v).format('YYYY-MM-DD');
  if (typeof v === 'string') {
    const m = v.trim().match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : '';
  }
  return '';
}

function isDoneStatus(s) {
  return DONE_WORDS.includes(String(s == null ? '' : s).trim().toLowerCase());
}

function isImpedStatus(s) {
  return String(s == null ? '' : s).trim().toLowerCase().startsWith('imped');
}

// Pendente | Em andamento | Impedimento | Concluída
function normTaskStatus(s) {
  if (isDoneStatus(s)) return 'Concluída';
  if (isImpedStatus(s)) return 'Impedimento';
  if (String(s == null ? '' : s).toLowerCase().includes('andamento')) return 'Em andamento';
  return 'Pendente';
}

// Muda o status; sai de Impedimento => limpa "aguardando".
function setTaskStatus(f, st) {
  f.status = st;
  if (st !== 'Impedimento' && 'aguardando' in f) f.aguardando = null;
}

// Progresso de um projeto = tarefas vinculadas concluídas / total (dashboard e painel).
function taskProgress(list) {
  return { done: list.filter((t) => t.done).length, total: list.length };
}

// Atrasadas primeiro, depois prazo, depois prioridade (Urgente > Alta > Normal > Baixa).
function compareTasks(a, b, today) {
  const ao = !a.done && a.due && a.due < today ? 0 : 1;
  const bo = !b.done && b.due && b.due < today ? 0 : 1;
  if (ao !== bo) return ao - bo;
  const ad = a.due || (a.today ? today : '9999-99-99');
  const bd = b.due || (b.today ? today : '9999-99-99');
  if (ad !== bd) return ad < bd ? -1 : 1;
  return (PRIORITY_RANK[b.priority] || 2) - (PRIORITY_RANK[a.priority] || 2);
}

// Conteúdo de uma nota de tarefa (usado por createTaskNote e pela migração).
function buildTaskContent(o) {
  const lines = [
    '---',
    'type: task',
    'status: ' + (o.status || 'Pendente'),
    'priority: ' + (PRIORITY_LABEL[normPriority(o.priority)] || 'Normal'),
    'due: ' + (normDate(o.due) || ''),
    'project: ' + JSON.stringify(o.project || ''),
    'created: ' + o.created,
    'today: false',
    'area: ' + (o.area || ''),
  ];
  if (o.aguardando) lines.push('aguardando: ' + JSON.stringify(o.aguardando));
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

function normPriority(p) {
  const k = String(p == null ? '' : p).trim().toLowerCase();
  return PRIORITY_RANK[k] ? k : 'normal';
}

function normProjectStatus(s) {
  const k = String(s == null ? '' : s).trim().toLowerCase();
  if (k.startsWith('conclu')) return 'Concluído';
  if (k.startsWith('paus')) return 'Pausado';
  if (k.includes('andamento')) return 'Em andamento';
  return 'Planejado';
}

// Outlook/Google mantêm reuniões canceladas com "Canceled:"/"Cancelado:" no título.
function isCancelledTitle(t) {
  return /\b(cancel+ed|cancelad[oa]s?)\b/i.test(String(t == null ? '' : t));
}

function linkTarget(v) {
  if (Array.isArray(v)) v = v.flat(Infinity)[0];
  if (typeof v !== 'string') return '';
  const m = v.match(/\[\[([^\]|#]+)/);
  return m ? m[1].trim() : '';
}

function sanitizeName(s) {
  return String(s)
    .replace(/[\\/:*?"<>|#^\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim();
}

function fmtDM(dateStr) {
  const p = dateStr.split('-');
  return p[2] + '/' + p[1];
}

function dueLabel(due, today) {
  const diff = moment(due, 'YYYY-MM-DD').startOf('day').diff(moment(today, 'YYYY-MM-DD').startOf('day'), 'days');
  if (diff === 0) return 'hoje';
  if (diff === 1) return 'amanhã';
  if (diff === -1) return 'ontem';
  if (diff < 0) return 'há ' + Math.abs(diff) + ' dias';
  return fmtDM(due);
}

function longDate(m) {
  const d = m.toDate();
  const wd = WEEKDAYS[d.getDay()];
  return wd.charAt(0).toUpperCase() + wd.slice(1) + ', ' + d.getDate() + ' de ' + MONTHS[d.getMonth()] + ' de ' + d.getFullYear();
}

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
}

// ---------- agenda: helpers ----------
// Notas abrem em modo leitura (preview); outros tipos (ex.: .base) abrem normalmente.
// Notas do vault sem a pasta de templates (Templates/ e a pasta configurada no plugin Templates/Templater/QuickAdd):
// modelos têm type: project/task/concessao no frontmatter e não podem aparecer em listas, KPIs e seletores.
function templateFolders(app) {
  const out = new Set(['Templates']);
  try {
    const core = app.internalPlugins && app.internalPlugins.getPluginById && app.internalPlugins.getPluginById('templates');
    const f = core && core.instance && core.instance.options && core.instance.options.folder;
    if (f) out.add(String(f).replace(/^\/+|\/+$/g, ''));
  } catch (e) { /* sem plugin de templates */ }
  try {
    const tp = app.plugins && app.plugins.plugins && app.plugins.plugins['templater-obsidian'];
    const f = tp && tp.settings && tp.settings.templates_folder;
    if (f) out.add(String(f).replace(/^\/+|\/+$/g, ''));
  } catch (e) { /* sem Templater */ }
  out.delete('');
  return [...out];
}
function isTemplatePath(app, path) {
  return templateFolders(app).some((d) => path === d || path.startsWith(d + '/'));
}
function vaultNotes(app) {
  const dirs = templateFolders(app);
  return app.vault.getMarkdownFiles().filter((f) => !dirs.some((d) => f.path.startsWith(d + '/')));
}

function readingState(file) {
  return file && file.extension === 'md' ? { active: true, state: { mode: 'preview' } } : { active: true };
}

// Abre o arquivo e traz a aba para a frente (sem isso a aba reaproveitada fica em segundo plano).
async function openAndReveal(ws, leaf, file) {
  await leaf.openFile(file, readingState(file));
  ws.setActiveLeaf(leaf, { focus: true });
  if (ws.revealLeaf) await ws.revealLeaf(leaf);
}

function pad2(n) { return String(n).padStart(2, '0'); }

function normTime(v) {
  // YAML 1.1 pode converter 09:00 sem aspas em minutos (número).
  if (typeof v === 'number' && isFinite(v)) return pad2(Math.floor(v / 60) % 24) + ':' + pad2(v % 60);
  if (typeof v === 'string') {
    const m = v.trim().match(/^(\d{1,2}):(\d{2})/);
    if (m && +m[1] < 24 && +m[2] < 60) return pad2(+m[1]) + ':' + m[2];
  }
  return '';
}

function normKind(k) {
  const s = String(k == null ? '' : k).trim().toLowerCase();
  if (s.startsWith('imped')) return 'Impedimento';
  if (s.startsWith('reuni')) return 'Reunião';
  return 'Compromisso';
}

function safeColor(c) { return /^#[0-9a-f]{3,8}$/i.test(String(c || '')) ? c : ''; }

function localMs(dateStr, timeStr) {
  const d = dateStr.split('-').map(Number);
  const t = (timeStr || '00:00').split(':').map(Number);
  return new Date(d[0], d[1] - 1, d[2], t[0], t[1]).getTime();
}

function addHour(t) {
  const p = t.split(':').map(Number);
  return p[0] + 1 > 23 ? '23:59' : pad2(p[0] + 1) + ':' + pad2(p[1]);
}

function newCalId() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

// ---------- ICS parser (sem dependências; conteúdo é não confiável) ----------
const WIN_TZ = {
  'E. South America Standard Time': 'America/Sao_Paulo',
  'Central Brazilian Standard Time': 'America/Cuiaba',
  'SA Eastern Standard Time': 'America/Cayenne',
  'Argentina Standard Time': 'America/Argentina/Buenos_Aires',
  'UTC': 'UTC',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Mountain Standard Time': 'America/Denver',
  'Central Standard Time': 'America/Chicago',
  'Eastern Standard Time': 'America/New_York',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'India Standard Time': 'Asia/Kolkata',
  'China Standard Time': 'Asia/Shanghai',
};
const tzFmtCache = new Map();

// Retorna o nome IANA utilizável ou null (desconhecido = horário local).
function resolveTz(name) {
  if (!name) return null;
  name = String(name).replace(/^"|"$/g, '');
  const tz = WIN_TZ[name] || name;
  if (tzFmtCache.has(tz)) return tzFmtCache.get(tz) ? tz : null;
  try {
    tzFmtCache.set(tz, new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }));
    return tz;
  } catch (e) {
    tzFmtCache.set(tz, null);
    return null;
  }
}

function tzOffsetMs(ts, tz) {
  const parts = {};
  for (const p of tzFmtCache.get(tz).formatToParts(new Date(ts))) parts[p.type] = p.value;
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return asUtc - Math.floor(ts / 1000) * 1000;
}

// Hora "de parede" no fuso tz -> instante (ms).
function zonedToMs(y, mo, d, h, mi, s, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let r = guess - tzOffsetMs(guess, tz);
  r = guess - tzOffsetMs(r, tz);
  return r;
}

// tz: 'Z' = UTC, null = local, senão IANA.
function wallToMs(w, tz) {
  if (tz === 'Z') return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  if (tz) return zonedToMs(w.y, w.mo, w.d, w.h, w.mi, w.s, tz);
  return new Date(w.y, w.mo - 1, w.d, w.h, w.mi, w.s).getTime();
}

function parseIcsDate(value, params) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(value).trim());
  if (!m) return null;
  const allDay = m[4] === undefined || String(params.VALUE || '').toUpperCase() === 'DATE';
  const w = { y: +m[1], mo: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0) };
  let tz = null;
  if (m[7]) tz = 'Z';
  else if (params.TZID) tz = resolveTz(params.TZID);
  return { allDay, w, tz, ms: allDay ? new Date(w.y, w.mo - 1, w.d).getTime() : wallToMs(w, tz) };
}

function splitUnquoted(str, sep) {
  const out = [];
  let cur = '';
  let q = false;
  for (const c of str) {
    if (c === '"') q = !q;
    if (c === sep && !q) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

function parseIcsLine(line) {
  let q = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') q = !q;
    else if (c === ':' && !q) { colon = i; break; }
  }
  if (colon < 0) return null;
  const segs = splitUnquoted(line.slice(0, colon), ';');
  const name = segs.shift().toUpperCase();
  const params = {};
  for (const s of segs) {
    const eq = s.indexOf('=');
    if (eq > 0) params[s.slice(0, eq).toUpperCase()] = s.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name, params, value: line.slice(colon + 1) };
}

function icsUnescape(v) {
  return String(v || '').replace(/\\([nN,;\\])/g, (m, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

function parseVEvents(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events = [];
  let cur = null;
  let alarm = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line) continue;
    const up = line.toUpperCase();
    if (up === 'BEGIN:VEVENT') { cur = []; alarm = false; continue; }
    if (up === 'END:VEVENT') { if (cur) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    if (up === 'BEGIN:VALARM') { alarm = true; continue; }
    if (up === 'END:VALARM') { alarm = false; continue; }
    if (alarm) continue;
    const p = parseIcsLine(line);
    if (p) cur.push(p);
  }
  return events;
}

const DOW = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function parseRRule(value) {
  const r = { freq: '', interval: 1, count: 0, until: null, byday: [], bymonthday: [], bymonth: [], bysetpos: [], unsupported: false };
  for (const part of String(value).split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).toUpperCase();
    const v = part.slice(eq + 1);
    if (k === 'FREQ') r.freq = v.toUpperCase();
    else if (k === 'INTERVAL') r.interval = Math.max(1, parseInt(v, 10) || 1);
    else if (k === 'COUNT') r.count = parseInt(v, 10) || 0;
    else if (k === 'UNTIL') {
      const d = parseIcsDate(v, {});
      if (d) r.until = d.allDay ? d.ms + 86400000 - 1 : d.ms;
    } else if (k === 'BYDAY') {
      for (const t of v.split(',')) {
        const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(t.trim().toUpperCase());
        if (m) r.byday.push({ n: m[1] ? parseInt(m[1], 10) : 0, dow: DOW[m[2]] });
      }
    } else if (k === 'BYMONTHDAY') r.bymonthday = v.split(',').map(Number).filter((n) => n && isFinite(n));
    else if (k === 'BYMONTH') r.bymonth = v.split(',').map(Number).filter((n) => n >= 1 && n <= 12);
    else if (k === 'BYSETPOS') r.bysetpos = v.split(',').map(Number).filter((n) => n && isFinite(n));
    else if (k === 'BYWEEKNO' || k === 'BYYEARDAY') r.unsupported = true;
  }
  if (r.unsupported || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.freq)) return null;
  if (r.bysetpos.length && !['MONTHLY', 'YEARLY'].includes(r.freq)) return null;
  return r;
}

function parseDuration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v).trim().toUpperCase());
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const days = (+m[2] || 0) * 7 + (+m[3] || 0);
  const ms = ((+m[4] || 0) * 3600 + (+m[5] || 0) * 60 + (+m[6] || 0)) * 1000;
  return { days: sign * days, ms: sign * ms };
}

function buildIcsEvent(props) {
  const get = (n) => props.find((p) => p.name === n);
  const st = get('DTSTART');
  if (!st) return null;
  const start = parseIcsDate(st.value, st.params);
  if (!start) return null;
  let spanDays = 1;
  let durMs = 0;
  const de = get('DTEND');
  const du = get('DURATION');
  const end = de ? parseIcsDate(de.value, de.params) : null;
  if (end) {
    if (start.allDay) spanDays = Math.max(1, Math.round((end.ms - start.ms) / 86400000));
    else durMs = Math.max(0, end.ms - start.ms);
  } else if (du) {
    const d = parseDuration(du.value);
    if (d) { spanDays = Math.max(1, d.days); durMs = Math.max(0, d.days * 86400000 + d.ms); }
  }
  const rr = get('RRULE');
  const rid = get('RECURRENCE-ID');
  const ridDate = rid ? parseIcsDate(rid.value, rid.params) : null;
  const exdates = [];
  const exdays = [];
  for (const p of props) {
    if (p.name !== 'EXDATE') continue;
    for (const v of p.value.split(',')) {
      const d = parseIcsDate(v, p.params);
      if (d) { exdates.push(d.ms); if (d.allDay) exdays.push(dayNum(d.w.y, d.w.mo, d.w.d)); }
    }
  }
  const text = (n) => { const p = get(n); return p ? icsUnescape(p.value).trim() : ''; };
  return {
    uid: text('UID') || ('x' + Math.random()),
    title: text('SUMMARY') || '(sem título)',
    location: text('LOCATION'),
    status: text('STATUS').toUpperCase(),
    free: text('TRANSP').toUpperCase() === 'TRANSPARENT',
    start, spanDays, durMs,
    rrule: rr && !get('RDATE') ? parseRRule(rr.value) : null,
    exdates,
    exdays,
    recurrenceId: ridDate ? ridDate.ms : null,
  };
}

function dayNum(y, mo, d) { return Math.floor(Date.UTC(y, mo - 1, d) / 86400000); }
function dayYMD(n) {
  const dt = new Date(n * 86400000);
  return { y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: dt.getUTCDate(), dow: dt.getUTCDay() };
}
function daysInMonth(y, mo) { return new Date(Date.UTC(y, mo, 0)).getUTCDate(); }

function monthDays(y, mo, rule, defDay) {
  const dim = daysInMonth(y, mo);
  let out = [];
  if (rule.bymonthday.length) {
    for (const n of rule.bymonthday) {
      const d = n > 0 ? n : dim + 1 + n;
      if (d >= 1 && d <= dim) out.push(d);
    }
  } else if (rule.byday.length) {
    for (const b of rule.byday) {
      const all = [];
      for (let d = 1; d <= dim; d++) if (new Date(Date.UTC(y, mo - 1, d)).getUTCDay() === b.dow) all.push(d);
      if (b.n) { const x = b.n > 0 ? all[b.n - 1] : all[all.length + b.n]; if (x) out.push(x); } else out.push(...all);
    }
  } else if (defDay <= dim) out.push(defDay);
  out = Array.from(new Set(out)).sort((a, b) => a - b);
  if (rule.bysetpos.length) {
    const pick = [];
    for (const p of rule.bysetpos) { const x = p > 0 ? out[p - 1] : out[out.length + p]; if (x) pick.push(x); }
    out = Array.from(new Set(pick)).sort((a, b) => a - b);
  }
  return out.map((d) => dayNum(y, mo, d));
}

function periodDays(rule, s, k) {
  const base = dayNum(s.w.y, s.w.mo, s.w.d);
  const iv = rule.interval;
  if (rule.freq === 'DAILY') {
    const dn = base + k * iv;
    const c = dayYMD(dn);
    if (rule.byday.length && !rule.byday.some((b) => b.dow === c.dow)) return [];
    if (rule.bymonthday.length && !rule.bymonthday.some((n) => (n > 0 ? n : daysInMonth(c.y, c.mo) + 1 + n) === c.d)) return [];
    if (rule.bymonth.length && !rule.bymonth.includes(c.mo)) return [];
    return [dn];
  }
  if (rule.freq === 'WEEKLY') {
    const sd = dayYMD(base).dow;
    const wk = base - ((sd + 6) % 7) + k * 7 * iv;
    const dows = rule.byday.length ? rule.byday.map((b) => b.dow) : [sd];
    return Array.from(new Set(dows.map((dw) => wk + ((dw + 6) % 7)))).sort((a, b) => a - b);
  }
  if (rule.freq === 'MONTHLY') {
    const t = s.w.y * 12 + (s.w.mo - 1) + k * iv;
    const y = Math.floor(t / 12);
    const mo = (t % 12) + 1;
    if (rule.bymonth.length && !rule.bymonth.includes(mo)) return [];
    return monthDays(y, mo, rule, s.w.d);
  }
  const y = s.w.y + k * iv;
  const months = rule.bymonth.length ? rule.bymonth : [s.w.mo];
  let out = [];
  for (const mo of months) out = out.concat(monthDays(y, mo, rule, s.w.d));
  return out.sort((a, b) => a - b);
}

function instanceBounds(ev, dn) {
  const s = ev.start;
  const c = dayYMD(dn);
  if (s.allDay) {
    return [new Date(c.y, c.mo - 1, c.d).getTime(), new Date(c.y, c.mo - 1, c.d + ev.spanDays).getTime()];
  }
  const st = wallToMs({ y: c.y, mo: c.mo, d: c.d, h: s.w.h, mi: s.w.mi, s: s.w.s }, s.tz);
  return [st, st + ev.durMs];
}

function overlaps(st, en, winStart, winEnd) { return st < winEnd && Math.max(en, st + 1) > winStart; }

function expandEvent(ev, winStart, winEnd, skip) {
  const out = [];
  const base = dayNum(ev.start.w.y, ev.start.w.mo, ev.start.w.d);
  const rule = ev.rrule;
  const ex = new Set(ev.exdates);
  const exDays = new Set(ev.exdays);
  // avança DAILY/WEEKLY sem COUNT direto para perto da janela
  let k0 = 0;
  if (!rule.count && (rule.freq === 'DAILY' || rule.freq === 'WEEKLY')) {
    const margin = ev.spanDays + Math.ceil(ev.durMs / 86400000) + 3;
    const unit = rule.freq === 'DAILY' ? rule.interval : 7 * rule.interval;
    k0 = Math.max(0, Math.floor((Math.floor(winStart / 86400000) - margin - base) / unit));
  }
  let n = 0;
  for (let k = k0; k < k0 + 20000 && out.length < 2000; k++) {
    let stop = false;
    for (const dn of periodDays(rule, ev.start, k)) {
      if (dn < base) continue;
      n++;
      if (rule.count && n > rule.count) { stop = true; break; }
      const b = instanceBounds(ev, dn);
      if (rule.until != null && b[0] > rule.until) { stop = true; break; }
      if (b[0] >= winEnd) { stop = true; break; }
      if (ex.has(b[0]) || exDays.has(dn) || (skip && skip.has(b[0]))) continue;
      if (overlaps(b[0], b[1], winStart, winEnd)) out.push(b);
      if (out.length >= 2000) { stop = true; break; }
    }
    if (stop) break;
  }
  return out;
}

// Retorna [{uid,title,start,end,allDay,location,free}] (ms) dentro da janela.
function parseICS(text, winStart, winEnd) {
  const evs = parseVEvents(text).map(buildIcsEvent).filter(Boolean);
  const overrides = new Map();
  for (const e of evs) {
    if (e.recurrenceId == null) continue;
    if (!overrides.has(e.uid)) overrides.set(e.uid, new Set());
    overrides.get(e.uid).add(e.recurrenceId);
  }
  const res = [];
  const push = (e, st, en) => res.push({
    uid: e.uid, title: e.title, start: st, end: en, allDay: e.start.allDay, location: e.location, free: e.free,
  });
  for (const e of evs) {
    if (e.status === 'CANCELLED' || isCancelledTitle(e.title)) continue;
    if (e.recurrenceId == null && e.rrule) {
      for (const b of expandEvent(e, winStart, winEnd, overrides.get(e.uid))) push(e, b[0], b[1]);
    } else {
      const b = instanceBounds(e, dayNum(e.start.w.y, e.start.w.mo, e.start.w.d));
      if (overlaps(b[0], b[1], winStart, winEnd)) push(e, b[0], b[1]);
    }
  }
  return res;
}

// ---------- view ----------
class CentralView extends obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    // No celular a view entra no histórico da aba: abrir uma nota navega nesta aba e o "voltar" retorna aqui.
    this.navigation = obsidian.Platform.isMobile;
    this.plugin = plugin;
    this.tab = 'hoje';
    this.filterKey = null;
    this.showDoneProjects = false;
    this.captureValue = '';
    this.refresh = obsidian.debounce(() => {
      // adia o render enquanto o usuário digita na captura rápida
      if (this.captureEl && this.captureEl.isConnected && document.activeElement === this.captureEl) { this.refresh(); return; }
      this.render();
    }, 300, true);
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return 'Trabalho'; }
  getIcon() { return 'layout-dashboard'; }

  async onOpen() {
    const app = this.app;
    this.registerEvent(app.metadataCache.on('changed', () => this.refresh()));
    this.registerEvent(app.metadataCache.on('resolved', () => this.refresh()));
    this.registerEvent(app.vault.on('create', () => this.refresh()));
    this.registerEvent(app.vault.on('delete', () => this.refresh()));
    this.registerEvent(app.vault.on('rename', () => this.refresh()));
    this.registerInterval(window.setInterval(() => this.refresh(), 60000));
    this.render();
  }

  async onClose() {
    if (this.refresh.cancel) this.refresh.cancel();
    if (this.unsubSync) { this.unsubSync(); this.unsubSync = null; }
    this.contentEl.empty();
  }

  openNote(file, e) { this.plugin.openNote(file, e); }

  // ----- data -----
  collect() {
    const app = this.app;
    const tasks = [];
    const projects = [];
    const all = [];
    for (const f of vaultNotes(app)) {
      all.push(f);
      const cache = app.metadataCache.getFileCache(f);
      const fm = cache && cache.frontmatter;
      if (!fm) continue;
      const type = String(fm.type == null ? '' : fm.type).trim().toLowerCase();
      if (type === 'task' && f.path.startsWith(TASKS_DIR)) {
        tasks.push(taskFromFile(app, f, fm));
      } else if (type === 'project' && f.path.startsWith(PROJECTS_DIR)) {
        projects.push({ file: f, name: f.basename, status: normProjectStatus(fm.status), prazo: normDate(fm.prazo) || normDate(fm.due), done: 0, total: 0, cache });
      }
    }
    // progresso dos projetos
    const groups = new Map();
    for (const t of tasks) {
      if (!t.projectFile) continue;
      if (!groups.has(t.projectFile.path)) groups.set(t.projectFile.path, []);
      groups.get(t.projectFile.path).push(t);
    }
    for (const p of projects) { const g = groups.get(p.file.path) || []; Object.assign(p, taskProgress(g)); p.tasks = g; }
    return { tasks, projects, all };
  }

  matchTask(key, t, today, in7) {
    switch (key) {
      case 'hoje': return !t.done && ((t.due && t.due <= today) || t.today);
      case 'semana': return !t.done && t.due && t.due <= in7;
      case 'abertas': return !t.done;
      case 'pendentes': return !t.done && !t.imped;
      case 'impedidas': return !t.done && t.imped;
      case 'concluidas': return t.done;
      case 'concluidasSemana': return t.done && t.file.stat.mtime >= Date.now() - 7 * 86400000;
      case 'atrasadas': return !t.done && t.due && t.due < today;
      case 'vencehoje': return !t.done && t.due === today;
      case 'prox7': return !t.done && t.due > today && t.due <= in7;
      default: return true;
    }
  }

  // ----- render -----
  render() {
    const root = this.contentEl;
    const scrollTop = root.scrollTop;
    const hadFocus = this.captureEl && document.activeElement === this.captureEl;
    root.empty();
    root.addClass('central-view');

    const data = this.collect();
    const today = moment().format('YYYY-MM-DD');
    const in7 = moment().add(7, 'days').format('YYYY-MM-DD');
    const weekAgo = Date.now() - 7 * 86400000;

    this.renderHeader(root);
    this.agenda = this.plugin.getAgendaItems(moment().startOf('day').toDate(), moment().startOf('day').add(7, 'days').toDate(), { ignoreHidden: true });
    this.renderKpis(root, data, today, in7, weekAgo);
    this.renderShortcuts(root);

    const main = root.createDiv({ cls: 'central-grid' });
    this.renderTasks(main.createDiv({ cls: 'central-card central-span-8' }), data, today, in7);
    const side = main.createDiv({ cls: 'central-span-4 central-col' });
    this.renderToday(side.createDiv({ cls: 'central-card' }));
    this.renderResumos(side.createDiv({ cls: 'central-card' }), data);
    this.renderProjects(side.createDiv({ cls: 'central-card' }), data);

    const bottom = root.createDiv({ cls: 'central-grid' });
    this.renderHeatmap(bottom.createDiv({ cls: 'central-card central-span-8' }), data);
    this.renderRecent(bottom.createDiv({ cls: 'central-card central-span-4' }), data);
    this.renderPerformance(root.createDiv({ cls: 'central-card central-perf' }), data);

    root.scrollTop = scrollTop;
    if (hadFocus && this.captureEl) this.captureEl.focus();
  }

  renderHeader(root) {
    const head = root.createDiv({ cls: 'central-header' });
    const left = head.createDiv({ cls: 'central-header-text' });
    left.createEl('h1', { text: greeting() + '!', cls: 'central-greeting' });
    left.createDiv({ text: longDate(moment()), cls: 'central-date' });
    if (this.unsubSync) this.unsubSync();
    this.unsubSync = this.plugin.bindSyncBadge(left.createEl('button', { cls: 'central-sync-badge' }));

    const wrap = head.createDiv({ cls: 'central-capture' });
    const ico = wrap.createSpan({ cls: 'central-capture-icon' });
    obsidian.setIcon(ico, 'plus');
    const input = wrap.createEl('input', {
      type: 'text',
      cls: 'central-capture-input',
      attr: { placeholder: 'Captura rápida: digite uma tarefa e pressione Enter' },
    });
    input.value = this.captureValue;
    this.captureEl = input;
    input.addEventListener('input', () => { this.captureValue = input.value; });
    input.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      const title = input.value;
      if (!sanitizeName(title)) return;
      const ok = await this.plugin.quickCapture(title);
      if (ok && this.captureValue === title) {
        this.captureValue = '';
        if (this.captureEl) this.captureEl.value = '';
      }
    });
  }

  renderKpis(root, data, today, in7, weekAgo) {
    const t = data.tasks;
    const count = (fn) => t.filter(fn).length;
    const kpis = [
      { key: 'pendentes', label: 'Pendentes', icon: 'list-todo', color: 'blue', n: count((x) => !x.done && !x.imped) },
      { key: 'impedidas', label: 'Impedimentos', icon: 'ban', color: 'red', n: count((x) => !x.done && x.imped) },
      { key: 'atrasadas', label: 'Atrasadas', icon: 'flame', color: 'red', n: count((x) => this.matchTask('atrasadas', x, today, in7)) },
      { key: 'vencehoje', label: 'Vence hoje', icon: 'sun', color: 'orange', n: count((x) => this.matchTask('vencehoje', x, today, in7)) },
      { key: 'prox7', label: 'Próximos 7 dias', icon: 'calendar-days', color: 'purple', n: count((x) => this.matchTask('prox7', x, today, in7)) },
      // Aproximação: usa o mtime do arquivo como data de conclusão (não há campo "concluída em").
      { key: 'concluidasSemana', label: 'Concluídas na semana', icon: 'check', color: 'green', n: count((x) => x.done && x.file.stat.mtime >= weekAgo) },
      { key: 'projetos', label: 'Projetos ativos', icon: 'rocket', color: 'yellow', n: data.projects.filter((p) => p.status === 'Em andamento').length },
      { key: 'bloqueios', label: 'Bloqueios na agenda', icon: 'lock', color: 'orange', n: this.agenda.filter((i) => i.source === 'vault' && i.kind === 'Impedimento').length },
    ];
    const row = root.createDiv({ cls: 'central-kpis' });
    for (const k of kpis) {
      const card = row.createDiv({ cls: 'central-kpi central-c-' + k.color });
      if (k.key === 'bloqueios') {
        card.addClass('is-clickable');
        card.addEventListener('click', () => this.plugin.activateAgenda('week'));
      } else if (k.key !== 'projetos') {
        card.addClass('is-clickable');
        if (this.filterKey === k.key) card.addClass('is-active');
        card.addEventListener('click', () => {
          this.filterKey = this.filterKey === k.key ? null : k.key;
          this.filterLabel = k.label;
          this.render();
        });
      }
      const ic = card.createDiv({ cls: 'central-kpi-icon' });
      obsidian.setIcon(ic, k.icon);
      card.createDiv({ cls: 'central-kpi-value', text: String(k.n) });
      card.createDiv({ cls: 'central-kpi-label', text: k.label });
    }
  }

  renderToday(card) {
    const plugin = this.plugin;
    const head = card.createDiv({ cls: 'central-card-head' });
    head.createEl('h2', { text: 'Agenda de hoje' });
    head.createDiv({ cls: 'central-ag-spacer' });
    const add = head.createEl('button', { cls: 'central-small-btn', text: '+ Evento' });
    add.addEventListener('click', () => plugin.openEventModal({}));
    const see = head.createEl('button', { cls: 'central-small-btn', text: 'Ver agenda' });
    see.addEventListener('click', () => plugin.activateAgenda());

    const ds = moment().startOf('day');
    const list = dayItemsOf(this.agenda, ds).filter((i) => !i.done);
    const body = card.createDiv({ cls: 'central-today' });
    if (!list.length) {
      const empty = body.createDiv({ cls: 'central-empty' });
      const ic = empty.createDiv({ cls: 'central-empty-icon' });
      obsidian.setIcon(ic, 'calendar-check');
      empty.createDiv({ cls: 'central-empty-text', text: 'Nada na agenda hoje.' });
      const btn = empty.createEl('button', { cls: 'central-cta mod-cta', text: '+ Evento' });
      btn.addEventListener('click', () => plugin.openEventModal({}));
      return;
    }
    const now = Date.now();
    const next = list.find((i) => !i.allDay && i.start > now);
    for (const it of list) {
      const key = itemKey(it);
      const cur = !it.allDay && it.start <= now && now < it.end;
      const row = body.createDiv({ cls: 'central-today-row central-k-' + key + ' central-src-' + it.source + (cur ? ' is-now' : '') + (it === next ? ' is-next' : '') });
      const col = safeColor(it.color);
      if (col) row.style.setProperty('--evc', col);
      row.createSpan({ cls: 'central-today-time', text: it.allDay ? 'Dia todo' : fmtHM(it.start) });
      const ic = row.createSpan({ cls: 'central-today-icon' });
      obsidian.setIcon(ic, KIND_ICON[key]);
      row.createSpan({ cls: 'central-today-title', text: it.title });
      if (cur) row.createSpan({ cls: 'central-badge is-active', text: 'agora' });
      else if (it === next) row.createSpan({ cls: 'central-badge is-planned', text: 'a seguir' });
      row.addEventListener('click', (e) => plugin.openAgendaItem(it, e));
    }
  }

  renderShortcuts(root) {
    const grid = root.createDiv({ cls: 'central-shortcuts' });
    for (const s of this.plugin.settings.shortcuts) {
      const b = grid.createEl('button', { cls: 'central-shortcut' });
      const ic = b.createSpan({ cls: 'central-shortcut-icon' });
      obsidian.setIcon(ic, s.icon || 'star');
      b.createSpan({ cls: 'central-shortcut-label', text: s.label || '' });
      b.addEventListener('click', () => this.plugin.runShortcut(s));
    }
  }

  renderTasks(card, data, today, in7) {
    const head = card.createDiv({ cls: 'central-card-head' });
    head.createEl('h2', { text: 'Tarefas' });
    if (this.filterKey) {
      const chip = head.createSpan({ cls: 'central-filter-chip' });
      chip.createSpan({ text: 'Filtro: ' + (this.filterLabel || this.filterKey) });
      const x = chip.createSpan({ cls: 'central-filter-x' });
      obsidian.setIcon(x, 'x');
      chip.addEventListener('click', () => { this.filterKey = null; this.render(); });
    }
    const tabs = card.createDiv({ cls: 'central-tabs' });
    const defs = [['hoje', 'Hoje/Atrasadas'], ['semana', 'Semana'], ['abertas', 'Todas abertas'], ['impedidas', 'Impedimentos'], ['concluidas', 'Concluídas']];
    for (const [key, label] of defs) {
      const tb = tabs.createEl('button', { cls: 'central-tab', text: label });
      if (!this.filterKey && this.tab === key) tb.addClass('is-active');
      tb.addEventListener('click', () => { this.tab = key; this.filterKey = null; this.render(); });
    }

    const key = this.filterKey || this.tab;
    const list = data.tasks
      .filter((t) => this.matchTask(key, t, today, in7))
      .sort((a, b) => compareTasks(a, b, today));

    const body = card.createDiv({ cls: 'central-tasklist' });
    if (!list.length) {
      const empty = body.createDiv({ cls: 'central-empty' });
      const ic = empty.createDiv({ cls: 'central-empty-icon' });
      obsidian.setIcon(ic, data.tasks.length ? 'party-popper' : 'list-checks');
      empty.createDiv({
        cls: 'central-empty-text',
        text: data.tasks.length ? 'Nada por aqui. Tudo em dia!' : 'Você ainda não tem tarefas.',
      });
      const btn = empty.createEl('button', { cls: 'central-cta mod-cta', text: 'Nova tarefa' });
      btn.addEventListener('click', () => this.plugin.runQuickAdd('Nova tarefa'));
      return;
    }
    for (const t of list) {
      const row = body.createDiv({ cls: 'central-task' });
      if (t.done) row.addClass('is-done');
      if (t.imped) row.addClass('is-imped');
      const cb = row.createDiv({ cls: 'central-check', attr: { role: 'checkbox', 'aria-checked': String(t.done), title: t.done ? 'Reabrir' : 'Concluir' } });
      if (t.done) obsidian.setIcon(cb, 'check');
      cb.addEventListener('click', async (e) => {
        e.stopPropagation();
        await this.app.fileManager.processFrontMatter(t.file, (fm) => {
          setTaskStatus(fm, t.done ? 'Pendente' : 'Concluída');
        });
      });
      const title = row.createEl('a', { cls: 'central-task-title', text: t.title });
      title.addEventListener('click', (e) => {
        e.preventDefault();
        this.openNote(t.file, e);
      });
      const meta = row.createDiv({ cls: 'central-task-meta' });
      if (t.today) {
        const st = meta.createSpan({ cls: 'central-star', attr: { title: 'Hoje' } });
        obsidian.setIcon(st, 'star');
      }
      if (t.projectName) {
        const pc = meta.createSpan({ cls: 'central-proj-chip', text: t.projectName });
        if (t.projectFile) {
          pc.addClass('is-link');
          pc.addEventListener('click', (e) => {
            this.openNote(t.projectFile, e);
          });
        }
      }
      renderTagChips(meta, t.tags);
      if (t.imped) meta.createSpan({ cls: 'central-pill central-p-urgente', text: 'Impedimento', attr: { title: t.aguardando ? 'Aguardando: ' + t.aguardando : 'Impedimento' } });
      meta.createSpan({ cls: 'central-pill central-p-' + t.priority, text: PRIORITY_LABEL[t.priority] });
      if (t.due) {
        const d = meta.createSpan({ cls: 'central-due', text: dueLabel(t.due, today) });
        d.setAttr('title', t.due);
        if (!t.done && t.due < today) d.addClass('is-overdue');
        else if (!t.done && t.due === today) d.addClass('is-today');
      }
      makeRowOpenable(row, meta, (e) => this.openNote(t.file, e));
    }
  }

  renderProjects(card, data) {
    const head = card.createDiv({ cls: 'central-card-head' });
    head.createEl('h2', { text: 'Projetos' });
    const body = card.createDiv({ cls: 'central-projects' });
    if (!data.projects.length) {
      const empty = body.createDiv({ cls: 'central-empty' });
      const ic = empty.createDiv({ cls: 'central-empty-icon' });
      obsidian.setIcon(ic, 'folder-kanban');
      empty.createDiv({ cls: 'central-empty-text', text: 'Nenhum projeto ainda.' });
      const btn = empty.createEl('button', { cls: 'central-cta mod-cta', text: 'Novo projeto' });
      btn.addEventListener('click', () => this.plugin.runQuickAdd('Novo projeto'));
      return;
    }
    const order = { 'Em andamento': 0, 'Planejado': 1, 'Pausado': 2, 'Concluído': 3 };
    const sorted = data.projects.slice().sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));
    const active = sorted.filter((p) => p.status !== 'Concluído');
    const finished = sorted.filter((p) => p.status === 'Concluído');
    for (const p of active) this.projectCard(body, p);
    if (finished.length) {
      const tg = body.createDiv({ cls: 'central-toggle' });
      const ic = tg.createSpan({ cls: 'central-toggle-icon' });
      obsidian.setIcon(ic, this.showDoneProjects ? 'chevron-down' : 'chevron-right');
      tg.createSpan({ text: 'Concluídos (' + finished.length + ')' });
      tg.addEventListener('click', () => { this.showDoneProjects = !this.showDoneProjects; this.render(); });
      if (this.showDoneProjects) for (const p of finished) this.projectCard(body, p);
    }
  }

  projectCard(parent, p) {
    const c = parent.createDiv({ cls: 'central-project' });
    const top = c.createDiv({ cls: 'central-project-top' });
    top.createDiv({ cls: 'central-project-name', text: p.name });
    const cls = p.status === 'Em andamento' ? 'is-active' : p.status === 'Concluído' ? 'is-done' : p.status === 'Pausado' ? 'is-paused' : 'is-planned';
    top.createSpan({ cls: 'central-badge ' + cls, text: p.status });
    const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
    const bar = c.createDiv({ cls: 'central-bar' });
    const fill = bar.createDiv({ cls: 'central-bar-fill' });
    fill.style.width = pct + '%';
    c.createDiv({
      cls: 'central-project-count',
      text: p.total ? p.done + ' de ' + p.total + ' concluídas (' + pct + '%)' : 'Sem tarefas vinculadas',
    });
    const etaBox = c.createDiv({ cls: 'central-project-eta' });
    if (!renderEtaChip(etaBox, projectEta(p.tasks || [], moment().format('YYYY-MM-DD'), { status: p.status, prazo: p.prazo }))) etaBox.remove();
    c.addEventListener('click', (e) => {
      this.openNote(p.file, e);
    });
  }

  renderPerformance(card, data) {
    const today = moment().format('YYYY-MM-DD');
    const tasks = data.tasks;
    const head = card.createDiv({ cls: 'central-card-head' });
    head.createEl('h2', { text: 'Desempenho' });
    head.createSpan({ cls: 'central-sub', text: 'últimas 8 semanas' });
    const wk = weeklyStats(tasks, today, 8);
    const sm = perfSummary(tasks, today);
    card.createDiv({
      cls: 'central-perf-summary',
      text: 'Ritmo: ' + fmt1(sm.rhythm) + '/semana (média 4 sem) · Lead time médio: ' + (sm.leadAvg == null ? '—' : fmt1(sm.leadAvg) + ' d') +
        ' · Taxa de conclusão no prazo: ' + (sm.onTimePct == null ? '—' : Math.round(sm.onTimePct) + '%'),
    });
    const grid = card.createDiv({ cls: 'central-perf-grid' });
    const cell = (title) => {
      const c = grid.createDiv({ cls: 'central-perf-cell' });
      c.createEl('h3', { text: title });
      return c;
    };
    const labels = wk.map((w) => w.label);

    const a = cell('Concluídas × criadas por semana');
    const lg = a.createDiv({ cls: 'central-pf-legend' });
    lg.createSpan({ cls: 'pf-key is-muted', text: 'Criadas' });
    lg.createSpan({ cls: 'pf-key is-accent', text: 'Concluídas' });
    perfGroupedBars(a, labels, [
      { values: wk.map((w) => w.created), cls: 'pf-bar-muted', name: 'criadas' },
      { values: wk.map((w) => w.done), cls: 'pf-bar-accent', name: 'concluídas' },
    ], 'Tarefas criadas e concluídas por semana');

    perfLine(cell('Tarefas em aberto'), labels, wk.map((w) => w.open), 'em aberto', 'Tarefas em aberto ao fim de cada semana');

    const c = cell('Concluídas por projeto (30 dias)');
    const rows = doneByProject(tasks, today, 30, 6);
    if (rows.length) perfHBars(c, rows, 'Tarefas concluídas por projeto nos últimos 30 dias');
    else c.createDiv({ cls: 'central-empty-text', text: 'Nenhuma tarefa concluída nos últimos 30 dias.' });

    const d = cell('Tempo médio até concluir');
    if (wk.some((w) => w.lead != null)) {
      perfGroupedBars(d, labels, [{ values: wk.map((w) => w.lead), cls: 'pf-bar-accent', name: 'tempo médio', fmt: (v) => fmt1(v) + ' d' }], 'Tempo médio até concluir, por semana');
    } else d.createDiv({ cls: 'central-empty-text', text: 'Sem tarefas concluídas no período.' });
  }

  renderHeatmap(card, data) {
    const head = card.createDiv({ cls: 'central-card-head' });
    head.createEl('h2', { text: 'Atividade' });
    head.createSpan({ cls: 'central-sub', text: 'últimas 16 semanas' });

    const counts = new Map();
    const bump = (ts) => {
      const k = moment(ts).format('YYYY-MM-DD');
      counts.set(k, (counts.get(k) || 0) + 1);
    };
    for (const f of data.all) {
      bump(f.stat.mtime);
      if (moment(f.stat.ctime).format('YYYY-MM-DD') !== moment(f.stat.mtime).format('YYYY-MM-DD')) bump(f.stat.ctime);
    }
    const start = moment().startOf('isoWeek').subtract(15, 'weeks');
    const todayM = moment().startOf('day');
    let max = 0;
    const cells = [];
    for (let i = 0; i < 16 * 7; i++) {
      const d = start.clone().add(i, 'days');
      const k = d.format('YYYY-MM-DD');
      const n = counts.get(k) || 0;
      if (n > max) max = n;
      cells.push({ d, k, n, future: d.isAfter(todayM) });
    }
    const grid = card.createDiv({ cls: 'central-heat' });
    for (const c of cells) {
      const el = grid.createDiv({ cls: 'central-heat-cell' });
      if (c.future) { el.addClass('is-future'); continue; }
      const lvl = c.n === 0 ? 0 : Math.min(4, Math.ceil((c.n / max) * 4));
      el.addClass('lvl-' + lvl);
      el.setAttr('title', c.n + (c.n === 1 ? ' nota' : ' notas') + ' em ' + c.d.format('DD/MM/YYYY'));
    }
    const legend = card.createDiv({ cls: 'central-heat-legend' });
    legend.createSpan({ text: 'Menos' });
    for (let l = 0; l <= 4; l++) legend.createDiv({ cls: 'central-heat-cell lvl-' + l });
    legend.createSpan({ text: 'Mais' });
  }

  renderRecent(card, data) {
    const head = card.createDiv({ cls: 'central-card-head' });
    head.createEl('h2', { text: 'Recentes' });
    const recent = data.all
      .filter((f) => !f.path.startsWith('Templates/'))
      .sort((a, b) => b.stat.mtime - a.stat.mtime)
      .slice(0, 8);
    const body = card.createDiv({ cls: 'central-recent' });
    if (!recent.length) {
      body.createDiv({ cls: 'central-empty-text', text: 'Nenhuma nota ainda.' });
      return;
    }
    for (const f of recent) {
      const r = body.createDiv({ cls: 'central-recent-item' });
      const ic = r.createSpan({ cls: 'central-recent-icon' });
      obsidian.setIcon(ic, 'file-text');
      r.createSpan({ cls: 'central-recent-name', text: f.basename });
      r.createSpan({ cls: 'central-recent-time', text: moment(f.stat.mtime).fromNow() });
      r.addEventListener('click', (e) => {
        this.openNote(f, e);
      });
    }
  }

  // Último resumo diário (Resumos/YYYY-MM-DD.md, type: resumo) + atalho para Resumos.base.
  renderResumos(card, data) {
    const app = this.app;
    const head = card.createDiv({ cls: 'central-card-head' });
    head.createEl('h2', { text: 'Resumos do dia' });
    head.createDiv({ cls: 'central-ag-spacer' });
    const base = app.vault.getAbstractFileByPath(RESUMOS_BASE);
    if (base instanceof obsidian.TFile) {
      const see = head.createEl('button', { cls: 'central-small-btn', text: 'Ver todos' });
      see.addEventListener('click', (e) => this.openNote(base, e));
    }
    let last = null;
    for (const f of data.all) {
      if (!f.path.startsWith(RESUMOS_DIR)) continue;
      const fm = (app.metadataCache.getFileCache(f) || {}).frontmatter;
      if (!fm || String(fm.type == null ? '' : fm.type).trim().toLowerCase() !== 'resumo') continue;
      const date = normDate(fm.date) || normDate(f.basename) || '';
      if (!last || date > last.date) last = { file: f, fm, date };
    }
    const body = card.createDiv({ cls: 'central-resumo' });
    if (!last) {
      body.createDiv({ cls: 'central-empty-text', text: 'Nenhum resumo ainda.' });
      return;
    }
    const row = body.createDiv({ cls: 'central-recent-item' });
    const ic = row.createSpan({ cls: 'central-recent-icon' });
    obsidian.setIcon(ic, 'notebook-pen');
    row.createSpan({ cls: 'central-recent-name', text: last.date ? moment(last.date).format('ddd, DD/MM/YYYY') : last.file.basename });
    row.addEventListener('click', (e) => this.openNote(last.file, e));
    const scores = body.createDiv({ cls: 'central-resumo-scores' });
    const score = (label, v) => {
      const n = Number(v);
      const s = scores.createDiv({ cls: 'central-resumo-score' });
      s.createSpan({ cls: 'central-resumo-n', text: v == null || v === '' || isNaN(n) ? '–' : String(n) });
      s.createSpan({ cls: 'central-resumo-l', text: label });
    };
    score('Produtividade', last.fm.produtividade);
    score('Eficiência', last.fm.eficiencia);
    const foco = Array.isArray(last.fm.foco) ? last.fm.foco.join(', ') : last.fm.foco;
    if (foco) body.createDiv({ cls: 'central-resumo-foco', text: 'Foco: ' + String(foco) });
  }
}

// ---------- agenda: UI ----------
function kindKey(k) { return k === 'Impedimento' ? 'impedimento' : k === 'Reunião' ? 'reuniao' : 'compromisso'; }

function itemKey(it) {
  if (it.source === 'task') return 'tarefa';
  if (it.source === 'ics') return 'externo';
  return kindKey(it.kind);
}

const KIND_ICON = { impedimento: 'lock', reuniao: 'users', compromisso: 'calendar', tarefa: 'list-checks', externo: 'clock' };

function fmtHM(ms) {
  const d = new Date(ms);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function itemTimeLabel(it) {
  return it.allDay ? 'Dia todo' : fmtHM(it.start) + '–' + fmtHM(it.end);
}

function fmtRangeLong(it) {
  const s = moment(it.start);
  const e = moment(it.allDay ? it.end - 1 : it.end);
  if (it.allDay) {
    return (s.isSame(e, 'day') ? s.format('DD/MM/YYYY') : s.format('DD/MM/YYYY') + ' – ' + e.format('DD/MM/YYYY')) + ' (dia todo)';
  }
  if (s.isSame(e, 'day')) return s.format('DD/MM/YYYY HH:mm') + '–' + e.format('HH:mm');
  return s.format('DD/MM/YYYY HH:mm') + ' – ' + e.format('DD/MM/YYYY HH:mm');
}

function dayItemsOf(items, dayMoment) {
  const ds = dayMoment.valueOf();
  const de = dayMoment.clone().add(1, 'day').valueOf();
  return items
    .filter((i) => i.start < de && Math.max(i.end, i.start + 1) > ds)
    .sort((a, b) => (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || a.start - b.start);
}

function renderItemChip(parent, it, plugin, block) {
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

class CentralAgendaView extends obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.navigation = obsidian.Platform.isMobile;
    this.plugin = plugin;
    this.mode = plugin.settings.defaultView || 'month';
    const P = obsidian.Platform || {};
    if ((P.isPhone || (P.isMobile && !P.isTablet)) && (this.mode === 'week' || this.mode === 'month')) this.mode = 'list';
    this.cursor = moment().startOf('day');
    this.bodyScroll = null;
    this.refresh = obsidian.debounce(() => this.render(), 300, true);
  }

  getViewType() { return AGENDA_TYPE; }
  getDisplayText() { return 'Agenda'; }
  getIcon() { return 'calendar-days'; }

  async onOpen() {
    const app = this.app;
    this.registerEvent(app.metadataCache.on('changed', () => this.refresh()));
    this.registerEvent(app.metadataCache.on('resolved', () => this.refresh()));
    this.registerEvent(app.vault.on('create', () => this.refresh()));
    this.registerEvent(app.vault.on('delete', () => this.refresh()));
    this.registerEvent(app.vault.on('rename', () => this.refresh()));
    this.registerInterval(window.setInterval(() => this.refresh(), 60000));
    this.render();
  }

  async onClose() {
    if (this.refresh.cancel) this.refresh.cancel();
    this.contentEl.empty();
  }

  setMode(m) {
    this.mode = m;
    this.bodyScroll = null;
    this.render();
  }

  goDay(m) {
    this.cursor = m.clone().startOf('day');
    this.mode = 'day';
    this.bodyScroll = null;
    this.render();
  }

  shift(dir) {
    const unit = { month: [1, 'month'], week: [7, 'days'], day: [1, 'day'], list: [30, 'days'] }[this.mode];
    this.cursor = this.cursor.clone().add(dir * unit[0], unit[1]);
    this.render();
  }

  range() {
    const c = this.cursor.clone().startOf('day');
    if (this.mode === 'month') {
      const from = c.clone().startOf('month').startOf('isoWeek');
      const to = c.clone().endOf('month').endOf('isoWeek').startOf('day').add(1, 'day');
      return { from, to };
    }
    if (this.mode === 'week') { const from = c.clone().startOf('isoWeek'); return { from, to: from.clone().add(7, 'days') }; }
    if (this.mode === 'day') return { from: c, to: c.clone().add(1, 'day') };
    return { from: c, to: c.clone().add(30, 'days') };
  }

  titleText(range) {
    const c = this.cursor;
    if (this.mode === 'month') return MONTHS[c.month()] + ' de ' + c.year();
    if (this.mode === 'day') return longDate(c);
    const a = range.from;
    const b = range.to.clone().subtract(1, 'day');
    if (this.mode === 'list') return a.format('DD/MM') + ' – ' + b.format('DD/MM');
    if (a.month() === b.month()) return a.date() + '–' + b.date() + ' ' + MONTHS_ABBR[a.month()];
    return a.date() + ' ' + MONTHS_ABBR[a.month()] + ' – ' + b.date() + ' ' + MONTHS_ABBR[b.month()];
  }

  render() {
    const root = this.contentEl;
    const scrollTop = root.scrollTop;
    root.empty();
    root.addClass('central-view');
    root.addClass('central-agenda');
    this.bodyEl = null;

    const range = this.range();
    const items = this.plugin.getAgendaItems(range.from.toDate(), range.to.toDate());
    this.renderToolbar(root, range);
    if (this.mode === 'month') this.renderMonth(root, items, range);
    else if (this.mode === 'list') this.renderList(root, items, range);
    else {
      const days = [];
      for (const d = range.from.clone(); d.isBefore(range.to); d.add(1, 'day')) days.push(d.clone());
      this.renderTimeGrid(root, items, days);
    }
    root.scrollTop = scrollTop;
  }

  renderToolbar(root, range) {
    const plugin = this.plugin;
    const tb = root.createDiv({ cls: 'central-ag-toolbar' });
    const nav = tb.createDiv({ cls: 'central-ag-nav' });
    const today = nav.createEl('button', { text: 'Hoje' });
    today.addEventListener('click', () => { this.cursor = moment().startOf('day'); this.bodyScroll = null; this.render(); });
    const prev = nav.createEl('button', { cls: 'central-ag-icon-btn', attr: { 'aria-label': 'Anterior' } });
    obsidian.setIcon(prev, 'chevron-left');
    prev.addEventListener('click', () => this.shift(-1));
    const next = nav.createEl('button', { cls: 'central-ag-icon-btn', attr: { 'aria-label': 'Próximo' } });
    obsidian.setIcon(next, 'chevron-right');
    next.addEventListener('click', () => this.shift(1));
    tb.createEl('h2', { cls: 'central-ag-title', text: this.titleText(range) });
    tb.createDiv({ cls: 'central-ag-spacer' });

    const tabs = tb.createDiv({ cls: 'central-tabs central-ag-tabs' });
    for (const [key, label] of [['month', 'Mês'], ['week', 'Semana'], ['day', 'Dia'], ['list', 'Lista']]) {
      const b = tabs.createEl('button', { cls: 'central-tab', text: label });
      if (this.mode === key) b.addClass('is-active');
      b.addEventListener('click', () => this.setMode(key));
    }
    const add = tb.createEl('button', { cls: 'mod-cta', text: '+ Evento' });
    add.addEventListener('click', () => plugin.openEventModal({ date: this.cursor.format('YYYY-MM-DD') }));
    const sync = tb.createEl('button', { cls: 'central-ag-icon-btn', attr: { 'aria-label': 'Atualizar calendários' } });
    obsidian.setIcon(sync, 'refresh-cw');
    sync.addEventListener('click', () => plugin.syncCalendars(true));

    const row = root.createDiv({ cls: 'central-ag-chips' });
    const hidden = plugin.settings.hiddenSources;
    const srcs = [
      { key: 'vault', label: 'Agenda', color: 'var(--interactive-accent)' },
      { key: 'tasks', label: 'Tarefas', color: 'var(--text-muted)' },
    ].concat(plugin.settings.calendars.filter((c) => c.enabled).map((c) => ({
      key: c.id, label: c.name || 'Calendário', color: safeColor(c.color) || 'var(--color-purple)',
    })));
    for (const s of srcs) {
      const chip = row.createEl('button', { cls: 'central-ag-chip' + (hidden[s.key] ? '' : ' is-on') });
      const dot = chip.createSpan({ cls: 'central-ag-dot' });
      dot.style.background = s.color;
      chip.createSpan({ text: s.label });
      chip.addEventListener('click', async () => {
        hidden[s.key] = !hidden[s.key];
        await plugin.saveSettings();
      });
    }
    const st = plugin.syncStatusText(range);
    if (st) row.createSpan({ cls: 'central-ag-status', text: st });
  }

  renderMonth(root, items, range) {
    const wrap = root.createDiv({ cls: 'central-card central-month' });
    const head = wrap.createDiv({ cls: 'central-month-head' });
    for (const n of ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom']) head.createDiv({ text: n });
    const grid = wrap.createDiv({ cls: 'central-month-grid' });
    const today = moment().startOf('day');
    const monthIdx = this.cursor.month();
    for (const d = range.from.clone(); d.isBefore(range.to); d.add(1, 'day')) {
      const day = d.clone();
      const cell = grid.createDiv({ cls: 'central-month-cell' });
      if (day.month() !== monthIdx) cell.addClass('is-other');
      if (day.isSame(today, 'day')) cell.addClass('is-today');
      const num = cell.createDiv({ cls: 'central-month-num', text: String(day.date()) });
      num.addEventListener('click', (e) => { e.stopPropagation(); this.goDay(day); });
      const its = dayItemsOf(items, day);
      for (const it of its.slice(0, 3)) renderItemChip(cell, it, this.plugin, false);
      if (its.length > 3) {
        const more = cell.createDiv({ cls: 'central-more', text: '+' + (its.length - 3) + ' mais' });
        more.addEventListener('click', (e) => { e.stopPropagation(); this.goDay(day); });
      }
      cell.addEventListener('click', () => this.plugin.openEventModal({ date: day.format('YYYY-MM-DD') }));
    }
  }

  renderTimeGrid(root, items, days) {
    const plugin = this.plugin;
    const HH = 48;
    let minH = plugin.settings.workStart;
    let maxH = plugin.settings.workEnd;
    const per = days.map((d) => {
      const ds = d.valueOf();
      const de = d.clone().add(1, 'day').valueOf();
      const its = dayItemsOf(items, d);
      const timed = its.filter((i) => !i.allDay).map((it) => {
        const wm = (ms) => new Date(ms).getHours() * 60 + new Date(ms).getMinutes();
        const s = it.start > ds ? wm(it.start) : 0;
        const e = it.end < de ? wm(it.end) : 1440;
        return { it, s, e: Math.max(e, s + 25) };
      });
      for (const t of timed) { minH = Math.min(minH, Math.floor(t.s / 60)); maxH = Math.max(maxH, Math.ceil(t.e / 60)); }
      return { d, allDay: its.filter((i) => i.allDay), timed };
    });
    minH = Math.max(0, minH);
    maxH = Math.min(24, Math.max(maxH, minH + 1));
    const hours = maxH - minH;

    const card = root.createDiv({ cls: 'central-card central-tg' });
    card.style.setProperty('--ncols', String(days.length));
    card.style.setProperty('--hh', HH + 'px');
    const today = moment().startOf('day');

    const scroll = card.createDiv({ cls: 'central-tg-scroll' });
    const sticky = scroll.createDiv({ cls: 'central-tg-sticky' });
    const head = sticky.createDiv({ cls: 'central-tg-row central-tg-head' });
    head.createDiv({ cls: 'central-tg-gutter' });
    for (const p of per) {
      const h = head.createDiv({ cls: 'central-tg-dayhead' });
      if (p.d.isSame(today, 'day')) h.addClass('is-today');
      h.createSpan({ cls: 'central-tg-dow', text: WEEKDAYS[p.d.day()].slice(0, 3) });
      h.createSpan({ cls: 'central-tg-dnum', text: String(p.d.date()) });
      if (days.length > 1) h.addEventListener('click', () => this.goDay(p.d));
    }

    const all = sticky.createDiv({ cls: 'central-tg-row central-tg-allday' });
    all.createDiv({ cls: 'central-tg-gutter', text: 'dia todo' });
    for (const p of per) {
      const cell = all.createDiv({ cls: 'central-tg-allcell' });
      for (const it of p.allDay) renderItemChip(cell, it, plugin, false);
      cell.addEventListener('click', () => plugin.openEventModal({ date: p.d.format('YYYY-MM-DD'), allDay: true }));
    }

    this.bodyEl = scroll;
    const inner = scroll.createDiv({ cls: 'central-tg-row central-tg-body' });
    inner.style.height = hours * HH + 'px';
    const gutter = inner.createDiv({ cls: 'central-tg-gutter' });
    for (let h = minH; h < maxH; h++) {
      const l = gutter.createDiv({ cls: 'central-tg-hour', text: pad2(h) + ':00' });
      l.style.top = (h - minH) * HH + 'px';
    }
    const nowMs = Date.now();
    for (const p of per) {
      const col = inner.createDiv({ cls: 'central-tg-col' });
      if (p.d.isSame(today, 'day')) col.addClass('is-today');
      col.addEventListener('click', (e) => {
        const y = e.clientY - col.getBoundingClientRect().top;
        const mins = minH * 60 + Math.floor(((y / HH) * 60) / 30) * 30;
        plugin.openEventModal({ date: p.d.format('YYYY-MM-DD'), start: pad2(Math.floor(mins / 60) % 24) + ':' + pad2(mins % 60) });
      });
      // colunas para eventos sobrepostos
      const segs = p.timed.slice().sort((a, b) => a.s - b.s || b.e - a.e);
      let cluster = [];
      let clusterEnd = -1;
      const clusters = [];
      for (const sg of segs) {
        if (cluster.length && sg.s >= clusterEnd) { clusters.push(cluster); cluster = []; clusterEnd = -1; }
        cluster.push(sg);
        clusterEnd = Math.max(clusterEnd, sg.e);
      }
      if (cluster.length) clusters.push(cluster);
      for (const cl of clusters) {
        const ends = [];
        for (const sg of cl) {
          let c = ends.findIndex((x) => x <= sg.s);
          if (c < 0) { c = ends.length; ends.push(sg.e); } else ends[c] = sg.e;
          sg.col = c;
        }
        for (const sg of cl) sg.cols = ends.length;
      }
      for (const sg of segs) {
        const el = renderItemChip(col, sg.it, plugin, true);
        el.style.top = ((sg.s - minH * 60) / 60) * HH + 'px';
        el.style.height = Math.max(20, ((sg.e - sg.s) / 60) * HH - 2) + 'px';
        el.style.left = (sg.col / sg.cols) * 100 + '%';
        el.style.width = 'calc(' + 100 / sg.cols + '% - 2px)';
      }
      if (p.d.isSame(today, 'day')) {
        const nm = new Date(nowMs).getHours() * 60 + new Date(nowMs).getMinutes();
        if (nm >= minH * 60 && nm <= maxH * 60) {
          const line = col.createDiv({ cls: 'central-now-line' });
          line.style.top = ((nm - minH * 60) / 60) * HH + 'px';
        }
      }
    }
    scroll.addEventListener('scroll', () => { this.bodyScroll = scroll.scrollTop; });
    if (this.bodyScroll != null) scroll.scrollTop = this.bodyScroll;
    else {
      const hasToday = per.some((p) => p.d.isSame(today, 'day'));
      const target = hasToday ? Math.max(minH, new Date().getHours() - 1) : minH;
      scroll.scrollTop = (target - minH) * HH;
    }
  }

  renderList(root, items, range) {
    const card = root.createDiv({ cls: 'central-card central-aglist' });
    let any = false;
    const today = moment().startOf('day');
    for (const d = range.from.clone(); d.isBefore(range.to); d.add(1, 'day')) {
      const its = dayItemsOf(items, d);
      if (!its.length) continue;
      any = true;
      const grp = card.createDiv({ cls: 'central-aglist-day' });
      const h = grp.createDiv({ cls: 'central-aglist-head' });
      h.createSpan({ text: longDate(d) });
      if (d.isSame(today, 'day')) h.createSpan({ cls: 'central-badge is-active', text: 'Hoje' });
      for (const it of its) {
        const key = itemKey(it);
        const r = grp.createDiv({ cls: 'central-aglist-row central-k-' + key + ' central-src-' + it.source + (it.done ? ' is-done' : '') });
        const col = safeColor(it.color);
        if (col) r.style.setProperty('--evc', col);
        r.createSpan({ cls: 'central-aglist-time', text: itemTimeLabel(it) });
        const ic = r.createSpan({ cls: 'central-aglist-icon' });
        obsidian.setIcon(ic, KIND_ICON[key]);
        r.createSpan({ cls: 'central-aglist-title', text: it.title });
        const meta = [it.kind || '', it.location || '', it.calName || ''].filter(Boolean).join(' · ');
        if (meta) r.createSpan({ cls: 'central-aglist-meta', text: meta });
        r.addEventListener('click', (e) => this.plugin.openAgendaItem(it, e));
      }
    }
    if (!any) {
      const empty = card.createDiv({ cls: 'central-empty' });
      const ic = empty.createDiv({ cls: 'central-empty-icon' });
      obsidian.setIcon(ic, 'calendar-days');
      empty.createDiv({ cls: 'central-empty-text', text: 'Nada na agenda nos próximos 30 dias.' });
      const btn = empty.createEl('button', { cls: 'central-cta mod-cta', text: '+ Evento' });
      btn.addEventListener('click', () => this.plugin.openEventModal({}));
    }
  }
}

// ---------- agenda: modais ----------
class EventModal extends obsidian.Modal {
  constructor(app, plugin, pre) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.plugin = plugin;
    const p = pre || {};
    const start = p.start || moment().add(1, 'hour').startOf('hour').format('HH:mm');
    this.data = {
      title: p.title || '',
      date: p.date || moment().format('YYYY-MM-DD'),
      endDate: '',
      allDay: !!p.allDay,
      start,
      end: p.end || addHour(start),
      kind: 'Compromisso',
      location: '',
      project: p.projectFile ? '[[' + p.projectFile.path.replace(/\.md$/, '') + '|' + p.projectFile.basename + ']]' : '',
    };
    this.pre = p;
    this.endTouched = !!p.end;
  }

  onOpen() {
    const d = this.data;
    const el = this.contentEl;
    el.empty();
    this.titleEl.setText('Novo evento');

    new obsidian.Setting(el).setName('Título').addText((t) => {
      t.setPlaceholder('Ex.: Reunião com cliente').setValue(d.title).onChange((v) => { d.title = v; });
      t.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) this.save(); });
      window.setTimeout(() => t.inputEl.focus(), 50);
    });
    new obsidian.Setting(el).setName('Data').addText((t) => {
      t.inputEl.type = 'date';
      t.setValue(d.date).onChange((v) => { d.date = v; });
    });
    new obsidian.Setting(el).setName('Data final').setDesc('Opcional, para eventos de vários dias.').addText((t) => {
      t.inputEl.type = 'date';
      t.setValue(d.endDate).onChange((v) => { d.endDate = v; });
    });
    let timeSetting = null;
    new obsidian.Setting(el).setName('Dia inteiro').addToggle((t) => t.setValue(d.allDay).onChange((v) => {
      d.allDay = v;
      if (timeSetting) timeSetting.settingEl.style.display = v ? 'none' : '';
    }));
    let endInput = null;
    timeSetting = new obsidian.Setting(el).setName('Horário')
      .addText((t) => {
        t.inputEl.type = 'time';
        t.setValue(d.start).onChange((v) => {
          d.start = v;
          if (!this.endTouched && v) { d.end = addHour(v); if (endInput) endInput.setValue(d.end); }
        });
      })
      .addText((t) => {
        endInput = t;
        t.inputEl.type = 'time';
        t.setValue(d.end).onChange((v) => { d.end = v; this.endTouched = true; });
      });
    timeSetting.settingEl.style.display = d.allDay ? 'none' : '';
    new obsidian.Setting(el).setName('Tipo').addDropdown((dd) => dd
      .addOption('Compromisso', 'Compromisso')
      .addOption('Reunião', 'Reunião')
      .addOption('Impedimento', 'Impedimento')
      .setValue(d.kind).onChange((v) => { d.kind = v; }));
    new obsidian.Setting(el).setName('Local').addText((t) => t.setValue(d.location).onChange((v) => { d.location = v; }));

    const projects = vaultNotes(this.app).filter((f) => {
      if (!f.path.startsWith(PROJECTS_DIR)) return false;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      return fm && String(fm.type || '').toLowerCase() === 'project';
    }).sort((a, b) => a.basename.localeCompare(b.basename));
    new obsidian.Setting(el).setName('Projeto').addDropdown((dd) => {
      dd.addOption('', '(nenhum)');
      for (const f of projects) dd.addOption(f.path, f.basename);
      dd.setValue(this.pre && this.pre.projectFile ? this.pre.projectFile.path : '').onChange((v) => {
        const f = projects.find((x) => x.path === v);
        d.project = f ? '[[' + f.path.replace(/\.md$/, '') + '|' + f.basename + ']]' : '';
      });
    });

    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Salvar').setCta().onClick(() => this.save()))
      .addButton((b) => b.setButtonText('Cancelar').onClick(() => this.close()));
  }

  async save() {
    if (this.saving) return;
    const d = this.data;
    if (!d.title.trim()) { new obsidian.Notice('Informe um título.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) { new obsidian.Notice('Informe uma data válida.'); return; }
    if (!d.allDay) {
      if (!normTime(d.start)) { new obsidian.Notice('Informe o horário de início.'); return; }
      const sameDay = !d.endDate || d.endDate === d.date;
      if (d.end && sameDay && d.end <= d.start && d.end !== '23:59') { new obsidian.Notice('O fim deve ser depois do início.'); return; }
    }
    if (d.endDate && d.endDate < d.date) { new obsidian.Notice('A data final deve ser depois da inicial.'); return; }
    this.saving = true;
    const ok = await this.plugin.createEventNote(d);
    this.saving = false;
    if (ok) this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class IcsDetailModal extends obsidian.Modal {
  constructor(app, plugin, item) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.plugin = plugin;
    this.item = item;
  }

  onOpen() {
    const it = this.item;
    const el = this.contentEl;
    el.empty();
    this.titleEl.setText(it.title);
    const row = (label, value) => {
      const r = el.createDiv({ cls: 'central-detail-row' });
      r.createSpan({ cls: 'central-detail-label', text: label });
      r.createSpan({ text: value });
    };
    row('Quando', fmtRangeLong(it));
    if (it.location) row('Local', it.location);
    row('Calendário', it.calName || '');
    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Criar nota').setCta().onClick(async () => {
        const s = moment(it.start);
        const e = moment(it.allDay ? it.end - 1 : it.end);
        const ok = await this.plugin.createEventNote({
          title: it.title,
          date: s.format('YYYY-MM-DD'),
          allDay: it.allDay,
          start: s.format('HH:mm'),
          end: e.format('HH:mm'),
          endDate: e.isSame(s, 'day') ? '' : e.format('YYYY-MM-DD'),
          kind: 'Reunião',
          location: it.location || '',
          project: '',
          body: 'Origem: calendário ' + (it.calName || '') + '\n',
        });
        if (ok) this.close();
      }))
      .addButton((b) => b.setButtonText('Fechar').onClick(() => this.close()));
  }

  onClose() { this.contentEl.empty(); }
}

// Linha clicável que abre a nota; ignora checkbox, chip de projeto, links e botões.
// Tags do frontmatter (lista ou string), sem '#'. Só as de concessão mais específicas: 'concessao/grupo' some quando há 'concessao/grupo/rodovia-x'.
function taskTags(fm) {
  let t = fm && fm.tags;
  if (t == null) return [];
  if (!Array.isArray(t)) t = String(t).split(/[,\s]+/);
  const all = t.map((x) => String(x == null ? '' : x).trim().replace(/^#/, '')).filter(Boolean);
  return all.filter((x) => !all.some((y) => y !== x && y.startsWith(x + '/')));
}

function tagLabel(tag) {
  const parts = tag.split('/');
  const leaf = parts[parts.length - 1].replace(/-/g, ' ');
  const nice = leaf.replace(/\b(sp|rj|mg|pr)\b/gi, (m) => m.toUpperCase()).replace(/\b\p{L}/gu, (c) => c.toUpperCase());
  if (parts[0] === 'concessao' && parts.length > 2) return parts[1].replace(/\b\p{L}/gu, (c) => c.toUpperCase()) + ' · ' + nice;
  return nice;
}

function renderTagChips(meta, tags) {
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


function makeRowOpenable(row, meta, open) {
  row.addClass('is-openable');
  row.addEventListener('click', (e) => {
    if (e.target && e.target.closest && e.target.closest('.central-check, .central-proj-chip, .central-open-btn, a, button')) return;
    open(e);
  });
  const b = meta.createEl('button', { cls: 'central-open-btn', attr: { 'aria-label': 'Abrir', title: 'Abrir' } });
  obsidian.setIcon(b, 'arrow-up-right');
  b.addEventListener('click', (e) => { e.stopPropagation(); open(e); });
}

// ---------- desempenho: lógica pura (testável) e gráficos SVG ----------
function utcMs(s) { const p = String(s).split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); }
function addDaysStr(s, n) { return new Date(utcMs(s) + n * 86400000).toISOString().slice(0, 10); }
function daysBetween(a, b) { return Math.round((utcMs(b) - utcMs(a)) / 86400000); }
function isoWeekStart(s) { const dow = new Date(utcMs(s)).getUTCDay(); return addDaysStr(s, -((dow + 6) % 7)); }
function fmtDMs(s) { return s.slice(8, 10) + '/' + s.slice(5, 7); }
function fmt1(n) { return (Math.round(n * 10) / 10).toFixed(1).replace('.', ','); }

// Contagens por semana ISO (segunda a domingo), da mais antiga para a atual.
// created/concluida: 'YYYY-MM-DD'. Em aberto = criada até o fim da semana (ou hoje, na semana atual) e ainda não concluída nesse momento.
function weeklyStats(tasks, today, weeks) {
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
function perfSummary(tasks, today) {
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
function doneByProject(tasks, today, days, top) {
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
function projectEta(tasks, today, project) {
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

// Cria os chips de ETA/prazo; devolve true se criou algum.
function renderEtaChip(parent, eta) {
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

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(parent, tag, attrs, text) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const k of Object.keys(attrs || {})) e.setAttribute(k, String(attrs[k]));
  if (text != null) e.textContent = text;
  parent.appendChild(e);
  return e;
}
function niceMax(v) {
  const m = Math.max(1, v);
  const mag = Math.pow(10, Math.floor(Math.log10(m)));
  for (const f of [1, 2, 5, 10]) if (m <= f * mag) return f * mag;
  return 10 * mag;
}
const PF = { W: 360, H: 200, L: 30, R: 8, T: 18, B: 28 };
function pfFrame(parent, aria, max) {
  const svg = svgEl(parent, 'svg', { viewBox: '0 0 ' + PF.W + ' ' + PF.H, class: 'central-pf-svg', role: 'img', 'aria-label': aria });
  const top = niceMax(max);
  const steps = top <= 5 ? top : 5;
  for (let i = 0; i <= steps; i++) {
    const v = (top * i) / steps;
    const y = PF.T + (PF.H - PF.T - PF.B) * (1 - i / steps);
    svgEl(svg, 'line', { x1: PF.L, x2: PF.W - PF.R, y1: y, y2: y, class: 'pf-grid' });
    svgEl(svg, 'text', { x: PF.L - 4, y: y + 3.5, 'text-anchor': 'end', class: 'pf-axis' }, String(v));
  }
  return { svg, top };
}

// Barras agrupadas por semana. series: [{values, cls, name, fmt?}]; valor null = sem barra.
function perfGroupedBars(parent, labels, series, aria) {
  let max = 0;
  for (const s of series) for (const v of s.values) if (v != null && v > max) max = v;
  const { svg, top } = pfFrame(parent, aria, max);
  const slot = (PF.W - PF.L - PF.R) / labels.length;
  const gw = slot * 0.76;
  const bw = gw / series.length;
  const ph = PF.H - PF.T - PF.B;
  labels.forEach((lab, i) => {
    const x0 = PF.L + slot * i + (slot - gw) / 2;
    svgEl(svg, 'text', { x: PF.L + slot * (i + 0.5), y: PF.H - 10, 'text-anchor': 'middle', class: 'pf-axis' }, lab);
    series.forEach((s, j) => {
      const v = s.values[i];
      if (v == null) return;
      const h = (ph * v) / top;
      const txt = s.fmt ? s.fmt(v) : String(v);
      const r = svgEl(svg, 'rect', { x: x0 + bw * j, y: PF.H - PF.B - h, width: Math.max(1, bw - 1.5), height: Math.max(h, 0), rx: 2, class: s.cls });
      svgEl(r, 'title', {}, 'Semana de ' + lab + ' — ' + s.name + ': ' + txt);
      if (v > 0) svgEl(svg, 'text', { x: x0 + bw * j + bw / 2, y: PF.H - PF.B - h - 3, 'text-anchor': 'middle', class: 'pf-val' }, txt);
    });
  });
}

function perfLine(parent, labels, values, name, aria) {
  const { svg, top } = pfFrame(parent, aria, Math.max.apply(null, values.concat([0])));
  const slot = (PF.W - PF.L - PF.R) / labels.length;
  const ph = PF.H - PF.T - PF.B;
  const pts = values.map((v, i) => [PF.L + slot * (i + 0.5), PF.H - PF.B - (ph * v) / top]);
  svgEl(svg, 'polyline', { points: pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' '), class: 'pf-line' });
  pts.forEach((p, i) => {
    svgEl(svg, 'text', { x: p[0], y: PF.H - 10, 'text-anchor': 'middle', class: 'pf-axis' }, labels[i]);
    const c = svgEl(svg, 'circle', { cx: p[0], cy: p[1], r: 4, class: 'pf-dot' });
    svgEl(c, 'title', {}, 'Semana de ' + labels[i] + ' — ' + name + ': ' + values[i]);
    svgEl(svg, 'text', { x: p[0], y: p[1] - 8, 'text-anchor': 'middle', class: 'pf-val' }, String(values[i]));
  });
}

function perfHBars(parent, rows, aria) {
  const rowH = 28;
  const H = rows.length * rowH + 8;
  const labelW = 116;
  const svg = svgEl(parent, 'svg', { viewBox: '0 0 ' + PF.W + ' ' + H, class: 'central-pf-svg', role: 'img', 'aria-label': aria });
  const max = Math.max.apply(null, rows.map((r) => r.n).concat([1]));
  const barMax = PF.W - labelW - 36;
  rows.forEach((r, i) => {
    const y = 4 + i * rowH;
    const t = svgEl(svg, 'text', { x: 0, y: y + 17, class: 'pf-axis' }, r.name.length > 18 ? r.name.slice(0, 17) + '…' : r.name);
    svgEl(t, 'title', {}, r.name + ': ' + r.n);
    const w = Math.max(3, (barMax * r.n) / max);
    const b = svgEl(svg, 'rect', { x: labelW, y: y + 4, width: w, height: rowH - 10, rx: 3, class: 'pf-bar-accent' });
    svgEl(b, 'title', {}, r.name + ': ' + r.n + (r.n === 1 ? ' concluída' : ' concluídas'));
    svgEl(svg, 'text', { x: labelW + w + 5, y: y + 17, class: 'pf-val' }, String(r.n));
  });
}

// ---------- concessões: lógica pura (testável) ----------
function tagIsUnder(tag, base) { return !!tag && !!base && (tag === base || tag.startsWith(base + '/')); }

// 'concessao/grupo/rodovia-x' -> ['grupo', 'rodovia-x']; fora de concessao -> [].
function concessaoParts(tag) {
  const p = String(tag == null ? '' : tag).replace(/^#/, '').split('/').filter(Boolean);
  return p[0] === 'concessao' ? p.slice(1) : [];
}

// Nome da página, grupo e se é página de grupo, inferidos só da tag.
function concessaoInfer(tag) {
  const parts = concessaoParts(tag);
  if (!parts.length) return null;
  return {
    name: tagLabel('concessao/' + parts[parts.length - 1]),
    isGroup: parts.length === 1,
    groupTag: parts.length > 1 ? 'concessao/' + parts[0] : '',
    grupo: parts.length > 1 ? tagLabel('concessao/' + parts[0]) : '',
  };
}

function taskMatchesTag(t, tag) { return (t.tags || []).some((x) => tagIsUnder(x, tag)); }
function sameServer(a, b) { return String(a == null ? '' : a).trim().toLowerCase() === String(b == null ? '' : b).trim().toLowerCase(); }

// Copia para a área de transferência; plano B para webviews sem a API de clipboard.
async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch (e) { /* tenta o plano B */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return !!ok;
  } catch (e) { return false; }
}

// frontmatter -> [{nome, ip, usuario, senha}] (strings simples; aceita string solta como nome; a senha não é aparada)
function normServers(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v) {
    let nome = '';
    let ip = '';
    let usuario = '';
    let senha = '';
    if (x && typeof x === 'object') {
      nome = String(x.nome == null ? '' : x.nome).trim();
      ip = String(x.ip == null ? '' : x.ip).trim();
      usuario = String(x.usuario == null ? '' : x.usuario).trim();
      senha = String(x.senha == null ? '' : x.senha);
    } else if (x != null) nome = String(x).trim();
    if (nome || ip || usuario || senha) out.push({ nome, ip, usuario, senha });
  }
  return out;
}

// frontmatter -> [{chave, valor}] (mantém linhas vazias: são linhas em edição)
function normDetalhes(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v) {
    if (x && typeof x === 'object') out.push({ chave: String(x.chave == null ? '' : x.chave).trim(), valor: String(x.valor == null ? '' : x.valor).trim() });
  }
  return out;
}

function setListItem(list, i, item) {
  const out = list.slice();
  if (i >= 0 && i < out.length) out[i] = item; else out.push(item);
  return out;
}

function removeListItem(list, i) { return list.filter((_, k) => k !== i); }

// Impedimentos abertos de um servidor: tarefa com `servidor` igual e tag dentro da concessão.
function serverImpediments(tasks, tag, nome) {
  return tasks.filter((t) => !t.done && t.imped && t.servidor && sameServer(t.servidor, nome) && taskMatchesTag(t, tag));
}

function concessaoCounts(tasks, tag) {
  const m = tasks.filter((t) => taskMatchesTag(t, tag));
  return { open: m.filter((t) => !t.done).length, imped: m.filter((t) => !t.done && t.imped).length, total: m.length };
}

// Árvore grupo -> concessões a partir das tarefas (cada tarefa conta uma vez por nó).
function buildConcessaoTree(tasks, extraTags) {
  const groups = new Map();
  const count = (set) => {
    let open = 0;
    let imped = 0;
    for (const t of set) if (!t.done) { open++; if (t.imped) imped++; }
    return { open, imped };
  };
  for (const t of tasks) {
    for (const tag of t.tags || []) {
      const parts = concessaoParts(tag);
      if (!parts.length) continue;
      const gtag = 'concessao/' + parts[0];
      let g = groups.get(gtag);
      if (!g) { g = { tag: gtag, name: tagLabel(gtag), all: new Set(), own: new Set(), kids: new Map() }; groups.set(gtag, g); }
      g.all.add(t);
      if (parts.length === 1) { g.own.add(t); continue; }
      const ctag = 'concessao/' + parts[0] + '/' + parts[1];
      let c = g.kids.get(ctag);
      if (!c) { c = { tag: ctag, name: tagLabel(ctag).split(' · ').pop(), set: new Set() }; g.kids.set(ctag, c); }
      c.set.add(t);
    }
  }
  // clientes vinculados à mão no projeto (frontmatter `clientes`), mesmo sem tarefas
  const manual = new Set();
  for (const raw of extraTags || []) {
    const tag = String(raw == null ? '' : raw).trim().replace(/^#/, '');
    const parts = concessaoParts(tag);
    if (!parts.length) continue;
    const gtag = 'concessao/' + parts[0];
    let g = groups.get(gtag);
    if (!g) { g = { tag: gtag, name: tagLabel(gtag), all: new Set(), own: new Set(), kids: new Map() }; groups.set(gtag, g); }
    if (parts.length === 1) { manual.add(gtag); continue; }
    const ctag = gtag + '/' + parts[1];
    if (!g.kids.has(ctag)) g.kids.set(ctag, { tag: ctag, name: tagLabel(ctag).split(' · ').pop(), set: new Set() });
    manual.add(ctag);
  }
  const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR');
  return Array.from(groups.values()).map((g) => Object.assign({ tag: g.tag, name: g.name, ownCount: g.own.size, manual: manual.has(g.tag) }, count(g.all), {
    children: Array.from(g.kids.values()).map((c) => Object.assign({ tag: c.tag, name: c.name, manual: manual.has(c.tag) }, count(c.set))).sort(byName),
  })).sort(byName);
}

function buildConcessaoContent(o) {
  const q = (s) => JSON.stringify(String(s == null ? '' : s));
  const lines = ['---', 'type: concessao', 'tag: ' + o.tag];
  if (o.grupo) lines.push('grupo: ' + q(o.grupo));
  lines.push('cssclasses: [central-concessao]');
  const sv = normServers(o.servidores);
  if (sv.length) { lines.push('servidores:'); for (const s of sv) { lines.push('  - nome: ' + q(s.nome), '    ip: ' + q(s.ip)); if (s.usuario) lines.push('    usuario: ' + q(s.usuario)); if (s.senha) lines.push('    senha: ' + q(s.senha)); } } else lines.push('servidores: []');
  const dt = normDetalhes(o.detalhes);
  if (dt.length) { lines.push('detalhes:'); for (const d of dt) lines.push('  - chave: ' + q(d.chave), '    valor: ' + q(d.valor)); } else lines.push('detalhes: []');
  lines.push('---', '', '```central-concessao', '```', '', '## Notas', '');
  return lines.join('\n');
}

function slugify(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// ---------- projetos: lógica pura (testável) ----------
const IMPED_RE = /impediment|aguardando|bloque/i;
const TASK_PREFIX_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[.\]\s?/;
const PROJECT_STATUSES = ['Planejado', 'Em andamento', 'Pausado', 'Concluído'];

// today: "YYYY-MM-DD" vale só no próprio dia (expira sozinho); true é legado.
function isTodayFlag(v, todayStr) {
  if (v === true) return true;
  if (typeof v === 'string' && v.trim().toLowerCase() === 'true') return true;
  return normDate(v) === todayStr;
}

function taskFromFile(app, f, fm) {
  const link = linkTarget(fm.project);
  const pf = link ? app.metadataCache.getFirstLinkpathDest(link, f.path) : null;
  return {
    file: f,
    title: f.basename,
    done: isDoneStatus(fm.status),
    status: String(fm.status == null ? 'Pendente' : fm.status),
    priority: normPriority(fm.priority),
    due: normDate(fm.due),
    projectFile: pf,
    projectName: pf ? pf.basename : link,
    today: isTodayFlag(fm.today, moment().format('YYYY-MM-DD')),
    imped: isImpedStatus(fm.status),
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
function classifyProjectItems(listItems, headings, lines) {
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

// Escapa marcadores de bloco no início do texto (#, >, -, +, *, 1.) para renderizar só inline.
function escapeBlockMarkers(t) {
  return t.replace(/^(\s*)(#|>|[-+*](?=\s)|(\d+)([.)])(?=\s))/, (m, sp, tok, num, p) => sp + (num ? num + '\\' + p : '\\' + tok));
}

// Alterna o checkbox da linha, só se o texto atual da linha for o esperado.
function toggleLineInContent(content, lineNo, expectedRaw) {
  const lines = content.split('\n');
  const cur = lines[lineNo];
  if (cur == null || cur.replace(/\r$/, '') !== String(expectedRaw).replace(/\r$/, '')) return null;
  const m = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/.exec(cur);
  if (!m) return null;
  lines[lineNo] = m[1] + (m[2] === ' ' ? 'x' : ' ') + m[3] + cur.slice(m[0].length);
  return lines.join('\n');
}

function frontmatterEnd(lines) {
  if (lines[0] === '---') {
    const i = lines.indexOf('---', 1);
    if (i > 0) return i + 1;
  }
  return 0;
}

// Acrescenta "- [ ] texto" ao fim da seção (names[0] é criada se faltar).
const PROJECT_SECTIONS = ['A fazer', 'Próximas ações'];
const TASK_SECTIONS = ['Próxima ação', 'Próximas ações'];

function appendActionToContent(content, text, names) {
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

// Adiciona cssclasses: [cls] e o bloco ```blockName``` após o H1. null = nada a fazer.
function applyPanel(content, cls, blockName) {
  const nl = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  let changed = false;
  let fmEnd = frontmatterEnd(lines);
  if (lines[0] === '---' && !fmEnd) return null; // frontmatter sem fechamento: não mexe
  if (!fmEnd) {
    lines.unshift('---', 'cssclasses: [' + cls + ']', '---');
    fmEnd = 3;
    changed = true;
  } else {
    const k = lines.findIndex((l, i) => i > 0 && i < fmEnd - 1 && /^cssclasses\s*:/.test(l));
    if (k < 0) {
      lines.splice(fmEnd - 1, 0, 'cssclasses: [' + cls + ']');
      fmEnd++;
      changed = true;
    } else {
      let last = k;
      while (last + 1 < fmEnd - 1 && (/^\s*-\s/.test(lines[last + 1]) || /^\s+\S/.test(lines[last + 1]))) last++;
      const blockText = lines.slice(k, last + 1).join('\n');
      if (!new RegExp('(^|[^\\w-])' + cls + '($|[^\\w-])').test(blockText)) {
        const val = lines[k].replace(/^cssclasses\s*:\s*/, '').trim();
        if (/^\[.*\]$/.test(val)) lines[k] = lines[k].replace(/\]\s*$/, (val === '[]' ? '' : ', ') + cls + ']');
        else if (val) lines[k] = 'cssclasses: [' + val + ', ' + cls + ']';
        else {
          const prev = lines.slice(k + 1, last + 1).map((l) => /^(\s*)-\s/.exec(l)).filter(Boolean).pop();
          lines.splice(last + 1, 0, (prev ? prev[1] : '  ') + '- ' + cls);
        }
        changed = true;
      }
    }
  }
  const fenceRe = new RegExp('^```' + blockName + '\\s*$');
  if (!lines.some((l) => fenceRe.test(l))) {
    // só ancora no H1 se ele for a primeira linha do corpo; senão o bloco vai para o início do corpo
    let h1 = -1;
    for (let i = fmEnd; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      if (/^#\s+\S/.test(lines[i])) h1 = i;
      break;
    }
    if (h1 >= 0) {
      const block = ['', '```' + blockName, '```'];
      if (lines[h1 + 1] !== undefined && lines[h1 + 1].trim() !== '') block.push('');
      lines.splice(h1 + 1, 0, ...block);
    } else {
      lines.splice(fmEnd, 0, '```' + blockName, '```', '');
    }
    changed = true;
  }
  return changed ? lines.join(nl) : null;
}

function applyProjectPanel(content) { return applyPanel(content, 'central-project', 'central-project'); }
function applyTaskPanel(content) { return applyPanel(content, 'central-task', 'central-task'); }

// ---------- projetos: painel (code block "central-project") ----------
class ProjectPanel extends obsidian.MarkdownRenderChild {
  constructor(el, plugin, sourcePath) {
    super(el);
    this.plugin = plugin;
    this.sourcePath = sourcePath;
    this.token = 0;
    // não re-renderiza enquanto um campo do painel está com foco (edição de data etc.)
    this.refresh = obsidian.debounce(() => {
      if (this.dead) return;
      const a = document.activeElement;
      if (a && this.containerEl.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) { this.refresh(); return; }
      this.render();
    }, 300, true);
  }

  onload() {
    const app = this.plugin.app;
    const rel = (f) => f && (f.path === this.sourcePath || f.path.startsWith(TASKS_DIR) || f.path.startsWith(EVENTS_DIR) || f.path.startsWith(PROJECTS_DIR) || f.path.startsWith(CONCESSOES_DIR));
    // Live Preview: evita que o clique mova o cursor do CM6 para dentro do bloco
    this.registerDomEvent(this.containerEl, 'mousedown', (e) => e.stopPropagation());
    this.registerEvent(app.metadataCache.on('changed', (f) => { if (rel(f)) this.refresh(); }));
    this.registerEvent(app.vault.on('create', (f) => { if (rel(f)) this.refresh(); }));
    this.registerEvent(app.vault.on('delete', (f) => { if (rel(f)) this.refresh(); }));
    this.registerEvent(app.vault.on('rename', (f, oldPath) => {
      if (oldPath === this.sourcePath) this.sourcePath = f.path;
      if (rel(f)) this.refresh();
    }));
    this.render();
  }

  onunload() {
    this.dead = true;
    if (this.refresh.cancel) this.refresh.cancel();
  }

  async render() {
    const plugin = this.plugin;
    const app = plugin.app;
    const file = app.vault.getAbstractFileByPath(this.sourcePath);
    if (!(file instanceof obsidian.TFile)) return;
    const tok = ++this.token;
    const content = await app.vault.cachedRead(file);
    if (tok !== this.token || this.dead) return;
    const cache = app.metadataCache.getFileCache(file) || {};
    const fm = cache.frontmatter || {};
    const items = classifyProjectItems(cache.listItems, cache.headings, content.split('\n'));
    const tasks = plugin.getLinkedTasks(file);
    const events = plugin.getAgendaItems(new Date(), moment().add(14, 'days').toDate(), { ignoreHidden: true })
      .filter((i) => i.projectFile && i.projectFile.path === file.path);
    const today = moment().format('YYYY-MM-DD');

    // progresso orientado a tarefas (as tarefas vivem em Tarefas/)
    const doneT = tasks.filter((t) => t.done);
    const impT = tasks.filter((t) => !t.done && t.imped);
    const openT = tasks.filter((t) => !t.done && !t.imped);
    const doingT = openT.filter((t) => t.st === 'Em andamento');
    const prog = taskProgress(tasks);
    const total = prog.total;
    const pct = total ? Math.round((prog.done / total) * 100) : 0;
    const openItems = items.filter((i) => !i.done);

    const root = this.prepareRoot();

    // cabeçalho
    const head = root.createDiv({ cls: 'central-card central-pp-head' });
    const status = normProjectStatus(fm.status);
    const sel = head.createEl('select', { cls: 'dropdown central-pp-status central-st-' + kindSlug(status) });
    for (const st of PROJECT_STATUSES) {
      const o = sel.createEl('option', { text: st, value: st });
      if (st === status) o.selected = true;
    }
    sel.addEventListener('change', async () => {
      await app.fileManager.processFrontMatter(file, (f) => { f.status = sel.value; });
      sel.blur();
    });
    const created = normDate(fm.created);
    if (created) head.createSpan({ cls: 'central-pp-meta', text: 'Criado em ' + created.split('-').reverse().join('/') });
    head.createSpan({ cls: 'central-pp-meta', text: 'Atualizado ' + moment(file.stat.mtime).fromNow() });
    const projPrazo = normDate(fm.prazo) || normDate(fm.due);
    if (status === 'Concluído' && tasks.some((t) => !t.done)) head.createSpan({ cls: 'central-badge is-maint', text: 'Em manutenção', attr: { title: 'Projeto concluído com tarefas em aberto' } });
    renderEtaChip(head, projectEta(tasks, today, { status, prazo: projPrazo }));
    const pz = head.createDiv({ cls: 'central-pp-prazo' });
    pz.createSpan({ cls: 'central-pp-meta', text: 'Prazo' });
    const pzi = pz.createEl('input', { type: 'date', attr: { 'aria-label': 'Prazo do projeto' } });
    pzi.value = projPrazo;
    pzi.addEventListener('change', async () => {
      const v = pzi.value;
      if (v && !(+v.slice(0, 4) >= 1900 && +v.slice(0, 4) <= 2100)) { pzi.value = projPrazo; return; }
      await app.fileManager.processFrontMatter(file, (f) => {
        if (v) f.prazo = v; else { delete f.prazo; delete f.due; }
      });
    });
    const notion = typeof fm.notion === 'string' ? fm.notion.trim() : '';
    if (/^https?:\/\//i.test(notion)) {
      const a = head.createEl('a', { cls: 'central-pp-notion', text: 'Notion', attr: { href: notion, target: '_blank', rel: 'noopener' } });
      a.setAttr('aria-label', 'Abrir no Notion');
    }
    head.createDiv({ cls: 'central-ag-spacer' });
    const btn = (label, fn) => {
      const b = head.createEl('button', { cls: 'central-small-btn', text: label });
      b.addEventListener('click', fn);
    };
    btn('+ Tarefa', () => new TaskModal(app, plugin, file).open());
    btn('+ Evento', () => plugin.openEventModal({ projectFile: file, date: today }));
    btn('Abrir no Trabalho', () => plugin.activateView());

    // progresso + tiles
    const top = root.createDiv({ cls: 'central-pp-top' });
    const ringCard = top.createDiv({ cls: 'central-card central-pp-ring' });
    this.renderRing(ringCard, pct);
    ringCard.createDiv({ cls: 'central-pp-ring-text', text: doneT.length + ' de ' + total });
    const tiles = top.createDiv({ cls: 'central-pp-tiles' });
    const tile = (label, n, color) => {
      const t = tiles.createDiv({ cls: 'central-card central-pp-tile central-c-' + color });
      t.createDiv({ cls: 'central-kpi-value', text: String(n) });
      t.createDiv({ cls: 'central-kpi-label', text: label });
    };
    tile('A fazer', openT.length, 'blue');
    tile('Em andamento', doingT.length, 'orange');
    tile('Impedimentos', impT.length, 'red');
    tile('Concluídas', doneT.length, 'green');

    // próximas tarefas e impedimentos
    const mid = root.createDiv({ cls: 'central-pp-cols' });
    const next = openT.slice().sort((a, b) => compareTasks(a, b, today));
    this.renderTaskList(mid.createDiv({ cls: 'central-card' }), 'Próximas tarefas', next, today, { empty: 'Nenhuma tarefa em aberto.', limit: 8, stateKey: 'showAllNext' });
    if (impT.length) {
      this.renderTaskList(mid.createDiv({ cls: 'central-card central-pp-imped' }), 'Impedimentos', impT.slice().sort((a, b) => compareTasks(a, b, today)), today, { lock: true });
    }

    // clientes (concessões): citados nas tarefas do projeto + vinculados à mão (frontmatter `clientes`)
    const pfm = (app.metadataCache.getFileCache(file) || {}).frontmatter || {};
    const linked = (Array.isArray(pfm.clientes) ? pfm.clientes : pfm.clientes ? [pfm.clientes] : []).map((x) => String(x).trim().replace(/^#/, '')).filter(Boolean);
    const tree = buildConcessaoTree(tasks, linked);
    {
      const ccard = root.createDiv({ cls: 'central-card' });
      const chead = ccard.createDiv({ cls: 'central-cc-head' });
      chead.createEl('h2', { text: 'Clientes' });
      const addBtn = chead.createEl('button', { cls: 'central-small-btn', text: '+ Cliente', attr: { 'aria-label': 'Vincular cliente ao projeto' } });
      addBtn.addEventListener('click', () => new ConcessaoPickModal(app, plugin, { allowNew: true, placeholder: 'Vincular qual cliente a ' + file.basename + '?' }, async (c) => {
        if (c === 'new') { new NewConcessaoModal(app, plugin).open(); return; }
        if (!c || !c.tag) return;
        await app.fileManager.processFrontMatter(file, (fm) => {
          const cur = Array.isArray(fm.clientes) ? fm.clientes : fm.clientes ? [fm.clientes] : [];
          if (!cur.includes(c.tag)) cur.push(c.tag);
          fm.clientes = cur;
        });
        new obsidian.Notice(c.label + ' vinculado a ' + file.basename + '.');
      }).open());
      const cbox = ccard.createDiv({ cls: 'central-pp-list' });
      if (!tree.length) cbox.createDiv({ cls: 'central-empty-text', text: 'Nenhum cliente. Use "+ Cliente" ou marque tarefas com a tag da concessão.' });
      const crow = (it, nested) => {
        const r = cbox.createDiv({ cls: 'central-pp-item central-cc-row is-openable' + (nested ? ' is-nested' : '') });
        r.createDiv({ cls: 'central-pp-itemtext', text: it.name });
        const cm = r.createDiv({ cls: 'central-task-meta' });
        cm.createSpan({ cls: 'central-pill central-p-normal', text: it.open + (it.open === 1 ? ' aberta' : ' abertas') });
        if (it.imped) cm.createSpan({ cls: 'central-pill central-p-urgente', text: it.imped + ' imped.' });
        if (it.manual) {
          const rm = cm.createEl('button', { cls: 'central-open-btn central-cc-unlink', attr: { 'aria-label': 'Desvincular do projeto', title: 'Desvincular do projeto' } });
          obsidian.setIcon(rm, 'x');
          rm.addEventListener('click', async (e) => {
            e.stopPropagation();
            await app.fileManager.processFrontMatter(file, (fm) => {
              const cur = Array.isArray(fm.clientes) ? fm.clientes : fm.clientes ? [fm.clientes] : [];
              const left = cur.filter((x) => String(x).trim().replace(/^#/, '') !== it.tag);
              if (left.length) fm.clientes = left; else delete fm.clientes;
            });
          });
        }
        r.addEventListener('click', () => plugin.openConcessao(it.tag, file));
      };
      for (const g of tree) {
        crow(g, false);
        for (const c of g.children) crow(c, true);
      }
    }

    // concluídas recentemente e agenda
    const bot = root.createDiv({ cls: 'central-pp-cols' });
    const recent = doneT.slice().sort((a, b) => b.mtime - a.mtime);
    this.renderTaskList(bot.createDiv({ cls: 'central-card' }), 'Concluídas recentemente', recent, today, { empty: 'Nenhuma tarefa concluída ainda.', limit: 5, stateKey: 'showAllDone' });
    const acard = bot.createDiv({ cls: 'central-card' });
    acard.createEl('h2', { text: 'Agenda' });
    const al = acard.createDiv({ cls: 'central-pp-list' });
    if (!events.length) al.createDiv({ cls: 'central-empty-text', text: 'Nenhum evento nos próximos 14 dias.' });
    for (const it of events) {
      const r = al.createDiv({ cls: 'central-pp-row' });
      r.createSpan({ cls: 'central-pp-date', text: moment(it.start).format('DD/MM') });
      renderItemChip(r, it, plugin, false);
    }

    // checklist que ainda existir na nota (nada se perde)
    if (openItems.length) {
      this.renderItems(root.createDiv({ cls: 'central-card' }), 'Checklist da nota', openItems, file, false);
    }
  }

  renderTaskList(card, title, list, today, opts) {
    card.createEl('h2', { text: title });
    const box = card.createDiv({ cls: 'central-pp-list' });
    if (!list.length) box.createDiv({ cls: 'central-empty-text', text: opts.empty || '' });
    const all = opts.limit && this[opts.stateKey];
    const shown = opts.limit && !all ? list.slice(0, opts.limit) : list;
    for (const t of shown) {
      const r = box.createDiv({ cls: 'central-pp-item' + (t.done ? ' is-done' : '') });
      const cb = r.createDiv({ cls: 'central-check', attr: { role: 'checkbox', 'aria-checked': String(t.done), title: t.done ? 'Reabrir' : 'Concluir' } });
      if (t.done) obsidian.setIcon(cb, 'check');
      cb.addEventListener('click', async () => {
        if (r.hasClass('is-busy')) return;
        r.addClass('is-busy');
        try {
          await this.plugin.app.fileManager.processFrontMatter(t.file, (f) => { setTaskStatus(f, isDoneStatus(f.status) ? 'Pendente' : 'Concluída'); });
        } catch (e) {
          new obsidian.Notice('Não foi possível atualizar a tarefa.');
        } finally {
          r.removeClass('is-busy');
        }
      });
      if (opts.lock) {
        const ic = r.createSpan({ cls: 'central-pp-lock' });
        obsidian.setIcon(ic, 'lock');
      }
      const body = r.createDiv({ cls: 'central-pp-itemtext' });
      const a = body.createEl('a', { cls: 'central-pp-tasktitle', text: t.title });
      a.addEventListener('click', (e) => { e.preventDefault(); this.plugin.openNote(t.file, e); });
      if (t.aguardando) body.createDiv({ cls: 'central-pp-aguardando', text: 'Aguardando: ' + t.aguardando });
      if (t.servidor) body.createDiv({ cls: 'central-pp-aguardando', text: 'Servidor: ' + t.servidor });
      const meta = r.createDiv({ cls: 'central-task-meta' });
      renderTagChips(meta, t.tags);
      meta.createSpan({ cls: 'central-pill central-p-' + t.priority, text: PRIORITY_LABEL[t.priority] });
      if (t.due && !t.done) {
        const d = meta.createSpan({ cls: 'central-due', text: dueLabel(t.due, today) });
        if (t.due < today) d.addClass('is-overdue');
        else if (t.due === today) d.addClass('is-today');
      }
      makeRowOpenable(r, meta, (e) => this.plugin.openNote(t.file, e));
    }
    if (opts.limit && list.length > opts.limit) {
      const tg = card.createDiv({ cls: 'central-toggle' });
      tg.createSpan({ text: all ? 'ver menos' : 'ver todas (' + list.length + ')' });
      tg.addEventListener('click', () => { this[opts.stateKey] = !all; this.render(); });
    }
  }

  // um Component por render: libera os filhos do MarkdownRenderer do render anterior
  prepareRoot() {
    if (this.rc) this.removeChild(this.rc);
    this.rc = new obsidian.Component();
    this.addChild(this.rc);
    const root = this.containerEl;
    root.empty();
    root.addClass('central-view');
    root.addClass('central-pp');
    return root;
  }

  renderRing(parent, pct) {
    const NS = 'http://www.w3.org/2000/svg';
    const wrap = parent.createDiv({ cls: 'central-pp-ring-svg' });
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('width', '104');
    svg.setAttribute('height', '104');
    const R = 42;
    const C = 2 * Math.PI * R;
    const mk = (cls, extra) => {
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', '50'); c.setAttribute('cy', '50'); c.setAttribute('r', String(R));
      c.setAttribute('fill', 'none'); c.setAttribute('stroke-width', '10');
      c.setAttribute('class', cls);
      for (const k of Object.keys(extra || {})) c.setAttribute(k, extra[k]);
      svg.appendChild(c);
    };
    mk('central-pp-ring-track');
    mk('central-pp-ring-bar', {
      'stroke-linecap': 'round', 'stroke-dasharray': String(C), 'stroke-dashoffset': String(C * (1 - pct / 100)), transform: 'rotate(-90 50 50)',
    });
    wrap.appendChild(svg);
    wrap.createDiv({ cls: 'central-pp-ring-pct', text: pct + '%' });
  }

  renderItems(card, title, list, file, lock, emptyText) {
    card.createEl('h2', { text: title });
    const box = card.createDiv({ cls: 'central-pp-list' });
    if (!list.length) box.createDiv({ cls: 'central-empty-text', text: emptyText || '' });
    for (const it of list) {
      const r = box.createDiv({ cls: 'central-pp-item' });
      const cb = r.createDiv({ cls: 'central-check', attr: { role: 'checkbox', 'aria-checked': 'false', title: 'Concluir' } });
      cb.addEventListener('click', async () => {
        if (r.hasClass('is-busy')) return;
        r.addClass('is-busy');
        const ok = await this.plugin.toggleProjectItem(file, it.line, it.raw);
        if (!ok) r.removeClass('is-busy');
      });
      if (lock || it.imped) {
        const ic = r.createSpan({ cls: 'central-pp-lock' });
        obsidian.setIcon(ic, 'lock');
      }
      const txt = r.createDiv({ cls: 'central-pp-itemtext' });
      const pr = obsidian.MarkdownRenderer.render(this.plugin.app, escapeBlockMarkers(it.text), txt, this.sourcePath, this.rc);
      if (pr && pr.catch) pr.catch(() => { txt.empty(); txt.setText(it.text); });
    }
  }
}

function kindSlug(status) {
  return status === 'Em andamento' ? 'andamento' : status === 'Concluído' ? 'concluido' : status === 'Pausado' ? 'pausado' : 'planejado';
}

// ---------- tarefas: painel (code block "central-task") ----------
const TASK_AREAS = ['Pessoal', 'Trabalho', 'Saúde', 'Casa', 'Finanças'];

class TaskPanel extends ProjectPanel {
  async render() {
    const plugin = this.plugin;
    const app = plugin.app;
    const file = app.vault.getAbstractFileByPath(this.sourcePath);
    if (!(file instanceof obsidian.TFile)) return;
    const tok = ++this.token;
    const content = await app.vault.cachedRead(file);
    if (tok !== this.token || this.dead) return;
    const cache = app.metadataCache.getFileCache(file) || {};
    const fm = cache.frontmatter || {};
    const items = classifyProjectItems(cache.listItems, cache.headings, content.split('\n'));
    const today = moment().format('YYYY-MM-DD');
    const done = isDoneStatus(fm.status);
    const status = normTaskStatus(fm.status);
    const due = normDate(fm.due);
    const link = linkTarget(fm.project);
    const pf = link ? app.metadataCache.getFirstLinkpathDest(link, file.path) : null;
    const set = (fn) => app.fileManager.processFrontMatter(file, fn);
    const root = this.prepareRoot();

    // cabeçalho: concluir, status, prioridade, hoje
    const head = root.createDiv({ cls: 'central-card central-pp-head' + (done ? ' is-done' : '') });
    const big = head.createDiv({ cls: 'central-check central-tp-bigcheck', attr: { role: 'checkbox', 'aria-checked': String(done), title: done ? 'Reabrir' : 'Concluir' } });
    if (done) obsidian.setIcon(big, 'check');
    big.addEventListener('click', () => set((f) => { setTaskStatus(f, isDoneStatus(f.status) ? 'Pendente' : 'Concluída'); }));
    const seg = head.createDiv({ cls: 'central-tabs' });
    for (const st of ['Pendente', 'Em andamento', 'Impedimento', 'Concluída']) {
      const b = seg.createEl('button', { cls: 'central-tab' + (st === 'Impedimento' ? ' is-imped' : ''), text: st });
      if (st === status) b.addClass('is-active');
      b.addEventListener('click', () => set((f) => { setTaskStatus(f, st); }));
    }
    const prio = normPriority(fm.priority);
    const ps = head.createEl('select', { cls: 'dropdown central-pp-status central-pill central-p-' + prio });
    for (const k of ['baixa', 'normal', 'alta', 'urgente']) {
      const o = ps.createEl('option', { text: PRIORITY_LABEL[k], value: PRIORITY_LABEL[k] });
      if (k === prio) o.selected = true;
    }
    ps.addEventListener('change', () => {
      ps.className = 'dropdown central-pp-status central-pill central-p-' + normPriority(ps.value);
      set((f) => { f.priority = ps.value; });
      ps.blur();
    });
    const isToday = isTodayFlag(fm.today, today);
    const star = head.createEl('button', { cls: 'central-small-btn central-tp-star' + (isToday ? ' is-on' : ''), attr: { 'aria-pressed': String(isToday) } });
    const sic = star.createSpan({ cls: 'central-tp-staricon' });
    obsidian.setIcon(sic, 'star');
    star.createSpan({ text: 'Hoje' });
    star.addEventListener('click', () => set((f) => {
      const d = moment().format('YYYY-MM-DD');
      f.today = isTodayFlag(f.today, d) ? false : d;
    }));

    // concessão e servidor da tarefa
    const ctags = taskTags(fm).filter((x) => x.startsWith('concessao/'));
    const srv = fm.servidor != null ? String(fm.servidor).trim() : '';
    if (ctags.length || srv) {
      const ci = root.createDiv({ cls: 'central-card central-tp-conc' });
      for (const ct of ctags) {
        const c = ci.createSpan({ cls: 'central-proj-chip is-link', text: tagLabel(ct), attr: { title: 'Abrir a página da concessão' } });
        c.addEventListener('click', () => plugin.openConcessao(ct, pf));
      }
      if (srv) ci.createSpan({ cls: 'central-pp-aguardando', text: 'Servidor: ' + srv });
    }

    // campos
    const fields = root.createDiv({ cls: 'central-card central-tp-fields' });
    const field = (label) => {
      const d = fields.createDiv({ cls: 'central-tp-field' });
      d.createEl('label', { text: label });
      return d.createDiv({ cls: 'central-tp-fieldbody' });
    };
    const fDue = field('Prazo');
    const di = fDue.createEl('input', { type: 'date' });
    di.value = due;
    // grava só ao sair do campo / Enter, e ignora anos fora de 1900-2100 (digitação parcial)
    let dirty = false;
    let lastCommitted = due;
    let timer = null;
    const validDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && +v.slice(0, 4) >= 1900 && +v.slice(0, 4) <= 2100;
    const commit = () => {
      window.clearTimeout(timer);
      if (!dirty) return;
      dirty = false;
      const v = di.value;
      if (v && !validDate(v)) { di.value = lastCommitted; return; }
      if (v === lastCommitted) return;
      lastCommitted = v;
      set((f) => { f.due = v || null; });
    };
    di.addEventListener('input', () => { dirty = true; });
    di.addEventListener('change', () => {
      dirty = true;
      // data completa e válida: grava após uma pausa, sem esperar o blur
      if (validDate(di.value)) { window.clearTimeout(timer); timer = window.setTimeout(commit, 800); }
    });
    di.addEventListener('blur', commit);
    di.addEventListener('keydown', (e) => { if (e.key === 'Enter') { commit(); di.blur(); } });
    if (due && !done) {
      const diff = moment(due, 'YYYY-MM-DD').startOf('day').diff(moment().startOf('day'), 'days');
      let txt = '';
      let cls = 'central-b-blue';
      if (diff < 0) { txt = 'atrasada há ' + -diff + (diff === -1 ? ' dia' : ' dias'); cls = 'central-b-red'; }
      else if (diff === 0) { txt = 'hoje'; cls = 'central-b-orange'; }
      else if (diff === 1) txt = 'amanhã';
      else txt = 'em ' + diff + ' dias';
      fDue.createSpan({ cls: 'central-badge ' + cls, text: txt });
    }

    const fProj = field('Projeto');
    const projects = vaultNotes(app).filter((f) => {
      if (!f.path.startsWith(PROJECTS_DIR)) return false;
      const pfm = app.metadataCache.getFileCache(f)?.frontmatter;
      return pfm && String(pfm.type || '').toLowerCase() === 'project';
    }).sort((a, b) => a.basename.localeCompare(b.basename));
    const psel = fProj.createEl('select', { cls: 'dropdown' });
    psel.createEl('option', { text: 'Nenhum', value: '' });
    for (const p of projects) {
      const o = psel.createEl('option', { text: p.basename, value: p.path });
      if (pf && p.path === pf.path) o.selected = true;
    }
    psel.addEventListener('change', () => {
      const p = projects.find((x) => x.path === psel.value);
      set((f) => { f.project = p ? '[[' + p.path.replace(/\.md$/, '') + '|' + p.basename + ']]' : null; });
      psel.blur();
    });
    if (pf) {
      const chip = fProj.createSpan({ cls: 'central-proj-chip is-link', text: 'Abrir' });
      chip.addEventListener('click', (e) => plugin.openNote(pf, e));
    }

    const fArea = field('Área');
    const area = fm.area == null ? '' : String(fm.area);
    const asel = fArea.createEl('select', { cls: 'dropdown' });
    asel.createEl('option', { text: '(nenhuma)', value: '' });
    for (const a of (area && !TASK_AREAS.includes(area) ? TASK_AREAS.concat([area]) : TASK_AREAS)) {
      const o = asel.createEl('option', { text: a, value: a });
      if (a === area) o.selected = true;
    }
    asel.addEventListener('change', () => { set((f) => { f.area = asel.value || null; }); asel.blur(); });

    if (status === 'Impedimento') {
      const ag = field('Aguardando').createEl('input', { type: 'text', attr: { placeholder: 'Quem ou o quê?' } });
      ag.value = fm.aguardando == null ? '' : String(fm.aguardando);
      let committedAg = ag.value.trim();
      const commitAg = () => {
        const v = ag.value.trim();
        if (v === committedAg) return;
        committedAg = v;
        set((f) => { f.aguardando = v || null; });
      };
      ag.addEventListener('blur', commitAg);
      ag.addEventListener('keydown', (e) => { if (e.key === 'Enter') { commitAg(); ag.blur(); } });
    }

    const created = normDate(fm.created);
    field('Criada').createSpan({ text: created ? created.split('-').reverse().join('/') : '—' });
    field('Atualizada').createSpan({ text: moment(file.stat.mtime).fromNow() });
    const notion = typeof fm.notion === 'string' ? fm.notion.trim() : '';
    if (/^https?:\/\//i.test(notion)) {
      field('Notion').createEl('a', { cls: 'central-pp-notion', text: 'Abrir no Notion', attr: { href: notion, target: '_blank', rel: 'noopener' } });
    }

    // checklist + agenda
    const cols = root.createDiv({ cls: 'central-pp-cols' });
    const card = cols.createDiv({ cls: 'central-card' });
    const open = items.filter((i) => !i.done);
    this.renderItems(card, 'Próxima ação', open, file, false, items.length ? 'Tudo concluído.' : 'Nenhum item ainda.');
    if (items.length) {
      const doneN = items.length - open.length;
      const wrap = card.createDiv({ cls: 'central-tp-progress' });
      const bar = wrap.createDiv({ cls: 'central-bar' });
      bar.createDiv({ cls: 'central-bar-fill' }).style.width = Math.round((doneN / items.length) * 100) + '%';
      wrap.createDiv({ cls: 'central-project-count', text: doneN + ' de ' + items.length });
      const list = card.querySelector('.central-pp-list');
      card.insertBefore(wrap, list);
    }
    const addBtn = card.createEl('button', { cls: 'central-small-btn', text: '+ Item' });
    addBtn.addEventListener('click', () => new PromptModal(app, 'Novo item', 'Descreva o item', (text) => plugin.addProjectAction(file, text, TASK_SECTIONS)).open());

    const acard = cols.createDiv({ cls: 'central-card' });
    acard.createEl('h2', { text: 'Agenda do projeto (7 dias)' });
    const al = acard.createDiv({ cls: 'central-pp-list' });
    const events = pf
      ? plugin.getAgendaItems(new Date(), moment().add(7, 'days').toDate(), { ignoreHidden: true }).filter((i) => i.projectFile && i.projectFile.path === pf.path)
      : [];
    if (!events.length) al.createDiv({ cls: 'central-empty-text', text: pf ? 'Nenhum evento nos próximos 7 dias.' : 'Vincule um projeto para ver a agenda.' });
    for (const it of events) {
      const r = al.createDiv({ cls: 'central-pp-row' });
      r.createSpan({ cls: 'central-pp-date', text: moment(it.start).format('DD/MM') });
      renderItemChip(r, it, plugin, false);
    }
    const evBtn = acard.createEl('button', { cls: 'central-small-btn', text: '+ Evento' });
    evBtn.addEventListener('click', () => plugin.openEventModal({ projectFile: pf || undefined, date: due || today }));

    const foot = root.createDiv({ cls: 'central-tp-foot' });
    if (pf) {
      const b = foot.createEl('button', { cls: 'central-small-btn', text: 'Abrir projeto' });
      b.addEventListener('click', (e) => plugin.openNote(pf, e));
    }
    const c = foot.createEl('button', { cls: 'central-small-btn', text: 'Abrir no Trabalho' });
    c.addEventListener('click', () => plugin.activateView());
  }
}

// ---------- concessões: painel (code block "central-concessao") ----------
class ConcessaoPanel extends ProjectPanel {
  onunload() {
    super.onunload();
    if (this.reveals) this.reveals.forEach((f) => f());
  }

  async render() {
    const plugin = this.plugin;
    const app = plugin.app;
    const file = app.vault.getAbstractFileByPath(this.sourcePath);
    if (!(file instanceof obsidian.TFile)) return;
    const tok = ++this.token;
    if (this.reveals) this.reveals.forEach((f) => f());
    this.reveals = [];
    const fm = (app.metadataCache.getFileCache(file) || {}).frontmatter || {};
    if (tok !== this.token || this.dead) return;
    const tag = String(fm.tag == null ? '' : fm.tag).trim().replace(/^#/, '');
    const info = concessaoInfer(tag);
    const today = moment().format('YYYY-MM-DD');
    const root = this.prepareRoot();
    if (!info) {
      root.createDiv({ cls: 'central-card' }).createDiv({ cls: 'central-empty-text', text: 'Defina a propriedade "tag" (ex.: concessao/grupo) para ver os dados desta concessão.' });
      return;
    }
    const tasks = plugin.getConcessaoTasks(tag);
    const servers = normServers(fm.servidores);
    const detalhes = normDetalhes(fm.detalhes);
    const counts = concessaoCounts(tasks, tag);

    // contexto: projeto de onde o usuário veio (vale por 60 s e só para esta página)
    if (this.projFilter === undefined) {
      const c = lastProjectContext;
      this.projFilter = c && c.page === file.path && Date.now() - c.at < 60000 ? c.project : '';
      this.ctxName = c && c.page === file.path ? c.name : '';
    }
    const projects = new Map();
    for (const t of tasks) if (t.projectFile) projects.set(t.projectFile.path, t.projectFile.basename);
    if (this.projFilter && !projects.has(this.projFilter)) projects.set(this.projFilter, this.ctxName || this.projFilter.split('/').pop().replace(/\.md$/, ''));
    const filterFile = this.projFilter ? app.vault.getAbstractFileByPath(this.projFilter) : null;
    const shown = this.projFilter ? tasks.filter((t) => t.projectFile && t.projectFile.path === this.projFilter) : tasks;

    // cabeçalho
    const head = root.createDiv({ cls: 'central-card central-pp-head' });
    head.createSpan({ cls: 'central-tag-chip is-concessao', text: tagLabel(tag), attr: { title: '#' + tag } });
    if (info.groupTag) {
      const gf = plugin.findConcessaoPage(info.groupTag);
      const g = head.createSpan({ cls: 'central-proj-chip' + (gf ? ' is-link' : ''), text: info.grupo });
      if (gf) g.addEventListener('click', (e) => plugin.openNote(gf, e));
    }
    head.createSpan({ cls: 'central-pill central-p-normal', text: counts.open + (counts.open === 1 ? ' aberta' : ' abertas') });
    if (counts.imped) head.createSpan({ cls: 'central-pill central-p-urgente', text: counts.imped + (counts.imped === 1 ? ' impedimento' : ' impedimentos') });
    head.createDiv({ cls: 'central-ag-spacer' });
    const hb = head.createEl('button', { cls: 'central-small-btn', text: '+ Tarefa' });
    hb.addEventListener('click', () => new TaskModal(app, plugin, filterFile instanceof obsidian.TFile ? filterFile : null, { tags: [tag] }).open());

    // detalhes + servidores
    const cols = root.createDiv({ cls: 'central-pp-cols' });
    const dcard = cols.createDiv({ cls: 'central-card' });
    dcard.createEl('h2', { text: 'Detalhes' });
    const saveD = (arr) => app.fileManager.processFrontMatter(file, (f) => { f.detalhes = arr; });
    const dbox = dcard.createDiv({ cls: 'central-pp-list' });
    if (!detalhes.length) dbox.createDiv({ cls: 'central-empty-text', text: 'Nada salvo ainda. Ex.: VPN = FortiClient; Contato = nome.' });
    detalhes.forEach((d, i) => {
      const row = dbox.createDiv({ cls: 'central-cc-kv' });
      const k = row.createEl('input', { type: 'text', cls: 'central-cc-key', attr: { placeholder: 'Chave' } });
      k.value = d.chave;
      const v = row.createEl('input', { type: 'text', cls: 'central-cc-val', attr: { placeholder: 'Valor' } });
      v.value = d.valor;
      const commit = () => {
        if (k.value.trim() === d.chave && v.value.trim() === d.valor) return;
        saveD(setListItem(detalhes, i, { chave: k.value.trim(), valor: v.value.trim() }));
      };
      k.addEventListener('change', commit);
      v.addEventListener('change', commit);
      const del = row.createEl('button', { cls: 'central-open-btn', attr: { 'aria-label': 'Remover', title: 'Remover' } });
      obsidian.setIcon(del, 'trash');
      del.addEventListener('click', () => saveD(removeListItem(detalhes, i)));
    });
    const addD = dcard.createEl('button', { cls: 'central-small-btn', text: '+ Detalhe' });
    addD.addEventListener('click', () => saveD(detalhes.concat([{ chave: '', valor: '' }])));

    const scard = cols.createDiv({ cls: 'central-card' });
    scard.createEl('h2', { text: 'Servidores' });
    const sbox = scard.createDiv({ cls: 'central-pp-list' });
    if (!servers.length) sbox.createDiv({ cls: 'central-empty-text', text: 'Nenhum servidor cadastrado.' });
    servers.forEach((s, i) => {
      const imps = serverImpediments(tasks, tag, s.nome);
      const row = sbox.createDiv({ cls: 'central-cc-server' + (imps.length ? ' has-imped' : '') });
      const top = row.createDiv({ cls: 'central-cc-server-top' });
      top.createSpan({ cls: 'central-cc-sname', text: s.nome || '(sem nome)' });
      top.createDiv({ cls: 'central-ag-spacer' });
      const ed = top.createEl('button', { cls: 'central-open-btn', attr: { 'aria-label': 'Editar', title: 'Editar' } });
      obsidian.setIcon(ed, 'pencil');
      ed.addEventListener('click', () => new ServerModal(app, file, i, s).open());
      const rm = top.createEl('button', { cls: 'central-open-btn', attr: { 'aria-label': 'Remover', title: 'Remover' } });
      obsidian.setIcon(rm, 'trash');
      let armed = false;
      rm.addEventListener('click', () => {
        if (!armed) { armed = true; rm.addClass('is-armed'); rm.setAttr('title', 'Clique de novo para confirmar'); window.setTimeout(() => { armed = false; rm.removeClass('is-armed'); }, 3000); return; }
        app.fileManager.processFrontMatter(file, (f) => { f.servidores = removeListItem(normServers(f.servidores), i); });
      });
      // IP / usuário / senha: copiar sem exibir o valor no aviso; senha mascarada com olho (re-mascara em 20 s)
      const fieldRow = (label, value, secret) => {
        if (!value) return;
        const fr = row.createDiv({ cls: 'central-cc-field' });
        fr.createSpan({ cls: 'central-cc-flabel', text: label });
        const val = fr.createEl('code', { cls: 'central-cc-ftext', text: secret ? '••••••••' : value });
        if (secret) {
          let shown = false;
          let timer = null;
          const eye = fr.createEl('button', { cls: 'central-open-btn', attr: { 'aria-label': 'Mostrar senha', title: 'Mostrar senha' } });
          obsidian.setIcon(eye, 'eye');
          const mask = () => {
            shown = false;
            window.clearTimeout(timer);
            val.setText('••••••••');
            eye.empty();
            obsidian.setIcon(eye, 'eye');
            eye.setAttr('aria-label', 'Mostrar senha');
          };
          this.reveals.push(() => window.clearTimeout(timer));
          eye.addEventListener('click', () => {
            if (shown) { mask(); return; }
            shown = true;
            val.setText(value);
            eye.empty();
            obsidian.setIcon(eye, 'eye-off');
            eye.setAttr('aria-label', 'Ocultar senha');
            timer = window.setTimeout(mask, 20000);
          });
        }
        const cp = fr.createEl('button', { cls: 'central-open-btn', attr: { 'aria-label': 'Copiar ' + label, title: 'Copiar ' + label } });
        obsidian.setIcon(cp, 'copy');
        cp.addEventListener('click', async () => { new obsidian.Notice((await copyText(value)) ? 'Copiado' : 'Não foi possível copiar.'); });
      };
      fieldRow('IP', s.ip, false);
      fieldRow('Usuário', s.usuario, false);
      fieldRow('Senha', s.senha, true);
      for (const t of imps) {
        const line = row.createDiv({ cls: 'central-cc-imp' });
        line.createSpan({ cls: 'central-pill central-p-urgente', text: 'Impedimento' });
        const a = line.createEl('a', { cls: 'central-pp-tasktitle', text: t.title });
        a.addEventListener('click', (e) => { e.preventDefault(); plugin.openNote(t.file, e); });
        if (t.aguardando) line.createSpan({ cls: 'central-pp-aguardando', text: 'Aguardando: ' + t.aguardando });
      }
      const mk = row.createEl('button', { cls: 'central-small-btn', text: 'Marcar impedimento' });
      mk.addEventListener('click', () => new TaskModal(app, plugin, filterFile instanceof obsidian.TFile ? filterFile : null, {
        title: 'Impedimento ' + s.nome + ' — ' + file.basename, priority: 'Alta', status: 'Impedimento', tags: [tag], servidor: s.nome,
      }).open());
    });
    const addS = scard.createEl('button', { cls: 'central-small-btn', text: '+ Servidor' });
    addS.addEventListener('click', () => new ServerModal(app, file, -1, null).open());

    // página de grupo: concessionárias filhas
    if (info.isGroup) {
      const kids = new Map();
      for (const t of tasks) for (const x of t.tags || []) {
        const p = concessaoParts(x);
        if (p.length > 1 && tagIsUnder(x, tag)) kids.set('concessao/' + p[0] + '/' + p[1], tagLabel('concessao/' + p[0] + '/' + p[1]).split(' · ').pop());
      }
      const pages = plugin.concessaoPages();
      for (const [ptag] of pages) {
        const p = concessaoParts(ptag);
        if (p.length === 2 && tagIsUnder(ptag, tag)) kids.set(ptag, tagLabel(ptag).split(' · ').pop());
      }
      const kcard = root.createDiv({ cls: 'central-card' });
      kcard.createEl('h2', { text: 'Concessionárias' });
      const kbox = kcard.createDiv({ cls: 'central-pp-list' });
      if (!kids.size) kbox.createDiv({ cls: 'central-empty-text', text: 'Nenhuma concessionária ainda.' });
      for (const [ktag, kname] of Array.from(kids).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))) {
        const c = concessaoCounts(tasks, ktag);
        const page = pages.get(ktag);
        const r = kbox.createDiv({ cls: 'central-pp-item central-cc-row' + (page ? ' is-openable' : '') });
        r.createDiv({ cls: 'central-pp-itemtext', text: kname });
        const meta = r.createDiv({ cls: 'central-task-meta' });
        meta.createSpan({ cls: 'central-pill central-p-normal', text: c.open + (c.open === 1 ? ' aberta' : ' abertas') });
        if (c.imped) meta.createSpan({ cls: 'central-pill central-p-urgente', text: c.imped + ' imped.' });
        if (page) r.addEventListener('click', () => plugin.openNote(page));
        else {
          const b = meta.createEl('button', { cls: 'central-small-btn', text: 'Criar página' });
          b.addEventListener('click', () => plugin.openConcessao(ktag, null));
        }
      }
    }

    // tarefas (filtro por projeto)
    const tcard = root.createDiv({ cls: 'central-card' });
    tcard.createEl('h2', { text: 'Tarefas' });
    const chips = tcard.createDiv({ cls: 'central-tabs' });
    const chip = (label, path) => {
      const b = chips.createEl('button', { cls: 'central-tab' + ((this.projFilter || '') === path ? ' is-active' : ''), text: label });
      b.addEventListener('click', () => { this.projFilter = path; this.render(); });
    };
    chip('Todos', '');
    for (const [p, n] of Array.from(projects).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))) chip(n, p);
    const sorter = (a, b) => compareTasks(a, b, today);
    const openT = shown.filter((t) => !t.done && !t.imped).sort(sorter);
    const impT = shown.filter((t) => !t.done && t.imped).sort(sorter);
    const doneT = shown.filter((t) => t.done).sort((a, b) => b.mtime - a.mtime);
    const lists = root.createDiv({ cls: 'central-pp-cols' });
    this.renderTaskList(lists.createDiv({ cls: 'central-card' }), 'Em aberto', openT, today, { empty: 'Nenhuma tarefa em aberto.', limit: 8, stateKey: 'showAllOpen' });
    if (impT.length) this.renderTaskList(lists.createDiv({ cls: 'central-card central-pp-imped' }), 'Impedimentos', impT, today, { lock: true });
    this.renderTaskList(lists.createDiv({ cls: 'central-card' }), 'Concluídas', doneT, today, { empty: 'Nenhuma tarefa concluída.', limit: 5, stateKey: 'showAllDoneC' });
  }
}

class ServerModal extends obsidian.Modal {
  constructor(app, file, index, server) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.file = file;
    this.index = index;
    this.data = { nome: server ? server.nome : '', ip: server ? server.ip : '', usuario: server ? server.usuario || '' : '', senha: server ? server.senha || '' : '' };
  }

  onOpen() {
    const d = this.data;
    const el = this.contentEl;
    el.empty();
    this.titleEl.setText(this.index >= 0 ? 'Editar servidor' : 'Novo servidor');
    new obsidian.Setting(el).setName('Nome').addText((t) => {
      t.setValue(d.nome).onChange((v) => { d.nome = v; });
      t.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) this.save(); });
      window.setTimeout(() => t.inputEl.focus(), 50);
    });
    new obsidian.Setting(el).setName('IP').addText((t) => {
      t.setValue(d.ip).onChange((v) => { d.ip = v; });
      t.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) this.save(); });
    });
    new obsidian.Setting(el).setName('Usuário').addText((t) => {
      t.setValue(d.usuario).onChange((v) => { d.usuario = v; });
      t.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) this.save(); });
    });
    let pwInput = null;
    const pw = new obsidian.Setting(el).setName('Senha').addText((t) => {
      pwInput = t.inputEl;
      t.inputEl.type = 'password';
      t.inputEl.autocomplete = 'off';
      t.setValue(d.senha).onChange((v) => { d.senha = v; });
      t.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) this.save(); });
    });
    pw.addExtraButton((b) => {
      b.setIcon('eye').setTooltip('Mostrar senha').onClick(() => {
        const show = pwInput.type === 'password';
        pwInput.type = show ? 'text' : 'password';
        b.setIcon(show ? 'eye-off' : 'eye').setTooltip(show ? 'Ocultar senha' : 'Mostrar senha');
      });
    });
    el.createEl('p', { cls: 'setting-item-description', text: 'Fica no seu vault e na sua sincronização, em texto puro.' });
    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Salvar').setCta().onClick(() => this.save()))
      .addButton((b) => b.setButtonText('Cancelar').onClick(() => this.close()));
  }

  async save() {
    if (this.busy) return;
    const nome = this.data.nome.trim();
    if (!nome) { new obsidian.Notice('Informe o nome do servidor.'); return; }
    this.busy = true;
    try {
      await this.app.fileManager.processFrontMatter(this.file, (f) => {
        f.servidores = setListItem(normServers(f.servidores), this.index, { nome, ip: this.data.ip.trim(), usuario: this.data.usuario.trim(), senha: this.data.senha });
      });
      this.close();
    } catch (e) {
      new obsidian.Notice('Não foi possível salvar o servidor.');
    }
    this.busy = false;
  }

  onClose() { this.contentEl.empty(); }
}

class NewConcessaoModal extends obsidian.Modal {
  constructor(app, plugin) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.plugin = plugin;
    this.data = { name: '', tag: '' };
  }

  onOpen() {
    const d = this.data;
    const el = this.contentEl;
    el.empty();
    this.titleEl.setText('Nova concessão');
    new obsidian.Setting(el).setName('Nome').addText((t) => {
      t.setValue(d.name).onChange((v) => { d.name = v; });
      window.setTimeout(() => t.inputEl.focus(), 50);
    });
    new obsidian.Setting(el).setName('Tag').setDesc('Ex.: concessao/grupo/rodovia-x. Vazio = concessao/<nome>.').addText((t) => t.setValue(d.tag).onChange((v) => { d.tag = v; }));
    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Criar').setCta().onClick(() => this.save()))
      .addButton((b) => b.setButtonText('Cancelar').onClick(() => this.close()));
  }

  async save() {
    if (this.busy) return;
    const name = sanitizeName(this.data.name);
    let tag = this.data.tag.trim().replace(/^#/, '');
    if (!tag) tag = 'concessao/' + slugify(name);
    if (!name || !/^concessao\/[\w-]+(\/[\w-]+)*$/.test(tag)) { new obsidian.Notice('Informe um nome e uma tag válida (concessao/...).'); return; }
    this.busy = true;
    const f = await this.plugin.ensureConcessaoPage(tag, name);
    this.busy = false;
    if (f) { this.close(); this.plugin.openNote(f); }
  }

  onClose() { this.contentEl.empty(); }
}

// Escolhe uma página de concessão (type: concessao). Itens extras: "+ Nova concessão" / "Sem concessão".
class ConcessaoPickModal extends (obsidian.FuzzySuggestModal || obsidian.Modal) {
  constructor(app, plugin, opts, onPick) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.plugin = plugin;
    this.opts = opts || {};
    this.onPick = onPick;
    this.picked = false;
    this.setPlaceholder(this.opts.placeholder || 'Concessão…');
  }
  getItems() {
    const list = vaultNotes(this.app).map((file) => {
      const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter;
      if (!fm || fm.type !== 'concessao') return null;
      const tag = String(fm.tag || '').replace(/^#/, '');
      const grupo = fm.grupo ? String(fm.grupo) : '';
      const label = grupo && grupo !== file.basename ? grupo + ' · ' + file.basename : file.basename;
      return { file, tag, label, servidores: Array.isArray(fm.servidores) ? fm.servidores.filter((x) => x && x.nome) : [] };
    }).filter(Boolean).sort((a, b) => a.label.localeCompare(b.label));
    if (this.opts.allowNew) list.push({ special: 'new', label: '+ Nova concessão' });
    if (this.opts.allowNone) list.unshift({ special: 'none', label: '(sem concessão)' });
    return list;
  }
  getItemText(i) { return i.label; }
  onChooseItem(i) { this.picked = true; this.onPick(i.special === 'new' ? 'new' : i.special === 'none' ? null : i); }
}

class ServerPickModal extends (obsidian.FuzzySuggestModal || obsidian.Modal) {
  constructor(app, servers, onPick) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.servers = servers;
    this.onPick = onPick;
    this.setPlaceholder('Servidor (opcional)…');
  }
  getItems() { return [{ none: true, label: '(sem servidor)' }].concat(this.servers.map((s) => ({ s, label: s.nome + (s.ip ? '  ' + s.ip : '') }))); }
  getItemText(i) { return i.label; }
  onChooseItem(i) { this.onPick(i.none ? null : i.s); }
}

class TaskModal extends obsidian.Modal {
  constructor(app, plugin, projectFile, pre) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.plugin = plugin;
    this.projectFile = projectFile;
    this.pre = pre || {};
    this.data = { title: this.pre.title || '', priority: this.pre.priority || 'Normal', due: '', status: this.pre.status || 'Pendente', aguardando: '' };
  }

  onOpen() {
    const d = this.data;
    const el = this.contentEl;
    el.empty();
    this.titleEl.setText('Nova tarefa');
    new obsidian.Setting(el).setName('Título').addText((t) => {
      t.setValue(d.title).onChange((v) => { d.title = v; });
      t.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) this.save(); });
      window.setTimeout(() => t.inputEl.focus(), 50);
    });
    new obsidian.Setting(el).setName('Prioridade').addDropdown((dd) => dd
      .addOption('Baixa', 'Baixa').addOption('Normal', 'Normal').addOption('Alta', 'Alta').addOption('Urgente', 'Urgente')
      .setValue(d.priority).onChange((v) => { d.priority = v; }));
    let agSetting = null;
    new obsidian.Setting(el).setName('Status').addDropdown((dd) => dd
      .addOption('Pendente', 'Pendente').addOption('Em andamento', 'Em andamento').addOption('Impedimento', 'Impedimento')
      .setValue(d.status).onChange((v) => {
        d.status = v;
        if (agSetting) agSetting.settingEl.style.display = v === 'Impedimento' ? '' : 'none';
      }));
    agSetting = new obsidian.Setting(el).setName('Aguardando').setDesc('Quem ou o quê desbloqueia.').addText((t) => t.onChange((v) => { d.aguardando = v; }));
    agSetting.settingEl.style.display = d.status === 'Impedimento' ? '' : 'none';
    new obsidian.Setting(el).setName('Prazo').addText((t) => {
      t.inputEl.type = 'date';
      t.setValue(d.due).onChange((v) => { d.due = v; });
    });
    if (this.pre.pickProject) {
      const projs = vaultNotes(this.app).filter((f) => {
        const fm = (this.app.metadataCache.getFileCache(f) || {}).frontmatter;
        return fm && fm.type === 'project';
      }).sort((a, b) => a.basename.localeCompare(b.basename));
      new obsidian.Setting(el).setName('Projeto').addDropdown((dd) => {
        dd.addOption('', '(sem projeto)');
        for (const f of projs) dd.addOption(f.path, f.basename);
        dd.setValue(this.projectFile ? this.projectFile.path : '').onChange((v) => {
          const f = v ? this.app.vault.getAbstractFileByPath(v) : null;
          this.projectFile = f instanceof obsidian.TFile ? f : null;
        });
      });
    }
    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Criar').setCta().onClick(() => this.save()))
      .addButton((b) => b.setButtonText('Cancelar').onClick(() => this.close()));
  }

  async save() {
    if (this.saving) return;
    const d = this.data;
    if (!sanitizeName(d.title)) { new obsidian.Notice('Informe um título.'); return; }
    this.saving = true;
    const f = this.projectFile;
    const ok = await this.plugin.createTaskNote({
      title: d.title, priority: d.priority, due: d.due, status: d.status, aguardando: d.aguardando.trim(),
      project: f ? '[[' + f.path.replace(/\.md$/, '') + '|' + f.basename + ']]' : '',
      tags: this.pre.tags, servidor: this.pre.servidor,
    });
    this.saving = false;
    if (ok) this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class PromptModal extends obsidian.Modal {
  constructor(app, title, placeholder, onSubmit) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.title = title;
    this.placeholder = placeholder;
    this.onSubmit = onSubmit;
    this.value = '';
  }

  onOpen() {
    const el = this.contentEl;
    el.empty();
    this.titleEl.setText(this.title);
    new obsidian.Setting(el).addText((t) => {
      t.setPlaceholder(this.placeholder).onChange((v) => { this.value = v; });
      t.inputEl.style.width = '100%';
      t.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) this.submit(); });
      window.setTimeout(() => t.inputEl.focus(), 50);
    });
    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Adicionar').setCta().onClick(() => this.submit()))
      .addButton((b) => b.setButtonText('Cancelar').onClick(() => this.close()));
  }

  async submit() {
    if (this.busy) return;
    if (!this.value.trim()) { new obsidian.Notice('Digite um texto.'); return; }
    this.busy = true;
    const ok = await this.onSubmit(this.value);
    this.busy = false;
    if (ok) this.close();
  }

  onClose() { this.contentEl.empty(); }
}

// ---------- settings ----------
class CentralSettingTab extends obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const el = this.containerEl;
    el.empty();
    const plugin = this.plugin;

    new obsidian.Setting(el)
      .setName('Abrir Trabalho ao iniciar')
      .setDesc('Abre o painel automaticamente quando o Obsidian carregar.')
      .addToggle((t) => t.setValue(plugin.settings.openOnStart).onChange(async (v) => {
        plugin.settings.openOnStart = v;
        await plugin.saveSettings();
      }));

    new obsidian.Setting(el).setName('Atalhos').setHeading();
    el.createEl('p', {
      cls: 'setting-item-description',
      text: 'Tipos: comando (id do comando, ou "name:Nome do comando"), arquivo (caminho na vault) ou url. Ícones usam nomes do Lucide.',
    });

    plugin.settings.shortcuts.forEach((s, i) => {
      const row = new obsidian.Setting(el);
      row.addText((t) => t.setPlaceholder('Nome').setValue(s.label).onChange(async (v) => { s.label = v; await plugin.saveSettings(); }));
      row.addText((t) => t.setPlaceholder('Ícone').setValue(s.icon).onChange(async (v) => { s.icon = v; await plugin.saveSettings(); }));
      row.addDropdown((d) => d
        .addOption('command', 'Comando')
        .addOption('file', 'Arquivo')
        .addOption('url', 'URL')
        .setValue(s.type)
        .onChange(async (v) => { s.type = v; await plugin.saveSettings(); }));
      row.addText((t) => t.setPlaceholder('Destino').setValue(s.target).onChange(async (v) => { s.target = v; await plugin.saveSettings(); }));
      row.addExtraButton((b) => b.setIcon('trash').setTooltip('Remover').onClick(async () => {
        plugin.settings.shortcuts.splice(i, 1);
        await plugin.saveSettings();
        this.display();
      }));
    });

    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Adicionar atalho').setCta().onClick(async () => {
        plugin.settings.shortcuts.push({ label: 'Novo atalho', icon: 'star', type: 'command', target: '' });
        await plugin.saveSettings();
        this.display();
      }))
      .addButton((b) => b.setButtonText('Restaurar padrão').onClick(async () => {
        plugin.settings.shortcuts = DEFAULT_SHORTCUTS.map((s) => Object.assign({}, s));
        await plugin.saveSettings();
        this.display();
      }));
    this.displayAgenda(el);
    this.displaySync(el);
  }

  hide() { if (this.unsubSync) { this.unsubSync(); this.unsubSync = null; } }

  displaySync(el) {
    const plugin = this.plugin;
    const s = plugin.settings.sync;
    if (this.unsubSync) this.unsubSync();
    new obsidian.Setting(el).setName('Sincronização').setHeading();
    el.createEl('p', { cls: 'setting-item-description', text: 'Limitação: renomear um arquivo mudando só maiúsculas/minúsculas (ex.: nota.md para Nota.md) não é suportado; os dois nomes são ignorados até você resolver manualmente.' });
    if (!plugin.secretStore()) {
      el.createEl('p', { cls: 'setting-item-description', text: 'Aviso: este Obsidian não tem armazenamento de segredos; o token será salvo em texto no data.json do plugin.' });
    }
    new obsidian.Setting(el)
      .setName('Ativar sincronização')
      .setDesc('Sincroniza a vault inteira (inclusive .obsidian) com o Worker.')
      .addToggle((t) => t.setValue(s.enabled).onChange(async (v) => {
        s.enabled = v;
        await plugin.saveSettings();
        plugin.setSyncStatus({});
        if (v) plugin.runSync(false);
      }));
    new obsidian.Setting(el).setName('URL do Worker').addText((t) => t
      .setPlaceholder('https://sync.seudominio.com').setValue(s.url)
      .onChange(async (v) => { s.url = v.trim(); await plugin.saveSettings(); }));
    new obsidian.Setting(el).setName('Token').addText((t) => {
      t.inputEl.type = 'password';
      t.setPlaceholder('token').setValue(s.token).onChange(async (v) => { s.token = v.trim(); await plugin.saveSettings(); });
    });
    new obsidian.Setting(el).setName('Nome do dispositivo').addText((t) => t
      .setValue(s.device).onChange(async (v) => { s.device = v.trim() || s.device; await plugin.saveSettings(); }));
    new obsidian.Setting(el).setName('Intervalo (minutos)').addText((t) => t
      .setValue(String(s.minutes)).onChange(async (v) => {
        s.minutes = Math.max(1, parseInt(v, 10) || 5);
        await plugin.saveSettings();
        plugin.rescheduleVaultSync();
      }));
    new obsidian.Setting(el)
      .setName('Exclusões extras')
      .setDesc('Um padrão por linha (* ** ?). Ex.: Privado/** ou *.tmp. Linhas com # são ignoradas.')
      .addTextArea((t) => t.setValue(s.excludes).onChange(async (v) => { s.excludes = v; await plugin.saveSettings(); }));
    new obsidian.Setting(el)
      .setName('Sincronizar código de plugins')
      .setDesc('Desligado: main.js, manifest.json e styles.css de plugins não são enviados nem recebidos. Ligado: o código recebido só é aplicado após confirmação.')
      .addToggle((t) => t.setValue(s.syncPlugins).onChange(async (v) => { s.syncPlugins = v; await plugin.saveSettings(); }));
    const status = new obsidian.Setting(el).setName('Status').setDesc(plugin.syncStatusText());
    const sub = () => {
      if (!status.settingEl.isConnected) return false;
      status.setDesc(plugin.syncStatusText());
      return true;
    };
    plugin.syncSubs.add(sub);
    this.unsubSync = () => plugin.syncSubs.delete(sub);
    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Testar conexão').onClick(() => plugin.testSyncConnection()))
      .addButton((b) => b.setButtonText('Sincronizar agora').setCta().onClick(() => plugin.runSync(true)))
      .addButton((b) => b.setButtonText('Confirmar exclusões e sincronizar').onClick(() => plugin.runSync(true, { confirmDeletions: true })));
  }

  displayAgenda(el) {
    const plugin = this.plugin;
    new obsidian.Setting(el).setName('Agenda').setHeading();

    new obsidian.Setting(el).setName('Visão padrão da Agenda').addDropdown((d) => d
      .addOption('month', 'Mês').addOption('week', 'Semana').addOption('day', 'Dia').addOption('list', 'Lista')
      .setValue(plugin.settings.defaultView)
      .onChange(async (v) => { plugin.settings.defaultView = v; await plugin.saveSettings(); }));

    const hour = (key, name) => new obsidian.Setting(el).setName(name).addText((t) => {
      t.inputEl.type = 'number';
      t.inputEl.min = '0';
      t.inputEl.max = '24';
      t.setValue(String(plugin.settings[key])).onChange(async (v) => {
        const n = parseInt(v, 10);
        if (!isFinite(n) || n < 0 || n > 24) return;
        const old = plugin.settings[key];
        plugin.settings[key] = n;
        if (plugin.settings.workEnd <= plugin.settings.workStart) { plugin.settings[key] = old; return; }
        await plugin.saveSettings();
      });
    });
    hour('workStart', 'Início do expediente (hora, grade semanal)');
    hour('workEnd', 'Fim do expediente (hora, grade semanal)');

    new obsidian.Setting(el)
      .setName('Intervalo de atualização dos calendários (min)')
      .setDesc('Mínimo 5.')
      .addText((t) => {
        t.inputEl.type = 'number';
        t.setValue(String(plugin.settings.syncMinutes)).onChange(async (v) => {
          const n = parseInt(v, 10);
          if (!isFinite(n) || n < 5) return;
          plugin.settings.syncMinutes = n;
          await plugin.saveSettings();
          plugin.rescheduleSync();
        });
      });

    new obsidian.Setting(el).setName('Calendários externos (somente leitura)').setHeading();
    el.createEl('p', {
      cls: 'setting-item-description',
      text: 'Informe a URL ICS (https:// ou webcal://). Se o Obsidian tiver armazenamento seguro de segredos, a URL fica nele; caso contrário, fica em texto puro na configuração do plugin dentro da vault (.obsidian/plugins/central/data.json) e será sincronizada ou versionada junto com a vault. Nesse caso, não versione esse arquivo. A URL nunca é exibida em avisos.',
    });
    plugin.settings.calendars.forEach((c, i) => {
      const cache = plugin.settings.icsCache[c.id];
      let status = 'Nunca sincronizado';
      if (cache && cache.lastSync) status = 'Última sincronização: ' + moment(cache.lastSync).format('DD/MM HH:mm');
      if (cache && cache.error) status += ' · Erro: ' + cache.error;
      const row = new obsidian.Setting(el).setDesc(status);
      row.addText((t) => t.setPlaceholder('Nome').setValue(c.name).onChange(async (v) => { c.name = v; await plugin.saveSettings(); }));
      row.addText((t) => {
        t.inputEl.type = 'password';
        t.setPlaceholder('URL ICS').setValue(c.url).onChange(async (v) => { c.url = v.trim(); await plugin.saveSettings(); plugin.syncSoon(); });
      });
      row.addColorPicker((p) => p.setValue(safeColor(c.color) || '#8e6bd8').onChange(async (v) => { c.color = v; await plugin.saveSettings(); }));
      row.addToggle((t) => t.setValue(c.enabled).setTooltip('Ativo').onChange(async (v) => { c.enabled = v; await plugin.saveSettings(); plugin.syncSoon(); }));
      row.addExtraButton((b) => b.setIcon('trash').setTooltip('Remover').onClick(async () => {
        plugin.settings.calendars.splice(i, 1);
        delete plugin.settings.icsCache[c.id];
        plugin.forgetSecret(c);
        await plugin.saveSettings();
        this.display();
      }));
    });
    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Adicionar calendário').setCta().onClick(async () => {
        plugin.settings.calendars.push({ id: newCalId(), name: 'Novo calendário', url: '', color: '#8e6bd8', enabled: true });
        await plugin.saveSettings();
        this.display();
      }))
      .addButton((b) => b.setButtonText('Atualizar agora').onClick(async () => {
        await plugin.syncCalendars(true);
        this.display();
      }));
  }

}

// ---------- sincronização com o Worker (cliente) ----------
const SYNC_MAX_BYTES = 10 * 1024 * 1024;
const SYNC_BASE_EXCLUDES = ['workspace.json', 'workspace-mobile.json', 'workspaces.json', 'plugins/central/data.json', 'plugins/central/sync-state.json', 'plugins/central/sync-state.json.tmp'];

function globToRegExp(g) {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        i++;
        if (g[i + 1] === '/') { re += '(?:.*/)?'; i++; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

function nfc(p) { return typeof p === 'string' && p.normalize ? p.normalize('NFC') : p; }

const SYNC_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
// Caminho seguro para tocar o disco: relativo, sem .., sem \, sem controle, sem unidade,
// sem caracteres inválidos no Windows, sem nome reservado e sem segmento terminado em "." ou espaço.
function isSafeSyncPath(p) {
  if (typeof p !== 'string' || !p || p.length > 1024) return false;
  if (p.includes('\\') || /[\x00-\x1f\x7f]/.test(p) || /[:*?"<>|]/.test(p)) return false;
  if (p.startsWith('/')) return false;
  for (const s of p.split('/')) {
    if (!s || s === '.' || s === '..' || SYNC_RESERVED.test(s) || /[. ]$/.test(s)) return false;
  }
  return true;
}

function syncTimeoutMs(bytes) { return 30000 + 10000 * Math.ceil((bytes || 0) / 1048576); }

// id do plugin se o caminho for código de plugin (main.js, manifest.json, styles.css).
function pluginCodeId(path, cfg) {
  const pre = (cfg || '.obsidian') + '/plugins/';
  if (!path.startsWith(pre)) return null;
  const m = /^([^/]+)\/(main\.js|manifest\.json|styles\.css)$/.exec(path.slice(pre.length));
  return m ? m[1] : null;
}

function parseExcludes(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

// Regras fixas + lista do usuário (glob simples: * ** ?; padrão sem "/" vale para qualquer nível).
function isSyncExcluded(path, userPatterns, configDir, opts) {
  const cfg = configDir || '.obsidian';
  const p = String(path).replace(/^\/+/, '').replace(/\/+$/, '');
  if (p.endsWith('.sync-tmp')) return true;
  if (/(^|\/)node_modules(\/|$)/.test(p)) return true;
  if (p === '.trash' || p.startsWith('.trash/')) return true;
  if (p === '.git' || p.startsWith('.git/')) return true;
  if (p === cfg + '/cache' || p.startsWith(cfg + '/cache/')) return true;
  for (const f of SYNC_BASE_EXCLUDES) if (p === cfg + '/' + f) return true;
  if (opts && opts.noPluginCode && pluginCodeId(p, cfg)) return true;
  const segs = p.split('/');
  for (const pat of userPatterns || []) {
    const re = globToRegExp(pat.replace(/\/+$/, ''));
    if (re.test(p)) return true;
    for (let i = 1; i < segs.length; i++) if (re.test(segs.slice(0, i).join('/'))) return true;
    if (!pat.includes('/') && segs.some((s) => re.test(s))) return true;
  }
  return false;
}

// Decisão 3-way por caminho. local/remote/base: ver contrato (remote.deleted = tombstone; remote null = sem linha).
const sameC = (a, b) => a.hash === b.hash && (a.size == null || b.size == null || a.size === b.size);
function decide(local, remote, base) {
  const rEx = !!(remote && !remote.deleted);
  const lEx = !!local;
  if (!base) {
    if (lEx && rEx) return { action: sameC(local, remote) ? 'adopt' : 'conflict' };
    if (lEx) return { action: 'push', baseVersion: remote ? remote.version : 0 };
    if (rEx) return { action: 'pull' };
    return { action: 'noop' };
  }
  if (lEx) {
    if (sameC(local, base)) {
      if (rEx) {
        if (remote.version === base.version) return { action: 'noop' };
        return { action: sameC(remote, base) ? 'adopt' : 'pull' };
      }
      if (remote && remote.deleted) return { action: 'delete-local' };
      return { action: 'push', baseVersion: 0 }; // servidor perdeu a linha: reenvia
    }
    if (rEx) {
      if (remote.version === base.version) return { action: 'push', baseVersion: remote.version };
      if (sameC(remote, local)) return { action: 'adopt' };
      if (sameC(remote, base)) return { action: 'push', baseVersion: remote.version }; // só a versão subiu, conteúdo igual
      return { action: 'conflict' };
    }
    return { action: 'push', baseVersion: remote ? remote.version : 0 };
  }
  if (rEx) {
    if (remote.version === base.version || sameC(remote, base)) return { action: 'delete-remote', baseVersion: remote.version };
    return { action: 'pull' }; // alteração remota vence a exclusão local
  }
  return { action: 'forget' };
}

function conflictName(path, device, date) {
  let dev = String(device == null ? '' : device).replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').trim();
  if (!dev || /^\.+$/.test(dev)) dev = '-';
  const i = path.lastIndexOf('/');
  const dir = i >= 0 ? path.slice(0, i + 1) : '';
  const file = i >= 0 ? path.slice(i + 1) : path;
  const dot = file.lastIndexOf('.');
  const name = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot) : '';
  const when = date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) + ' ' + pad2(date.getHours()) + pad2(date.getMinutes());
  return dir + name + ' (conflito ' + dev + ' ' + when + ')' + ext;
}

function syncStamp(d) {
  return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
}

async function sha256Hex(buf) {
  const c = typeof crypto !== 'undefined' ? crypto : window.crypto;
  const d = await c.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function runPool(items, n, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(workers);
}

class SyncConflictError extends Error {
  constructor(current) { super('conflito de versão'); this.current = current || null; }
}

function syncHttpError(res) {
  if (res.status === 401) return new Error('Token inválido (401)');
  if (res.status === 503) return new Error('Worker sem token configurado — rode wrangler secret put SYNC_TOKEN');
  return new Error('HTTP ' + res.status);
}

// Motor de sincronização; todas as dependências (rede, arquivos, hash, relógio) são injetadas.
class SyncEngine {
  constructor(d) {
    this.d = d;
    this.state = d.state;
    this.state.base = this.state.base || {};
    this.state.remote = this.state.remote || {};
    this.state.hc = this.state.hc || {};
    this.state.cursor = this.state.cursor || 0;
    this.warned = d.warned || new Set();
    this.cfg = d.configDir || '.obsidian';
  }

  warnOnce(msg) { if (!this.warned.has(msg)) { this.warned.add(msg); this.d.notice(msg); } this.stats.skipped++; }

  rp(path) { const r = this.state.remote[path]; return (r && r.raw) || path; }

  excluded(p) { return isSyncExcluded(p, this.d.excludes, this.cfg, { noPluginCode: !!this.d.noPluginCode }); }

  req(method, path, extra) { return this.d.http(Object.assign({ method, path }, extra || {})); }

  async persist() {
    if (!this.d.persist || this.persisting) return;
    this.persisting = true;
    try { await this.d.persist(); } catch (e) { /* ignora */ } finally { this.persisting = false; }
  }

  async run() {
    const d = this.d;
    this.stats = { pushed: 0, pulled: 0, deletedLocal: 0, deletedRemote: 0, conflicts: 0, postponed: 0, skipped: 0, pluginDeferred: 0, errors: [], pluginUpdated: false };
    this.stamp = syncStamp(d.now());
    await this.fetchManifest();
    const { files: local, skipped } = await this.scanLocal();
    const paths = new Set(local.keys());
    for (const p of Object.keys(this.state.remote)) if (isSafeSyncPath(p) && !this.excluded(p)) paths.add(p);
    for (const p of Object.keys(this.state.base)) if (isSafeSyncPath(p) && !this.excluded(p)) paths.add(p);
    const groups = new Map();
    for (const p of paths) {
      const r = this.state.remote[p];
      if (!local.has(p) && !(r && !r.deleted)) continue;
      const k = p.toLowerCase();
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(p);
    }
    const collide = new Set();
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      for (const p of g) collide.add(p);
      this.warnOnce('Caminhos que só diferem por maiúsculas/minúsculas foram ignorados: ' + g.slice(0, 3).map((x) => JSON.stringify(x)).join(', '));
    }
    // arquivos locais ignorados no scan (grandes, nome inválido, duplicados) nunca contam como apagados
    const plan = Array.from(paths).sort().filter((p) => !collide.has(p) && !skipped.has(p)).map((p) => {
      const loc = local.get(p) || null;
      const dec = decide(loc ? { hash: loc.hash, size: loc.size } : null, this.state.remote[p] || null, this.state.base[p] || null);
      return { p, loc, dec };
    });

    const dels = plan.filter((it) => it.dec.action === 'delete-remote' || it.dec.action === 'delete-local').length;
    const known = Object.keys(this.state.base).length;
    if (!d.confirmDeletions && dels > 10 && dels > known * 0.2) {
      const e = new Error('Muitas exclusões (' + dels + ') — confirme em Configurações');
      e.guard = true;
      e.count = dels;
      throw e;
    }

    let exec = plan;
    if (d.confirmPlugins) {
      const inc = plan.filter((it) => ['pull', 'conflict', 'delete-local'].includes(it.dec.action) && pluginCodeId(it.p, this.cfg));
      if (inc.length) {
        const ids = Array.from(new Set(inc.map((it) => pluginCodeId(it.p, this.cfg)))).sort();
        if (!(await d.confirmPlugins(ids))) {
          const defer = new Set(inc.map((it) => it.p));
          exec = plan.filter((it) => !defer.has(it.p));
          this.stats.pluginDeferred = inc.length;
        }
      }
    }

    let ops = 0;
    await runPool(exec, 3, async (it) => {
      try {
        await this.syncPath(it.p, it.loc, false);
        if (it.dec.action !== 'noop' && ++ops % 20 === 0) await this.persist();
      } catch (e) {
        this.stats.errors.push(it.p + ': ' + (e && e.message ? e.message : 'erro'));
      }
    });
    await this.prune();
    return this.stats;
  }

  async fetchManifest() {
    const st = this.state;
    const full = !st.cursor || !Object.keys(st.remote).length || (this.d.now().getTime() - (st.fullAt || 0)) > 86400000;
    const res = await this.req('GET', '/v1/manifest' + (full ? '' : '?since=' + st.cursor));
    if (res.status !== 200 || !res.json) throw syncHttpError(res);
    if (full) { st.remote = {}; st.fullAt = this.d.now().getTime(); }
    for (const row of res.json.files || []) {
      const raw = row && row.path;
      const p = nfc(raw);
      if (!isSafeSyncPath(p)) { this.warnOnce('Caminho inválido do servidor ignorado: ' + JSON.stringify(String(raw)).slice(0, 80)); continue; }
      if (this.excluded(p)) continue;
      st.remote[p] = Object.assign({}, row, { path: p }, p !== raw ? { raw } : {});
    }
    if (typeof res.json.cursor === 'number') st.cursor = res.json.cursor;
  }

  async listAll(dir) {
    const out = [];
    const r = await this.d.fs.list(dir);
    for (const f of r.files) out.push(String(f).replace(/^\/+/, ''));
    for (const sub of r.folders) {
      const s = String(sub).replace(/^\/+/, '');
      if (!this.excluded(s)) out.push(...await this.listAll(s));
    }
    return out;
  }

  // Retorna { files: Map(caminho NFC -> info), skipped: Set } — "skipped" existe no disco mas não é sincronizável agora.
  async scanLocal() {
    const d = this.d;
    const out = new Map();
    const skipped = new Set();
    const seen = new Set();
    const dup = new Set();
    const max = d.maxBytes || SYNC_MAX_BYTES;
    let list = await this.listAll('/');
    const tmps = list.filter((p) => p.endsWith('.sync-tmp'));
    if (tmps.length) {
      // sobras de uma escrita interrompida: recupera se o destino sumiu, senão descarta
      const have = new Set(list);
      for (const t of tmps) {
        const target = t.slice(0, -'.sync-tmp'.length);
        try {
          if (!have.has(target)) { await d.fs.rename(t, target); list.push(target); } else await d.fs.remove(t);
        } catch (e) { /* tenta de novo no próximo ciclo */ }
      }
      list = list.filter((p) => !p.endsWith('.sync-tmp'));
    }
    for (const p of list) {
      if (this.excluded(p)) continue;
      const key = nfc(p);
      if (!isSafeSyncPath(key)) { this.warnOnce('Arquivo local com nome inválido ignorado: ' + JSON.stringify(key).slice(0, 80)); skipped.add(key); continue; }
      const stt = await d.fs.stat(p);
      if (!stt) { skipped.add(key); continue; }
      if (stt.size > max) {
        if (!this.warned.has(p)) { this.warned.add(p); d.notice('Arquivo grande demais para sincronizar (> 10 MB): ' + p); }
        skipped.add(key);
        continue;
      }
      let hash;
      const hc = this.state.hc[p];
      if (hc && hc.size === stt.size && hc.mtime === stt.mtime) hash = hc.hash;
      else {
        hash = await d.sha256(await d.fs.readBinary(p));
        this.state.hc[p] = { size: stt.size, mtime: stt.mtime, hash };
      }
      seen.add(p);
      if (dup.has(key)) continue;
      if (out.has(key)) { this.warnOnce('Dois arquivos locais com o mesmo nome normalizado: ' + JSON.stringify(key).slice(0, 80)); out.delete(key); dup.add(key); skipped.add(key); continue; }
      out.set(key, { hash, size: stt.size, mtime: stt.mtime, fsPath: p });
    }
    for (const p of Object.keys(this.state.hc)) if (!seen.has(p)) delete this.state.hc[p];
    return { files: out, skipped };
  }

  // true = copiado (ou o arquivo não existe); false = falhou e o arquivo NÃO deve ser alterado.
  async backup(path) {
    try {
      if (!(await this.d.fs.exists(path))) return true;
      const buf = await this.d.fs.readBinary(path);
      const dest = '.trash/sync/' + this.stamp + '/' + path;
      await this.d.raw.mkdirp(dest.slice(0, dest.lastIndexOf('/')));
      await this.d.raw.writeBinary(dest, buf);
      return true;
    } catch (e) { return false; }
  }

  // O arquivo local continua igual ao que foi escaneado? (evita sobrescrever edição feita durante a sync)
  async stable(path, loc) {
    const now = await this.d.fs.stat(path);
    if (!loc) return !now;
    return !!now && now.size === loc.size && now.mtime === loc.mtime;
  }

  async prune() {
    const raw = this.d.raw;
    try {
      if (!(await raw.exists('.trash/sync'))) return;
      const cutoff = this.d.now().getTime() - 7 * 86400000;
      for (const f of (await raw.list('.trash/sync')).folders) {
        const m = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(f);
        if (m && new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() < cutoff) await raw.rmdir(f, true);
      }
    } catch (e) { /* limpeza é opcional */ }
  }

  setRemote(path, row) {
    const prev = this.state.remote[path];
    this.state.remote[path] = Object.assign({ path }, prev && prev.raw ? { raw: prev.raw } : {}, row);
  }

  async put(path, baseVersion, buf, mtime, hash) {
    const res = await this.req('PUT', '/v1/file?path=' + encodeURIComponent(this.rp(path)) + '&base=' + baseVersion, {
      headers: { 'X-Hash': hash, 'X-Mtime': String(mtime), 'X-Device': this.d.device },
      body: buf,
      contentType: 'application/octet-stream',
      size: buf.byteLength,
    });
    if (res.status === 409) throw new SyncConflictError(res.json && res.json.current);
    if (res.status !== 200 || !res.json) throw syncHttpError(res);
    if (res.json.hash && res.json.hash !== hash) throw new Error('o servidor devolveu hash diferente do enviado; será reavaliado no próximo ciclo');
    this.setRemote(path, { hash, version: res.json.version, size: buf.byteLength, mtime, deleted: false });
    return res.json.version;
  }

  async get(path, expected) {
    const max = this.d.maxBytes || SYNC_MAX_BYTES;
    const r0 = this.state.remote[path];
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await this.req('GET', '/v1/file?path=' + encodeURIComponent(this.rp(path)), { size: (r0 && r0.size) || 0 });
      if (res.status === 404) return null;
      if (res.status !== 200) throw syncHttpError(res);
      const buf = res.arrayBuffer;
      if (!buf || buf.byteLength > max) throw new Error('arquivo remoto inválido ou grande demais (> 10 MB)');
      const hash = await this.d.sha256(buf);
      const exp = (res.headers && res.headers['x-hash']) || expected;
      if (exp && exp !== hash) {
        if (attempt === 1) throw new Error('hash divergente no download; arquivo ignorado');
        continue;
      }
      return {
        buf, hash,
        version: parseInt(res.headers && res.headers['x-version'], 10) || 0,
        mtime: parseInt(res.headers && res.headers['x-mtime'], 10) || this.d.now().getTime(),
      };
    }
    return null;
  }

  // Escreve em "<arquivo>.sync-tmp" e troca pelo destino (rename; se o adaptador recusar, remove o destino e tenta de novo).
  async writeLocal(path, got) {
    const fs = this.d.fs;
    const tmp = path + '.sync-tmp';
    await fs.write(tmp, got.buf, got.mtime);
    try {
      try { await fs.rename(tmp, path); } catch (e) {
        if (await fs.exists(path)) await fs.remove(path);
        await fs.rename(tmp, path);
      }
    } catch (e) {
      await fs.write(path, got.buf, got.mtime);
      try { if (await fs.exists(tmp)) await fs.remove(tmp); } catch (e2) { /* ignora */ }
    }
    const stt = await fs.stat(path);
    if (stt) this.state.hc[path] = { size: stt.size, mtime: stt.mtime, hash: got.hash };
    if (pluginCodeId(path, this.cfg)) this.stats.pluginUpdated = true;
  }

  async syncPath(path, loc, retry) {
    const st = this.state;
    const remote = st.remote[path] || null;
    const base = st.base[path] || null;
    const lp = (loc && loc.fsPath) || path;
    const max = this.d.maxBytes || SYNC_MAX_BYTES;
    const tooBig = () => { if (remote && !remote.deleted && remote.size > max) { this.warnOnce('Arquivo remoto grande demais para sincronizar (> 10 MB): ' + path); return true; } return false; };
    const dec = decide(loc ? { hash: loc.hash, size: loc.size } : null, remote, base);
    const busy = () => this.d.isBusy && this.d.isBusy(path);
    const postpone = () => { this.stats.postponed++; };
    try {
      switch (dec.action) {
        case 'noop': return;
        case 'forget': delete st.base[path]; delete st.hc[path]; return;
        case 'adopt': st.base[path] = { hash: loc.hash, size: loc.size, version: remote.version }; return;
        case 'push': {
          // arquivo zerado e recém-modificado, mas a base tinha conteúdo: provável escrita em andamento
          if (loc.size === 0 && base && base.size > 0 && this.d.now().getTime() - loc.mtime < 10000) { postpone(); return; }
          const buf = await this.d.fs.readBinary(lp);
          const hash = await this.d.sha256(buf);
          const version = await this.put(path, dec.baseVersion, buf, loc.mtime, hash);
          st.base[path] = { hash, size: buf.byteLength, version };
          this.stats.pushed++;
          return;
        }
        case 'pull': {
          if (busy()) { postpone(); return; }
          if (tooBig()) return;
          const got = await this.get(path, remote && remote.hash);
          if (!got) {
            this.setRemote(path, Object.assign({}, remote, { deleted: true }));
            if (!retry) return this.syncPath(path, loc, true);
            throw new Error('arquivo remoto ausente');
          }
          if (busy() || !(await this.stable(lp, loc))) { postpone(); return; }
          if (loc && !(await this.backup(lp))) throw new Error('não foi possível guardar a cópia de segurança; arquivo local mantido');
          await this.writeLocal(lp, got);
          st.base[path] = { hash: got.hash, size: got.buf.byteLength, version: got.version };
          this.setRemote(path, { hash: got.hash, version: got.version, size: got.buf.byteLength, mtime: got.mtime, deleted: false });
          this.stats.pulled++;
          return;
        }
        case 'delete-local': {
          if (busy() || !(await this.stable(lp, loc))) { postpone(); return; }
          if (!(await this.backup(lp))) throw new Error('não foi possível guardar a cópia de segurança; arquivo local mantido');
          await this.d.fs.remove(lp);
          delete st.base[path];
          delete st.hc[lp];
          this.stats.deletedLocal++;
          return;
        }
        case 'delete-remote': {
          const res = await this.req('DELETE', '/v1/file?path=' + encodeURIComponent(this.rp(path)) + '&base=' + dec.baseVersion);
          if (res.status === 409) throw new SyncConflictError(res.json && res.json.current);
          if (res.status !== 200 || !res.json) throw syncHttpError(res);
          this.setRemote(path, { hash: '', version: res.json.version, deleted: true });
          delete st.base[path];
          this.stats.deletedRemote++;
          return;
        }
        case 'conflict': {
          if (busy()) { postpone(); return; }
          if (tooBig()) return;
          const got = await this.get(path, remote && remote.hash);
          if (!got) { this.setRemote(path, Object.assign({}, remote, { deleted: true })); if (!retry) return this.syncPath(path, loc, true); throw new Error('arquivo remoto ausente'); }
          if (busy() || !(await this.stable(lp, loc))) { postpone(); return; }
          const lbuf = await this.d.fs.readBinary(lp);
          const lhash = await this.d.sha256(lbuf);
          if (!(await this.backup(lp))) throw new Error('não foi possível guardar a cópia de segurança; arquivo local mantido');
          // cópia de conflito: nome único; 409 aqui é tratado aqui (nunca vira estado do arquivo original)
          const now = this.d.now();
          const mkName = (k) => { const c = conflictName(path, this.d.device, now); return k <= 1 ? c : c.replace(/\)(\.[^./]*)?$/, ' ' + k + ')$1'); };
          let k = 1;
          let copy = null;
          let cv = 0;
          for (let tries = 0; tries < 3 && !cv; tries++) {
            let cand;
            for (;;) {
              cand = mkName(k);
              if (!isSafeSyncPath(cand)) throw new Error('nome da cópia de conflito inválido');
              const r = st.remote[cand];
              if (!(await this.d.fs.exists(cand)) && !(r && !r.deleted)) break;
              k++;
            }
            try {
              cv = await this.put(cand, 0, lbuf, loc.mtime, lhash);
              copy = cand;
            } catch (e) {
              if (!(e instanceof SyncConflictError)) throw e;
              this.setRemote(cand, { hash: (e.current && e.current.hash) || '', version: (e.current && e.current.version) || 1, deleted: false });
              k++;
            }
          }
          if (!cv || !copy) throw new Error('não foi possível criar a cópia de conflito');
          await this.d.fs.write(copy, lbuf, loc.mtime);
          st.base[copy] = { hash: lhash, size: lbuf.byteLength, version: cv };
          const cst = await this.d.fs.stat(copy);
          if (cst) st.hc[copy] = { size: cst.size, mtime: cst.mtime, hash: lhash };
          await this.writeLocal(lp, got);
          st.base[path] = { hash: got.hash, size: got.buf.byteLength, version: got.version };
          this.setRemote(path, { hash: got.hash, version: got.version, size: got.buf.byteLength, mtime: got.mtime, deleted: false });
          this.stats.conflicts++;
          this.d.notice('Conflito em "' + path + '": a versão local foi salva como "' + copy + '".');
          return;
        }
        default: return;
      }
    } catch (e) {
      if (e instanceof SyncConflictError && !retry) {
        const cur = e.current;
        if (cur) this.setRemote(path, Object.assign({}, remote, { version: cur.version, hash: cur.hash || '', deleted: !!cur.deleted }));
        return this.syncPath(path, loc, true);
      }
      throw e;
    }
  }
}

// Tenta indexar um arquivo que existe no disco mas não no índice do Obsidian (mobile não tem file watcher).
async function reconcileIndexed(app, p) {
  const ad = app.vault.adapter;
  if (typeof ad.reconcileFile !== 'function') return false;
  try {
    const parts = p.split('/');
    parts.pop();
    let dir = '';
    for (const seg of parts) {
      dir = dir ? dir + '/' + seg : seg;
      if (!app.vault.getAbstractFileByPath(dir) && typeof ad.reconcileFolderCreation === 'function') {
        try { await ad.reconcileFolderCreation(dir, dir); } catch (e) { /* tenta mesmo assim */ }
      }
    }
    await ad.reconcileFile(p, p);
    return true;
  } catch (e) { return false; }
}

// Camada de arquivos do sync. Fora de configDir/.trash/*.sync-tmp usa a API de Vault (indexa na hora);
// dentro de configDir usa o adaptador direto. hooks.restartHint() é chamado quando não há como indexar.
function buildSyncFs(app, hooks) {
  const vault = app.vault;
  const ad = vault.adapter;
  const cfg = vault.configDir;
  const viaVault = (p) => !(p === cfg || p.startsWith(cfg + '/')) && !p.startsWith('.trash/') && !p.endsWith('.sync-tmp');
  const parent = (p) => { const i = p.lastIndexOf('/'); return i > 0 ? p.slice(0, i) : ''; };
  const isFile = (f) => !!f && typeof f.extension === 'string';
  const mk = async (dir) => {
    if (!dir || await ad.exists(dir)) return;
    const i = dir.lastIndexOf('/');
    if (i > 0) await mk(dir.slice(0, i));
    try { await ad.mkdir(dir); } catch (e) { if (!(await ad.exists(dir))) throw e; }
  };
  const mkVault = async (dir) => {
    if (!dir || vault.getAbstractFileByPath(dir)) return;
    const i = dir.lastIndexOf('/');
    if (i > 0) await mkVault(dir.slice(0, i));
    try { await vault.createFolder(dir); } catch (e) { if (!(await ad.exists(dir))) throw e; }
  };
  const hint = async (p) => { if (!(await reconcileIndexed(app, p)) && hooks && hooks.restartHint) hooks.restartHint(); };
  const fs = {
    list: async (dir) => { const r = await ad.list(dir); return { files: r.files || [], folders: r.folders || [] }; },
    stat: async (p) => { const x = await ad.stat(p); return x && x.type === 'file' ? { size: x.size, mtime: x.mtime } : null; },
    readBinary: (p) => ad.readBinary(p),
    exists: (p) => ad.exists(p),
    write: async (p, buf, mtime) => {
      const o = mtime ? { mtime } : undefined;
      if (!viaVault(p)) {
        // .sync-tmp de um destino na vault: cria as pastas pela API de Vault para que fiquem indexadas
        if (p.endsWith('.sync-tmp') && viaVault(p.slice(0, -'.sync-tmp'.length))) await mkVault(parent(p)); else await mk(parent(p));
        await ad.writeBinary(p, buf, o);
        return;
      }
      const f = vault.getAbstractFileByPath(p);
      if (isFile(f)) { await vault.modifyBinary(f, buf, o); return; }
      if (await ad.exists(p)) { await ad.writeBinary(p, buf, o); await hint(p); return; } // índice desatualizado
      await mkVault(parent(p));
      await vault.createBinary(p, buf, o);
    },
    remove: async (p) => {
      if (viaVault(p)) {
        const f = vault.getAbstractFileByPath(p);
        if (isFile(f)) { await vault.delete(f); return; }
      }
      await ad.remove(p);
    },
    rename: async (a, b) => {
      if (a.endsWith('.sync-tmp') && viaVault(b)) {
        const st = await ad.stat(a);
        const buf = await ad.readBinary(a);
        await fs.write(b, buf, st && st.mtime);
        await ad.remove(a);
        return;
      }
      await ad.rename(a, b);
    },
  };
  return fs;
}

// Modal: código de plugin recebido pela sincronização precisa de confirmação.
class PluginCodeModal extends obsidian.Modal {
  constructor(app, ids, done) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.ids = ids;
    this.done = done;
    this.answered = false;
  }

  onOpen() {
    const el = this.contentEl;
    el.empty();
    el.createEl('h3', { text: 'Código de plugin recebido pela sincronização' });
    el.createEl('p', { text: 'Plugins: ' + this.ids.join(', ') });
    el.createEl('p', { text: 'Aplicar substitui o código desses plugins nesta vault (há cópia de segurança em .trash/sync). Recarregue o Obsidian depois.' });
    const row = el.createDiv({ cls: 'modal-button-container' });
    row.createEl('button', { text: 'Aplicar', cls: 'mod-cta' }).addEventListener('click', () => this.finish(true));
    row.createEl('button', { text: 'Agora não' }).addEventListener('click', () => this.finish(false));
  }

  finish(v) {
    if (!this.answered) { this.answered = true; this.done(v); }
    this.close();
  }

  onClose() {
    this.contentEl.empty();
    if (!this.answered) { this.answered = true; this.done(false); }
  }
}

// ---------- plugin ----------
module.exports = class CentralPlugin extends obsidian.Plugin {
  async onload() {
    await this.loadSettings();
    this.registerView(VIEW_TYPE, (leaf) => new CentralView(leaf, this));
    this.addRibbonIcon('layout-dashboard', 'Abrir Trabalho', () => this.activateView());
    this.addCommand({ id: 'open-central', name: 'Abrir Trabalho', callback: () => this.activateView() });
    this.registerView(AGENDA_TYPE, (leaf) => new CentralAgendaView(leaf, this));
    this.syncSoon = obsidian.debounce(() => this.syncCalendars(false), 2000, true);
    this.syncSubs = new Set();
    this.syncTouched = {};
    this.syncWarned = new Set();
    this.syncStatus = { state: 'idle' };
    this.syncDebounced = obsidian.debounce(() => this.runSync(false), 15000, true);
    this.addCommand({ id: 'sync-now', name: 'Sincronizar agora', callback: () => this.runSync(true) });
    this.addCommand({ id: 'reindex-received', name: 'Reindexar arquivos recebidos', callback: () => this.reindexReceived() });
    for (const ev of ['modify', 'create', 'delete']) this.registerEvent(this.app.vault.on(ev, (f) => this.onVaultChange(f)));
    this.registerEvent(this.app.vault.on('rename', (f, old) => this.onVaultChange(f, old)));
    this.addRibbonIcon('calendar-days', 'Abrir Agenda', () => this.activateView(AGENDA_TYPE));
    this.addCommand({ id: 'open-agenda', name: 'Abrir Agenda', callback: () => this.activateView(AGENDA_TYPE) });
    this.addCommand({ id: 'new-event', name: 'Novo evento', callback: () => this.openEventModal({}) });
    this.registerMarkdownCodeBlockProcessor('central-project', (src, el, ctx) => {
      ctx.addChild(new ProjectPanel(el, this, ctx.sourcePath));
    });
    this.registerMarkdownCodeBlockProcessor('central-concessao', (src, el, ctx) => {
      ctx.addChild(new ConcessaoPanel(el, this, ctx.sourcePath));
    });
    this.addCommand({ id: 'new-concessao', name: 'Nova concessão', callback: () => new NewConcessaoModal(this.app, this).open() });
    this.addCommand({ id: 'open-concessao', name: 'Abrir concessão', callback: () => new ConcessaoPickModal(this.app, this, { allowNew: true }, (c) => {
      if (c === 'new') new NewConcessaoModal(this.app, this).open(); else if (c) this.openNote(c.file);
    }).open() });
    this.addCommand({ id: 'new-impedimento', name: 'Novo impedimento', callback: () => this.registerImpedimento() });
    this.registerMarkdownCodeBlockProcessor('central-task', (src, el, ctx) => {
      ctx.addChild(new TaskPanel(el, this, ctx.sourcePath));
    });
    this.addCommand({
      id: 'insert-project-panel',
      name: 'Inserir painel de projeto na nota atual',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        if (!f || f.extension !== 'md') return false;
        if (!checking) this.insertProjectPanel(f);
        return true;
      },
    });
    this.addCommand({
      id: 'insert-task-panel',
      name: 'Inserir painel de tarefa na nota atual',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        if (!f || f.extension !== 'md') return false;
        if (!checking) this.insertProjectPanel(f, 'task');
        return true;
      },
    });
    this.addSettingTab(new CentralSettingTab(this.app, this));
    this.app.workspace.onLayoutReady(() => {
      if (this.settings.openOnStart) this.activateView();
      this.syncCalendars(false);
      this.rescheduleSync();
      this.rescheduleVaultSync();
      window.setTimeout(() => { if (this.settings.sync.enabled) this.runSync(false); }, 5000);
    });
  }

  async loadSettings() {
    const saved = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    this.settings.shortcuts = (Array.isArray(saved.shortcuts) ? saved.shortcuts : DEFAULT_SHORTCUTS).map((s) => Object.assign({}, s));
    this.settings.calendars = (Array.isArray(saved.calendars) ? saved.calendars : []).map((c) => Object.assign({ id: newCalId(), name: '', url: '', color: '#8e6bd8', enabled: true }, c));
    this.settings.icsCache = Object.assign({}, saved.icsCache);
    this.settings.hiddenSources = Object.assign({}, saved.hiddenSources);
    this.settings.syncMinutes = Math.max(5, Number(this.settings.syncMinutes) || 30);
    if (!(this.settings.workEnd > this.settings.workStart)) { this.settings.workStart = 7; this.settings.workEnd = 22; }
    await this.loadSync(saved);
    const store = this.secretStore();
    let migrate = false;
    for (const c of this.settings.calendars) {
      if (store && c.secret) {
        try { const v = await store.getSecret(this.secretId(c)); c.url = typeof v === 'string' ? v : ''; } catch (e) { c.url = ''; }
      } else if (store && c.url) migrate = true;
      delete c.secret;
    }
    if (migrate) await this.saveData(this.persistable());
    if (!this.settings.agendaShortcutsAdded) {
      const has = (t) => this.settings.shortcuts.some((x) => x.target === t);
      if (!has('central:new-event')) this.settings.shortcuts.push({ label: 'Novo evento', icon: 'calendar-plus', type: 'command', target: 'central:new-event' });
      if (!has('central:open-agenda')) this.settings.shortcuts.push({ label: 'Agenda', icon: 'calendar-days', type: 'command', target: 'central:open-agenda' });
      this.settings.agendaShortcutsAdded = true;
      await this.saveData(this.persistable());
    }
    // 1.6.2: troca Nota diária/Grafo por Concessões/Registrar impedimento nos atalhos salvos.
    if (!this.settings.concessaoShortcutsAdded) {
      const sc = this.settings.shortcuts.filter((x) => x.target !== 'daily-notes' && x.target !== 'graph:open');
      const has = (t) => sc.some((x) => x.target === t);
      const at = Math.min(2, sc.length);
      const add = [];
      if (!has('central:open-concessao')) add.push({ label: 'Concessões', icon: 'building-2', type: 'command', target: 'central:open-concessao' });
      if (!has('central:new-impedimento')) add.push({ label: 'Novo impedimento', icon: 'octagon-alert', type: 'command', target: 'central:new-impedimento' });
      sc.splice(at, 0, ...add);
      this.settings.shortcuts = sc;
      this.settings.concessaoShortcutsAdded = true;
      await this.saveData(this.persistable());
    }
  }

  async saveSettings() {
    await this.saveData(this.persistable());
    this.refreshViews();
  }

  async activateView(type) {
    type = type || VIEW_TYPE;
    const ws = this.app.workspace;
    // Celular: navega na aba atual (entra no histórico), assim o botão voltar retorna à tela anterior em vez de fechar o app.
    if (obsidian.Platform.isMobile) {
      const cur = ws.getLeaf(false);
      if (!(cur.view && cur.view.getViewType && cur.view.getViewType() === type)) await cur.setViewState({ type, active: true });
      ws.setActiveLeaf(cur, { focus: true });
      return cur;
    }
    const existing = ws.getLeavesOfType(type);
    if (existing.length) {
      ws.revealLeaf(existing[0]);
      return existing[0];
    }
    const leaf = ws.getLeaf('tab');
    await leaf.setViewState({ type, active: true });
    ws.revealLeaf(leaf);
    return leaf;
  }

  async activateAgenda(mode) {
    const leaf = await this.activateView(AGENDA_TYPE);
    if (leaf && leaf.loadIfDeferred) await leaf.loadIfDeferred();
    if (mode && leaf && leaf.view && leaf.view.setMode) leaf.view.setMode(mode);
  }

  // URL do ICS pode conter token: usa o armazenamento de segredos do Obsidian quando existir.
  secretStore() {
    const st = this.app.secretStorage;
    return st && typeof st.getSecret === 'function' && typeof st.setSecret === 'function' ? st : null;
  }

  secretId(cal) { return 'central-ics-' + String(cal.id).toLowerCase().replace(/[^a-z0-9]/g, ''); }

  forgetSecret(cal) {
    const st = this.secretStore();
    if (!st) return;
    try { const r = st.setSecret(this.secretId(cal), ''); if (r && r.catch) r.catch(() => {}); } catch (e) { /* ignora */ }
  }

  persistable() {
    const st = this.secretStore();
    const data = Object.assign({}, this.settings);
    data.calendars = this.settings.calendars.map((c) => {
      const o = Object.assign({}, c);
      if (st) {
        try {
          const r = st.setSecret(this.secretId(c), c.url || '');
          if (r && r.catch) r.catch(() => {});
          o.url = '';
          o.secret = true;
        } catch (e) { /* fallback: mantém a URL no data.json */ }
      }
      return o;
    });
    const sy = Object.assign({}, this.settings.sync);
    if (st) {
      try {
        const r = st.setSecret(this.syncSecretId(), sy.token || '');
        if (r && r.catch) r.catch(() => {});
        sy.token = '';
        sy.secret = true;
      } catch (e) { /* fallback: mantém no data.json */ }
    }
    data.sync = sy;
    return data;
  }

  refreshViews() {
    for (const type of [VIEW_TYPE, AGENDA_TYPE]) {
      for (const leaf of this.app.workspace.getLeavesOfType(type)) {
        if (leaf.view && leaf.view.refresh) leaf.view.refresh();
      }
    }
  }

  // Abre a nota sem substituir a aba da Central/Agenda.
  openNote(file, e) {
    const ws = this.app.workspace;
    if (e && (e.ctrlKey || e.metaKey)) { openAndReveal(ws, ws.getLeaf('tab'), file); return; }
    // Celular: navega na própria aba (Central/Agenda/nota atual) para o botão voltar retornar à tela anterior.
    if (obsidian.Platform.isMobile) { openAndReveal(ws, ws.getLeaf(false), file); return; }
    let best = null;
    for (const l of ws.getLeavesOfType('markdown')) {
      if (l.getRoot && l.getRoot() !== ws.rootSplit) continue;
      if (!best || (l.activeTime || 0) > (best.activeTime || 0)) best = l;
    }
    openAndReveal(ws, best || ws.getLeaf('tab'), file);
  }

  // ----- agenda: coleta compartilhada (Agenda/, Tarefas com due, calendários ICS) -----
  getAgendaItems(from, to, opts) {
    const fromMs = +from;
    const toMs = +to;
    const hidden = opts && opts.ignoreHidden ? {} : this.settings.hiddenSources;
    const items = [];
    const app = this.app;
    if (!hidden.vault || !hidden.tasks) {
      for (const f of vaultNotes(app)) {
        const isEv = f.path.startsWith(EVENTS_DIR);
        const isTask = f.path.startsWith(TASKS_DIR);
        if (!isEv && !isTask) continue;
        const fm = app.metadataCache.getFileCache(f)?.frontmatter;
        if (!fm) continue;
        const type = String(fm.type == null ? '' : fm.type).trim().toLowerCase();
        if (isEv && type === 'event' && !hidden.vault) {
          const date = normDate(fm.date);
          if (!date) continue;
          const startT = normTime(fm.start);
          const endDate = normDate(fm.end_date) || date;
          let s;
          let e;
          if (!startT) {
            s = localMs(date, '00:00');
            const last = localMs(endDate < date ? date : endDate, '00:00');
            e = new Date(last).setDate(new Date(last).getDate() + 1);
          } else {
            s = localMs(date, startT);
            const endT = normTime(fm.end);
            const endDay = endDate < date ? date : endDate;
            if (endT) e = localMs(endDay, endT);
            else if (endDay !== date) e = localMs(endDay, '23:59');
            else e = Math.max(Math.min(s + 3600000, localMs(date, '23:59')), s + 60000);
            if (e <= s && endT !== '23:59') e = s + 1800000;
          }
          if (s < toMs && Math.max(e, s + 1) > fromMs) {
            items.push({
              id: f.path, source: 'vault', title: String(fm.title || f.basename), start: s, end: e, allDay: !startT,
              kind: normKind(fm.kind), location: fm.location ? String(fm.location) : '', file: f,
              projectFile: linkTarget(fm.project) ? app.metadataCache.getFirstLinkpathDest(linkTarget(fm.project), f.path) : null,
            });
          }
        } else if (isTask && type === 'task' && !hidden.tasks) {
          const due = normDate(fm.due);
          if (!due) continue;
          const s = localMs(due, '00:00');
          const e = new Date(s).setDate(new Date(s).getDate() + 1);
          if (s < toMs && e > fromMs) {
            items.push({
              id: f.path, source: 'task', title: f.basename, start: s, end: e, allDay: true, kind: 'Tarefa',
              location: '', file: f, done: isDoneStatus(fm.status),
            });
          }
        }
      }
    }
    for (const cal of this.settings.calendars) {
      if (!cal.enabled || hidden[cal.id]) continue;
      const cache = this.settings.icsCache[cal.id];
      if (!cache || !Array.isArray(cache.events)) continue;
      for (const ev of cache.events) {
        if (isCancelledTitle(ev.title)) continue;
        if (ev.start < toMs && Math.max(ev.end, ev.start + 1) > fromMs) {
          items.push({
            id: cal.id + ':' + ev.uid + ':' + ev.start, source: 'ics', calId: cal.id, calName: cal.name, color: cal.color,
            title: ev.title, start: ev.start, end: ev.end, allDay: ev.allDay, kind: '', location: ev.location || '',
          });
        }
      }
    }
    return items.sort((a, b) => (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || a.start - b.start);
  }

  openAgendaItem(it, e) {
    if (it.file) this.openNote(it.file, e);
    else new IcsDetailModal(this.app, this, it).open();
  }

  openEventModal(pre) { new EventModal(this.app, this, pre).open(); }

  async createEventNote(d) {
    const title = String(d.title || '').trim();
    if (!title) { new obsidian.Notice('Informe um título.'); return false; }
    const vault = this.app.vault;
    try {
      const dir = EVENTS_DIR.slice(0, -1);
      if (!vault.getAbstractFileByPath(dir)) await vault.createFolder(dir);
      const safe = sanitizeName(title).slice(0, 120).trim() || 'Evento';
      const base = d.date + (d.allDay ? '' : ' ' + String(d.start).replace(':', '')) + ' ' + safe;
      let path = EVENTS_DIR + base + '.md';
      let n = 2;
      while (vault.getAbstractFileByPath(path)) path = EVENTS_DIR + base + ' ' + n++ + '.md';
      const q = (v) => JSON.stringify(String(v == null ? '' : v));
      const lines = [
        '---',
        'type: event',
        'title: ' + q(title),
        'date: ' + d.date,
        'start: ' + (d.allDay ? '""' : q(d.start)),
        'end: ' + (d.allDay ? '""' : q(d.end || '')),
        'end_date: ' + (d.endDate && d.endDate !== d.date ? d.endDate : ''),
        'kind: ' + normKind(d.kind),
        'location: ' + q(d.location || ''),
        'project: ' + q(d.project || ''),
        '---',
        '',
      ];
      if (d.body) lines.push(d.body);
      await vault.create(path, lines.join('\n'));
      new obsidian.Notice('Evento criado: ' + title);
      return true;
    } catch (e) {
      new obsidian.Notice('Erro ao criar evento: ' + (e && e.message ? e.message : e));
      return false;
    }
  }

  // ----- agenda: calendários ICS externos (somente leitura) -----
  syncStatusText(range) {
    const cals = this.settings.calendars.filter((c) => c.enabled && c.url);
    if (!cals.length) return '';
    let last = 0;
    let lo = -Infinity;
    let hi = Infinity;
    const errs = [];
    for (const c of cals) {
      const cache = this.settings.icsCache[c.id];
      if (!cache) continue;
      if (cache.lastSync > last) last = cache.lastSync;
      if (cache.error) errs.push(c.name || 'Calendário');
      if (cache.win) { lo = Math.max(lo, cache.win[0]); hi = Math.min(hi, cache.win[1]); }
    }
    let t = last ? 'Sincronizado às ' + moment(last).format('HH:mm') : 'Ainda não sincronizado';
    if (errs.length) t += ' · erro em: ' + errs.join(', ');
    if (range && isFinite(lo) && isFinite(hi) && (range.from.valueOf() < lo || range.to.valueOf() > hi)) {
      t += ' · calendários externos: ' + moment(lo).format('DD/MM/YY') + '–' + moment(hi).format('DD/MM/YY');
    }
    return t;
  }

  async syncCalendars(manual) {
    if (this.syncing) {
      if (manual) new obsidian.Notice('Sincronização já em andamento.');
      else this.syncAgain = true;
      return;
    }
    const cals = this.settings.calendars.filter((c) => c.enabled && c.url);
    if (!cals.length) {
      if (manual) new obsidian.Notice('Nenhum calendário externo configurado.');
      return;
    }
    this.syncing = true;
    let errors = 0;
    try {
      const day = moment().startOf('day');
      const winStart = day.clone().subtract(365, 'days').valueOf();
      const winEnd = day.clone().add(365, 'days').valueOf();
      for (const cal of cals) {
        const prev = this.settings.icsCache[cal.id] || { events: [], lastSync: 0, error: '' };
        const url0 = cal.url;
        let timer = null;
        let entry;
        try {
          const url = url0.trim().replace(/^webcal:\/\//i, 'https://');
          if (!/^https:\/\//i.test(url)) throw new Error('URL inválida (use https:// ou webcal://)');
          const res = await Promise.race([
            obsidian.requestUrl({ url, method: 'GET', throw: false }),
            new Promise((resolve, reject) => { timer = window.setTimeout(() => reject(new Error('tempo esgotado (30 s)')), 30000); }),
          ]);
          if (res.status >= 400) throw new Error('HTTP ' + res.status);
          const text = res.text || '';
          if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('a resposta não é um calendário ICS');
          entry = { events: parseICS(text, winStart, winEnd), lastSync: Date.now(), error: '', win: [winStart, winEnd] };
        } catch (e) {
          // nunca expor a URL (pode conter token); mantém o cache anterior
          const raw = e && e.message ? String(e.message) : '';
          const msg = raw && !/https?:|webcal:/i.test(raw) ? raw : 'falha ao baixar o calendário';
          entry = Object.assign({}, prev, { events: prev.events || [], error: msg });
          errors++;
          if (manual || prev.error !== msg) new obsidian.Notice('Agenda: erro ao atualizar "' + (cal.name || 'Calendário') + '".');
        } finally {
          if (timer) window.clearTimeout(timer);
        }
        // não grava cache de calendário removido (ou com URL alterada) durante a requisição
        if (!this.settings.calendars.includes(cal) || cal.url !== url0) continue;
        this.settings.icsCache[cal.id] = entry;
      }
      await this.saveSettings();
      if (manual && !errors) new obsidian.Notice('Calendários atualizados.');
    } finally {
      this.syncing = false;
      if (this.syncAgain) { this.syncAgain = false; window.setTimeout(() => this.syncCalendars(false), 500); }
    }
  }

  rescheduleSync() {
    if (this.syncTimer) window.clearInterval(this.syncTimer);
    const ms = Math.max(5, Number(this.settings.syncMinutes) || 30) * 60000;
    this.syncTimer = window.setInterval(() => this.syncCalendars(false), ms);
    this.registerInterval(this.syncTimer);
  }

  findCommandByName(name) {
    const cmds = this.app.commands.commands;
    for (const id of Object.keys(cmds)) {
      if (cmds[id].name === name) return id;
    }
    return null;
  }

  runQuickAdd(which) {
    const id = this.findCommandByName('QuickAdd: ' + which);
    if (!id) {
      new obsidian.Notice('Comando "QuickAdd: ' + which + '" não encontrado.');
      return;
    }
    this.app.commands.executeCommandById(id);
  }

  runShortcut(s) {
    const target = (s.target || '').trim();
    if (!target) { new obsidian.Notice('Atalho sem destino configurado.'); return; }
    if (s.type === 'url') {
      window.open(target, '_blank');
    } else if (s.type === 'file') {
      let f = this.app.vault.getAbstractFileByPath(target);
      if (!f) f = this.app.metadataCache.getFirstLinkpathDest(target, '');
      if (f instanceof obsidian.TFile) openAndReveal(this.app.workspace, this.app.workspace.getLeaf('tab'), f);
      else new obsidian.Notice('Arquivo não encontrado: ' + target);
    } else {
      let id = target;
      if (target.startsWith('name:')) id = this.findCommandByName(target.slice(5).trim());
      if (id && this.app.commands.commands[id]) this.app.commands.executeCommandById(id);
      else new obsidian.Notice('Comando não encontrado: ' + target.replace(/^name:/, ''));
    }
  }

  // ----- projetos -----
  getLinkedTasks(file) {
    const out = [];
    for (const f of vaultNotes(this.app)) {
      if (!f.path.startsWith(TASKS_DIR)) continue;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (!fm || String(fm.type == null ? '' : fm.type).trim().toLowerCase() !== 'task') continue;
      const t = taskFromFile(this.app, f, fm);
      if (t.projectFile && t.projectFile.path === file.path) out.push(t);
    }
    return out;
  }

  // ----- concessões -----
  getConcessaoTasks(tag) {
    const out = [];
    for (const f of vaultNotes(this.app)) {
      if (!f.path.startsWith(TASKS_DIR)) continue;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (!fm || String(fm.type == null ? '' : fm.type).trim().toLowerCase() !== 'task') continue;
      const t = taskFromFile(this.app, f, fm);
      if (taskMatchesTag(t, tag)) out.push(t);
    }
    return out;
  }

  // tag -> arquivo das páginas em Concessoes/
  concessaoPages() {
    const map = new Map();
    for (const f of vaultNotes(this.app)) {
      if (!f.path.startsWith(CONCESSOES_DIR)) continue;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (!fm || String(fm.type == null ? '' : fm.type).trim().toLowerCase() !== 'concessao') continue;
      const tag = String(fm.tag == null ? '' : fm.tag).trim().replace(/^#/, '');
      if (tag && !map.has(tag)) map.set(tag, f);
    }
    return map;
  }

  findConcessaoPage(tag) { return this.concessaoPages().get(tag) || null; }

  async ensureConcessaoPage(tag, nameOverride) {
    const found = this.findConcessaoPage(tag);
    if (found) return found;
    const info = concessaoInfer(tag);
    if (!info) { new obsidian.Notice('Tag de concessão inválida.'); return null; }
    const vault = this.app.vault;
    const name = sanitizeName(nameOverride || info.name).slice(0, 120).trim();
    if (!name) return null;
    try {
      const dir = CONCESSOES_DIR.slice(0, -1);
      if (!vault.getAbstractFileByPath(dir)) await vault.createFolder(dir);
      const path = CONCESSOES_DIR + name + '.md';
      const ex = vault.getAbstractFileByPath(path);
      if (ex instanceof obsidian.TFile) return ex; // criada há instantes (cache ainda sem frontmatter)
      return await vault.create(path, buildConcessaoContent({ tag, grupo: info.grupo }));
    } catch (e) {
      new obsidian.Notice('Erro ao criar a página da concessão: ' + (e && e.message ? e.message : e));
      return null;
    }
  }

  async openConcessao(tag, projectFile) {
    const f = await this.ensureConcessaoPage(tag);
    if (!f) return;
    lastProjectContext = projectFile ? { page: f.path, project: projectFile.path, name: projectFile.basename, at: Date.now() } : null;
    this.openNote(f);
  }

  async toggleProjectItem(file, line, expectedRaw) {
    let ok = false;
    await this.app.vault.process(file, (content) => {
      const r = toggleLineInContent(content, line, expectedRaw);
      if (r == null) return content;
      ok = true;
      return r;
    });
    if (!ok) new obsidian.Notice('A nota mudou; a ação não foi alterada. Tente de novo.');
    return ok;
  }

  async addProjectAction(file, text, names) {
    try {
      await this.app.vault.process(file, (content) => appendActionToContent(content, text, names));
      new obsidian.Notice('Ação adicionada.');
      return true;
    } catch (e) {
      new obsidian.Notice('Erro ao adicionar ação: ' + (e && e.message ? e.message : e));
      return false;
    }
  }

  async insertProjectPanel(file, kind) {
    let changed = false;
    await this.app.vault.process(file, (content) => {
      const r = (kind === 'task' ? applyTaskPanel : applyProjectPanel)(content);
      if (r == null) return content;
      changed = true;
      return r;
    });
    new obsidian.Notice(changed ? 'Painel inserido.' : 'A nota já tem o painel.');
  }

  async createTaskNote(d) {
    const name = sanitizeName(d.title || '').slice(0, 200).trim();
    if (!name) return false;
    const vault = this.app.vault;
    try {
      const dir = TASKS_DIR.slice(0, -1);
      if (!vault.getAbstractFileByPath(dir)) await vault.createFolder(dir);
      let path = TASKS_DIR + name + '.md';
      let n = 2;
      while (vault.getAbstractFileByPath(path)) path = TASKS_DIR + name + ' ' + n++ + '.md';
      const status = normTaskStatus(d.status);
      const content = buildTaskContent({
        status,
        priority: d.priority,
        due: d.due,
        project: d.project,
        created: moment().format('YYYY-MM-DD'),
        aguardando: status === 'Impedimento' ? String(d.aguardando || '').trim() : '',
        tags: d.tags,
        servidor: d.servidor,
        name: path.slice(TASKS_DIR.length, -3),
      });
      await vault.create(path, content);
      new obsidian.Notice('Tarefa criada: ' + name);
      return true;
    } catch (e) {
      new obsidian.Notice('Erro ao criar tarefa: ' + (e && e.message ? e.message : e));
      return false;
    }
  }

  // ---------- sincronização (plugin) ----------
  syncSecretId() { return 'central-sync-token'; }

  async loadSync(saved) {
    const s = Object.assign({ enabled: false, url: '', token: '', device: '', minutes: 5, excludes: '', syncPlugins: true }, saved && saved.sync);
    s.minutes = Math.max(1, Number(s.minutes) || 5);
    let migrate = false;
    if (!s.device) {
      const P = obsidian.Platform || {};
      const mobile = !!(P.isMobile || P.isMobileApp || P.isAndroidApp || P.isIosApp);
      s.device = (mobile ? 'celular' : 'desktop') + '-' + Math.random().toString(36).slice(2, 6);
      migrate = true;
    }
    {
      const P = obsidian.Platform || {};
      if ((P.isMobile || P.isMobileApp || P.isAndroidApp || P.isIosApp) && /^desktop-/.test(s.device)) { s.device = s.device.replace(/^desktop-/, 'celular-'); migrate = true; }
    }
    const st = this.secretStore();
    if (st && s.secret) {
      try { const v = await st.getSecret(this.syncSecretId()); s.token = typeof v === 'string' ? v : ''; } catch (e) { s.token = ''; }
    } else if (st && s.token) migrate = true;
    delete s.secret;
    this.settings.sync = s;
    if (migrate) await this.saveData(this.persistable());
  }

  syncHost() {
    try { return new URL(String(this.settings.sync.url).trim()).host; } catch (e) { return 'servidor'; }
  }

  syncSanitize(m) {
    let t = String(m || 'erro');
    const s = this.settings.sync;
    for (const x of [s.token, s.url && s.url.trim()]) if (x) t = t.split(x).join('***');
    return t;
  }

  syncHttp() {
    return async (o) => {
      const s = this.settings.sync;
      const base = s.url.trim().replace(/\/+$/, '');
      const headers = Object.assign({}, o.headers);
      if (!o.noAuth) headers.Authorization = 'Bearer ' + s.token;
      let timer;
      const timeout = new Promise((_, rej) => { timer = window.setTimeout(() => rej(new Error('tempo esgotado')), syncTimeoutMs(o.size)); });
      try {
        const r = await Promise.race([
          obsidian.requestUrl({ url: base + o.path, method: o.method, headers, body: o.body, contentType: o.contentType, throw: false }),
          timeout,
        ]);
        const hs = {};
        for (const k of Object.keys(r.headers || {})) hs[k.toLowerCase()] = r.headers[k];
        const isFile = o.method === 'GET' && o.path.startsWith('/v1/file');
        let json = null;
        if (!isFile) { try { json = r.json; } catch (e) { json = null; } }
        return { status: r.status, json, arrayBuffer: isFile && r.status === 200 ? r.arrayBuffer : null, headers: hs };
      } catch (e) {
        throw new Error(this.syncSanitize(e && e.message));
      } finally { window.clearTimeout(timer); }
    };
  }

  syncStatePath() { return this.app.vault.configDir + '/plugins/' + this.manifest.id + '/sync-state.json'; }

  async loadSyncState() {
    const ad = this.app.vault.adapter;
    const p = this.syncStatePath();
    for (const f of [p, p + '.tmp']) {
      try {
        if (await ad.exists(f)) {
          const o = JSON.parse(await ad.read(f));
          if (o && typeof o === 'object') return o;
        }
      } catch (e) { /* corrompido: tenta o próximo */ }
    }
    return {};
  }

  async saveSyncState() {
    const ad = this.app.vault.adapter;
    const p = this.syncStatePath();
    const tmp = p + '.tmp';
    try {
      await ad.write(tmp, JSON.stringify(this.syncState || {}));
      try { await ad.rename(tmp, p); } catch (e) {
        try { if (await ad.exists(p)) await ad.remove(p); } catch (e2) { /* ignora */ }
        await ad.rename(tmp, p);
      }
    } catch (e) { /* ignora */ }
  }

  syncDeps(state, opts) {
    const ad = this.app.vault.adapter;
    const mk = async (dir) => {
      if (!dir || await ad.exists(dir)) return;
      const i = dir.lastIndexOf('/');
      if (i > 0) await mk(dir.slice(0, i));
      try { await ad.mkdir(dir); } catch (e) { if (!(await ad.exists(dir))) throw e; }
    };
    return {
      state,
      device: this.settings.sync.device,
      excludes: parseExcludes(this.settings.sync.excludes),
      configDir: this.app.vault.configDir,
      warned: this.syncWarned,
      noPluginCode: !this.settings.sync.syncPlugins,
      confirmDeletions: !!(opts && opts.confirmDeletions),
      confirmPlugins: (ids) => new Promise((res) => new PluginCodeModal(this.app, ids, res).open()),
      persist: () => this.saveSyncState(),
      now: () => new Date(),
      notice: (m) => new obsidian.Notice(m),
      sha256: sha256Hex,
      http: this.syncHttp(),
      isBusy: (p) => {
        const f = this.app.workspace.getActiveFile();
        return !!f && f.path === p && Date.now() - (this.syncTouched[p] || 0) < 2000;
      },
      fs: buildSyncFs(this.app, { restartHint: () => this.restartHint() }),
      raw: {
        mkdirp: mk,
        writeBinary: (p, buf) => ad.writeBinary(p, buf),
        exists: (p) => ad.exists(p),
        list: async (p) => { const r = await ad.list(p); return { files: r.files || [], folders: r.folders || [] }; },
        rmdir: (p, rec) => ad.rmdir(p, rec),
      },
    };
  }

  restartHint() {
    if (this.restartHinted) return;
    this.restartHinted = true;
    new obsidian.Notice('Reinicie o Obsidian para ver os arquivos recebidos.');
  }

  // Arquivos que existem no disco (e na base do sync) mas não no índice do Obsidian.
  async reindexReceived() {
    const vault = this.app.vault;
    const ad = vault.adapter;
    const cfg = vault.configDir;
    const state = this.syncState || await this.loadSyncState();
    let missing = 0;
    let fixed = 0;
    for (const p of Object.keys(state.base || {})) {
      if (p === cfg || p.startsWith(cfg + '/') || p.startsWith('.trash/')) continue;
      if (vault.getAbstractFileByPath(p) || !(await ad.exists(p))) continue;
      missing++;
      if (await reconcileIndexed(this.app, p)) fixed++;
    }
    if (!missing) new obsidian.Notice('Todos os arquivos sincronizados já estão no índice.');
    else if (fixed === missing) new obsidian.Notice('Reindexados ' + fixed + ' arquivo(s).');
    else { this.restartHint(); }
  }

  setSyncStatus(patch) {
    this.syncStatus = Object.assign({}, this.syncStatus, patch);
    for (const fn of Array.from(this.syncSubs)) { if (fn() === false) this.syncSubs.delete(fn); }
  }

  syncStatusText() {
    const st = this.syncStatus || {};
    const parts = [];
    if (st.state === 'syncing') parts.push('Sincronizando...');
    if (st.at) {
      parts.push('Última sincronização: ' + moment(st.at).format('DD/MM HH:mm'));
      const x = st.stats;
      if (x) parts.push('enviados ' + x.pushed + ', baixados ' + x.pulled + ', removidos ' + (x.deletedLocal + x.deletedRemote) + ', conflitos ' + x.conflicts + (x.postponed ? ', adiados ' + x.postponed : ''));
    }
    if (st.error) parts.push('Erro: ' + st.error);
    return parts.length ? parts.join(' - ') : 'Ainda não sincronizado.';
  }

  bindSyncBadge(el) {
    let first = true;
    const paint = () => {
      if (!first && !el.isConnected) return false;
      first = false;
      const st = this.syncStatus || {};
      const state = st.state || 'idle';
      el.className = 'central-sync-badge is-' + state;
      el.style.display = this.settings.sync.enabled ? '' : 'none';
      el.setText(state === 'syncing' ? 'Sincronizando' : state === 'error' ? 'Erro de sincronização' : st.at ? 'Sincronizado ' + moment(st.at).format('HH:mm') : 'Sincronizar');
      el.setAttr('title', this.syncStatusText());
      return true;
    };
    el.addEventListener('click', () => this.runSync(true));
    this.syncSubs.add(paint);
    paint();
    return () => this.syncSubs.delete(paint);
  }

  async runSync(manual, opts) {
    const s = this.settings.sync;
    this.vaultSyncLastTick = Date.now();
    if (!s.enabled) { if (manual) new obsidian.Notice('Ative a sincronização nas configurações do Trabalho.'); return; }
    if (!/^https?:\/\//i.test(String(s.url).trim()) || !s.token) {
      this.setSyncStatus({ state: 'error', error: 'Configure a URL e o token.' });
      if (manual) new obsidian.Notice('Sincronização: configure a URL e o token.');
      return;
    }
    if (this.syncRunning) {
      this.syncQueued = true;
      if (manual) new obsidian.Notice('Sincronização já em andamento.');
      return;
    }
    this.syncRunning = true;
    for (const k of Object.keys(this.syncTouched)) if (Date.now() - this.syncTouched[k] > 60000) delete this.syncTouched[k];
    this.setSyncStatus({ state: 'syncing' });
    let prevErr = this.syncStatus.error;
    try {
      const key = (await sha256Hex(new TextEncoder().encode(String(s.url).trim()).buffer)).slice(0, 16);
      let state = this.syncState || await this.loadSyncState();
      if (state.server !== key) state = { server: key };
      this.syncState = state;
      const stats = await new SyncEngine(this.syncDeps(state, opts)).run();
      await this.saveSyncState();
      const err = stats.errors.length ? this.syncSanitize(stats.errors[0]) + (stats.errors.length > 1 ? ' (+' + (stats.errors.length - 1) + ')' : '') : '';
      this.setSyncStatus({ state: err ? 'error' : 'ok', at: Date.now(), stats, error: err });
      if (err && (manual || err !== prevErr)) new obsidian.Notice('Sincronização com falhas em ' + this.syncHost() + '. Veja o status nas configurações.');
      else if (manual) new obsidian.Notice('Sincronizado: enviados ' + stats.pushed + ', baixados ' + stats.pulled + '.');
      if (stats.pluginUpdated) new obsidian.Notice('Plugin atualizado pela sincronização — recarregue o Obsidian');
      if (stats.postponed) this.syncDebounced();
    } catch (e) {
      await this.saveSyncState();
      const msg = this.syncSanitize(e && e.message);
      this.setSyncStatus({ state: 'error', error: msg });
      if (manual || msg !== prevErr) new obsidian.Notice('Sincronização falhou (' + this.syncHost() + '): ' + msg);
    } finally {
      this.syncRunning = false;
      if (this.syncQueued) { this.syncQueued = false; window.setTimeout(() => this.runSync(false), 500); }
    }
  }

  async testSyncConnection() {
    const host = this.syncHost();
    try {
      const http = this.syncHttp();
      const h = await http({ method: 'GET', path: '/v1/health', noAuth: true });
      if (h.status !== 200) { new obsidian.Notice('Servidor ' + host + ' respondeu HTTP ' + h.status + ' no health.'); return; }
      const m = await http({ method: 'GET', path: '/v1/manifest?since=999999999999' });
      if (m.status === 401) new obsidian.Notice('Token inválido.');
      else if (m.status === 503) new obsidian.Notice('Worker sem token configurado — rode wrangler secret put SYNC_TOKEN');
      else if (m.status !== 200) new obsidian.Notice('Manifest em ' + host + ' respondeu HTTP ' + m.status + '.');
      else new obsidian.Notice('Conexão OK com ' + host + '.');
    } catch (e) {
      new obsidian.Notice('Falha ao conectar em ' + host + ': ' + this.syncSanitize(e && e.message));
    }
  }

  rescheduleVaultSync() {
    if (this.vaultSyncTimer) window.clearInterval(this.vaultSyncTimer);
    const ms = Math.max(1, Number(this.settings.sync.minutes) || 5) * 60000;
    this.vaultSyncMs = ms;
    if (!this.vaultSyncLastTick) this.vaultSyncLastTick = Date.now();
    // Em segundo plano (minimizado, outra janela em foco, app do celular fechado na tela) não consulta o servidor:
    // economiza requisições. Edições locais continuam subindo pelo debounce de onVaultChange.
    this.vaultSyncTimer = window.setInterval(() => {
      if (!this.settings.sync.enabled || this.appInBackground()) return;
      this.vaultSyncLastTick = Date.now();
      this.runSync(false);
    }, ms);
    this.registerInterval(this.vaultSyncTimer);
    if (!this.vaultSyncFgHooked) {
      this.vaultSyncFgHooked = true;
      // Ao voltar para o app, sincroniza na hora se a última consulta já passou do intervalo.
      const onForeground = () => {
        if (!this.settings.sync.enabled || this.appInBackground()) return;
        if (Date.now() - (this.vaultSyncLastTick || 0) < (this.vaultSyncMs || 300000)) return;
        this.vaultSyncLastTick = Date.now();
        this.runSync(false);
      };
      this.registerDomEvent(document, 'visibilitychange', onForeground);
      this.registerDomEvent(window, 'focus', onForeground);
    }
  }

  appInBackground() {
    return document.visibilityState === 'hidden' || (typeof document.hasFocus === 'function' && !document.hasFocus());
  }

  onVaultChange(file, oldPath) {
    if (!file) return;
    const s = this.settings.sync;
    this.syncTouched[file.path] = Date.now();
    if (oldPath) this.syncTouched[oldPath] = Date.now();
    if (!s.enabled || this.syncRunning) return;
    const ex = parseExcludes(s.excludes);
    const cfg = this.app.vault.configDir;
    const o = { noPluginCode: !s.syncPlugins };
    if ([file.path, oldPath].some((p) => p && !isSyncExcluded(p, ex, cfg, o))) this.syncDebounced();
  }

  // Registrar impedimento: concessão (opcional) → servidor (opcional) → tarefa em Impedimento.
  registerImpedimento() {
    new ConcessaoPickModal(this.app, this, { allowNone: true, placeholder: 'Impedimento em qual concessão?' }, (c) => {
      const open = (srv) => {
        const name = c ? c.file.basename : '';
        const title = 'Impedimento' + (srv ? ' ' + srv.nome : '') + (name ? ' — ' + name : '');
        const pre = { title, priority: 'Alta', status: 'Impedimento', pickProject: true };
        if (c && c.tag) pre.tags = [c.tag];
        if (srv) pre.servidor = srv.nome;
        const ctx = lastProjectContext && Date.now() - lastProjectContext.at < 30 * 60000 ? this.app.vault.getAbstractFileByPath(lastProjectContext.project) : null;
        new TaskModal(this.app, this, ctx instanceof obsidian.TFile ? ctx : null, pre).open();
      };
      if (c && c.servidores && c.servidores.length) new ServerPickModal(this.app, c.servidores, open).open();
      else open(null);
    }).open();
  }

  quickCapture(rawTitle) { return this.createTaskNote({ title: rawTitle }); }
};

if (typeof module !== 'undefined') {
  module.exports.__test = { parseICS, resolveTz, zonedToMs, classifyProjectItems, toggleLineInContent, appendActionToContent, applyProjectPanel, applyTaskPanel, applyPanel, escapeBlockMarkers, isTodayFlag, setTaskStatus, taskProgress, normTaskStatus, isImpedStatus, compareTasks, buildTaskContent, weeklyStats, perfSummary, doneByProject, projectEta, addDaysStr, isoWeekStart, daysBetween, tagIsUnder, concessaoParts, concessaoInfer, taskMatchesTag, normServers, normDetalhes, setListItem, removeListItem, serverImpediments, concessaoCounts, buildConcessaoTree, buildConcessaoContent, sameServer, slugify, tagLabel, taskTags, decide, isSyncExcluded, isSafeSyncPath, nfc, pluginCodeId, syncTimeoutMs, buildSyncFs, reconcileIndexed, parseExcludes, conflictName, SyncEngine, sha256Hex, globToRegExp, syncStamp };
}
