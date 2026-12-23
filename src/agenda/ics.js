import { pad2 } from 'obsidian-kit';
import { isCancelledTitle } from '../domain/tasks.js';

export function normKind(k) {
  const s = String(k == null ? '' : k).trim().toLowerCase();
  if (s.startsWith('imped')) return 'Impedimento';
  if (s.startsWith('reuni')) return 'Reunião';
  if (s === 'folga') return 'Folga';
  return 'Compromisso';
}

export function localMs(dateStr, timeStr) {
  const d = dateStr.split('-').map(Number);
  const t = (timeStr || '00:00').split(':').map(Number);
  return new Date(d[0], d[1] - 1, d[2], t[0], t[1]).getTime();
}

export function addHour(t) {
  const p = t.split(':').map(Number);
  return p[0] + 1 > 23 ? '23:59' : pad2(p[0] + 1) + ':' + pad2(p[1]);
}

export function newCalId() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

export const WIN_TZ = {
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

export const tzFmtCache = new Map();

// Retorna o nome IANA utilizável ou null (desconhecido = horário local).
export function resolveTz(name) {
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

export function tzOffsetMs(ts, tz) {
  const parts = {};
  for (const p of tzFmtCache.get(tz).formatToParts(new Date(ts))) parts[p.type] = p.value;
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return asUtc - Math.floor(ts / 1000) * 1000;
}

// Hora "de parede" no fuso tz -> instante (ms).
export function zonedToMs(y, mo, d, h, mi, s, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let r = guess - tzOffsetMs(guess, tz);
  r = guess - tzOffsetMs(r, tz);
  return r;
}

// tz: 'Z' = UTC, null = local, senão IANA.
export function wallToMs(w, tz) {
  if (tz === 'Z') return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  if (tz) return zonedToMs(w.y, w.mo, w.d, w.h, w.mi, w.s, tz);
  return new Date(w.y, w.mo - 1, w.d, w.h, w.mi, w.s).getTime();
}

export function parseIcsDate(value, params) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(value).trim());
  if (!m) return null;
  const allDay = m[4] === undefined || String(params.VALUE || '').toUpperCase() === 'DATE';
  const w = { y: +m[1], mo: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0) };
  let tz = null;
  if (m[7]) tz = 'Z';
  else if (params.TZID) tz = resolveTz(params.TZID);
  return { allDay, w, tz, ms: allDay ? new Date(w.y, w.mo - 1, w.d).getTime() : wallToMs(w, tz) };
}

export function splitUnquoted(str, sep) {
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

export function parseIcsLine(line) {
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

export function icsUnescape(v) {
  return String(v || '').replace(/\\([nN,;\\])/g, (m, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

export function parseVEvents(text) {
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

export const DOW = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

export function parseRRule(value) {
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

export function parseDuration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v).trim().toUpperCase());
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const days = (+m[2] || 0) * 7 + (+m[3] || 0);
  const ms = ((+m[4] || 0) * 3600 + (+m[5] || 0) * 60 + (+m[6] || 0)) * 1000;
  return { days: sign * days, ms: sign * ms };
}

export function buildIcsEvent(props) {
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

export function dayNum(y, mo, d) { return Math.floor(Date.UTC(y, mo - 1, d) / 86400000); }

export function dayYMD(n) {
  const dt = new Date(n * 86400000);
  return { y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: dt.getUTCDate(), dow: dt.getUTCDay() };
}

export function daysInMonth(y, mo) { return new Date(Date.UTC(y, mo, 0)).getUTCDate(); }

export function monthDays(y, mo, rule, defDay) {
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

export function periodDays(rule, s, k) {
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

export function instanceBounds(ev, dn) {
  const s = ev.start;
  const c = dayYMD(dn);
  if (s.allDay) {
    return [new Date(c.y, c.mo - 1, c.d).getTime(), new Date(c.y, c.mo - 1, c.d + ev.spanDays).getTime()];
  }
  const st = wallToMs({ y: c.y, mo: c.mo, d: c.d, h: s.w.h, mi: s.w.mi, s: s.w.s }, s.tz);
  return [st, st + ev.durMs];
}

export function overlaps(st, en, winStart, winEnd) { return st < winEnd && Math.max(en, st + 1) > winStart; }

export function expandEvent(ev, winStart, winEnd, skip) {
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
export function parseICS(text, winStart, winEnd) {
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
