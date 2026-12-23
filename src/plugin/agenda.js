import * as obsidian from 'obsidian';
import { linkTarget, normDate, normTime, sanitizeName, vaultNotes } from 'obsidian-kit';
import { localMs, normKind, parseICS } from '../agenda/ics.js';
import { EVENTS_DIR, TASKS_DIR, moment } from '../constants.js';
import { isAgendaTaskStatus, isCancelledTitle, isDoneStatus } from '../domain/tasks.js';
import { folgaDays } from '../domain/calendar.js';
import { EventModal, IcsDetailModal } from '../modals/event.js';

export class AgendaMethods {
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
          if (isDoneStatus(fm.status)) continue; // concluídos saem da agenda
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
          if (!isAgendaTaskStatus(fm.status)) continue; // concluídas e impedimentos saem da agenda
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

  // Folgas do vault (nota de evento com kind Folga, sem horário), mesmo com a fonte Agenda oculta.
  getFolgas() {
    const list = [];
    for (const f of vaultNotes(this.app)) {
      if (!f.path.startsWith(EVENTS_DIR)) continue;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (!fm || String(fm.type || '').trim().toLowerCase() !== 'event' || normKind(fm.kind) !== 'Folga') continue;
      const date = normDate(fm.date);
      if (!date || normTime(fm.start) || isDoneStatus(fm.status)) continue;
      list.push({ date, endDate: normDate(fm.end_date), name: String(fm.title || f.basename.replace(/^\d{4}-\d{2}-\d{2}\s*/, '')) });
    }
    return folgaDays(list);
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
      const allDay = d.allDay || normKind(d.kind) === 'Folga';
      const safe = sanitizeName(title).slice(0, 120).trim() || 'Evento';
      const base = d.date + (allDay ? '' : ' ' + String(d.start).replace(':', '')) + ' ' + safe;
      let path = EVENTS_DIR + base + '.md';
      let n = 2;
      while (vault.getAbstractFileByPath(path)) path = EVENTS_DIR + base + ' ' + n++ + '.md';
      const q = (v) => JSON.stringify(String(v == null ? '' : v));
      const lines = [
        '---',
        'type: event',
        'title: ' + q(title),
        'date: ' + d.date,
        'start: ' + (allDay ? '""' : q(d.start)),
        'end: ' + (allDay ? '""' : q(d.end || '')),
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
  calendarStatusText(range) {
    const enabled = this.settings.calendars.filter((c) => c.enabled);
    const cals = enabled.filter((c) => c.url);
    const missing = enabled.filter((c) => !c.url).map((c) => c.name || 'Calendário');
    const noUrl = missing.length ? 'URL não encontrada em: ' + missing.join(', ') + ' (cole nas configurações)' : '';
    if (!cals.length) return noUrl;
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
    let t = last ? 'Sincronizado às ' + moment(last).format(moment(last).isSame(moment(), 'day') ? 'HH:mm' : 'DD/MM HH:mm') : 'Ainda não sincronizado';
    if (errs.length) t += ' · erro em: ' + errs.join(', ');
    if (noUrl) t += ' · ' + noUrl;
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
    const missing = this.settings.calendars.filter((c) => c.enabled && !c.url);
    // no automático avisa uma vez por sessão
    if (missing.length && (manual || !this.missingUrlWarned)) {
      this.missingUrlWarned = true;
      new obsidian.Notice('Agenda: URL não encontrada em ' + missing.map((c) => '"' + (c.name || 'Calendário') + '"').join(', ') + '. Cole novamente nas configurações.');
    }
    if (!cals.length) {
      if (manual && !missing.length) new obsidian.Notice('Nenhum calendário externo configurado.');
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
}
