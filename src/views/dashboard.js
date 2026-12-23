import * as obsidian from 'obsidian';
import { fmt1, greeting, groupedBars, hBars, lineChart, longDate, normDate, safeColor, sanitizeName, vaultNotes } from 'obsidian-kit';
import { dayItemsOf, fmtHM, itemKey } from '../agenda/items.js';
import { dayOffName } from '../domain/calendar.js';
import { PROJECT_AREAS, projectArea, KIND_ICON, PRIORITY_LABEL, PROJECTS_DIR, RESUMOS_BASE, RESUMOS_DIR, TASKS_DIR, VIEW_TYPE, moment } from '../constants.js';
import { doneByProject, perfSummary, projectEta, weeklyStats } from '../domain/stats.js';
import { compareTasks, dueLabel, normProjectStatus, setTaskStatus, taskFromFile, taskProgress } from '../domain/tasks.js';
import { makeRowOpenable, renderEtaChip, renderTagChips } from '../ui/chips.js';

export class CentralView extends obsidian.ItemView {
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
        const t = taskFromFile(app, f, fm);
        t.fmArea = fm.area == null ? '' : String(fm.area).trim();
        tasks.push(t);
      } else if (type === 'project' && f.path.startsWith(PROJECTS_DIR)) {
        projects.push({ file: f, area: projectArea(fm), name: f.basename, status: normProjectStatus(fm.status), prazo: normDate(fm.prazo) || normDate(fm.due), done: 0, total: 0, cache });
      }
    }
    const pArea = new Map(projects.map((p) => [p.file.path, p.area]));
    for (const t of tasks) t.area = t.projectFile && pArea.has(t.projectFile.path) ? pArea.get(t.projectFile.path) : t.fmArea === 'Pessoal' ? 'Pessoal' : 'Trabalho';
    const scope = this.plugin.settings.dashArea;
    if (scope) {
      for (const list of [tasks, projects]) for (let i = list.length - 1; i >= 0; i--) if (list[i].area !== scope) list.splice(i, 1);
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
    const tabs = left.createDiv({ cls: 'central-tabs central-area-tabs' });
    for (const [v, label] of [['', 'Tudo']].concat(PROJECT_AREAS.map((a) => [a, a]))) {
      const b = tabs.createEl('button', { cls: 'central-tab' + (this.plugin.settings.dashArea === v ? ' is-active' : ''), text: label });
      b.addEventListener('click', async () => { this.plugin.settings.dashArea = v; await this.plugin.saveSettings(); this.render(); });
    }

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
    const off = dayOffName(moment().format('YYYY-MM-DD'), plugin.getFolgas());
    if (off) head.createSpan({ cls: 'central-off-name', text: off });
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
      .sort((a, b) => this.favRank(b) - this.favRank(a) || compareTasks(a, b, today));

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
      if (t.id) row.createSpan({ cls: 'central-task-id', text: '#' + t.id });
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
      if (t.imped) meta.createSpan({ cls: 'central-pill central-p-urgente', text: t.impedLabel, attr: { title: t.aguardando ? 'Aguardando: ' + t.aguardando : 'Impedimento' } });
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
    const sorted = data.projects.slice().sort((a, b) => this.plugin.isFavProject(b.file.path) - this.plugin.isFavProject(a.file.path) || order[a.status] - order[b.status] || a.name.localeCompare(b.name));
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

  favRank(t) { return t.projectFile && this.plugin.isFavProject(t.projectFile.path) ? 1 : 0; }

  projectCard(parent, p) {
    const c = parent.createDiv({ cls: 'central-project' });
    const top = c.createDiv({ cls: 'central-project-top' });
    const fav = this.plugin.isFavProject(p.file.path);
    const sb = top.createSpan({ cls: 'central-fav' + (fav ? ' is-on' : ''), attr: { 'aria-label': fav ? 'Tirar dos favoritos deste dispositivo' : 'Favoritar neste dispositivo' } });
    obsidian.setIcon(sb, 'star');
    sb.addEventListener('click', async (e) => { e.stopPropagation(); await this.plugin.toggleFavProject(p.file.path); this.render(); });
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
    groupedBars(a, labels, [
      { values: wk.map((w) => w.created), cls: 'pf-bar-muted', name: 'criadas' },
      { values: wk.map((w) => w.done), cls: 'pf-bar-accent', name: 'concluídas' },
    ], 'Tarefas criadas e concluídas por semana');

    lineChart(cell('Tarefas em aberto'), labels, wk.map((w) => w.open), 'em aberto', 'Tarefas em aberto ao fim de cada semana');

    const c = cell('Concluídas por projeto (30 dias)');
    const rows = doneByProject(tasks, today, 30, 6);
    if (rows.length) hBars(c, rows, 'Tarefas concluídas por projeto nos últimos 30 dias');
    else c.createDiv({ cls: 'central-empty-text', text: 'Nenhuma tarefa concluída nos últimos 30 dias.' });

    const d = cell('Tempo médio até concluir');
    if (wk.some((w) => w.lead != null)) {
      groupedBars(d, labels, [{ values: wk.map((w) => w.lead), cls: 'pf-bar-accent', name: 'tempo médio', fmt: (v) => fmt1(v) + ' d' }], 'Tempo médio até concluir, por semana');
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
