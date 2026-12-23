import * as obsidian from 'obsidian';
import { MONTHS, MONTHS_ABBR, WEEKDAYS, longDate, pad2, safeColor } from 'obsidian-kit';
import { dayItemsOf, itemKey, itemTimeLabel, renderItemChip } from '../agenda/items.js';
import { dayOffName, isDiaUtil } from '../domain/calendar.js';
import { AGENDA_TYPE, KIND_ICON, moment } from '../constants.js';

export class CentralAgendaView extends obsidian.ItemView {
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
    this.folgas = this.plugin.getFolgas();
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
    const st = plugin.calendarStatusText(range);
    if (st) row.createSpan({ cls: 'central-ag-status', text: st });
  }

  // Marca dia não útil e devolve o nome do feriado/folga ('' se não houver).
  markOff(el, day) {
    const date = day.format('YYYY-MM-DD');
    if (!isDiaUtil(date, this.folgas)) el.addClass('is-off');
    return dayOffName(date, this.folgas);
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
      const off = this.markOff(cell, day);
      if (off) cell.createSpan({ cls: 'central-off-name', text: off, attr: { title: off } });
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
      const off = this.markOff(h, p.d);
      if (off) h.createSpan({ cls: 'central-off-name', text: off, attr: { title: off } });
      if (days.length > 1) h.addEventListener('click', () => this.goDay(p.d));
    }

    const all = sticky.createDiv({ cls: 'central-tg-row central-tg-allday' });
    all.createDiv({ cls: 'central-tg-gutter', text: 'dia todo' });
    for (const p of per) {
      const cell = all.createDiv({ cls: 'central-tg-allcell' });
      this.markOff(cell, p.d);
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
      this.markOff(col, p.d);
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
      const off = dayOffName(d.format('YYYY-MM-DD'), this.folgas);
      if (!its.length && !off) continue;
      any = true;
      const grp = card.createDiv({ cls: 'central-aglist-day' });
      const h = grp.createDiv({ cls: 'central-aglist-head' });
      h.createSpan({ text: longDate(d) });
      this.markOff(grp, d);
      if (off) h.createSpan({ cls: 'central-off-name', text: off });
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
