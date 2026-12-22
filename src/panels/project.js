import * as obsidian from 'obsidian';
import { escapeBlockMarkers, normDate } from 'obsidian-kit';
import { renderItemChip } from '../agenda/items.js';
import { CONCESSOES_DIR, EVENTS_DIR, PRIORITY_LABEL, PROJECTS_DIR, PROJECT_STATUSES, SERVICES_DIR, TASKS_DIR, moment, PROJECT_AREAS, projectArea } from '../constants.js';
import { buildConcessaoTree } from '../domain/concessao.js';
import { filterServices } from '../domain/services.js';
import { projectEta } from '../domain/stats.js';
import { classifyProjectItems, compareTasks, dueLabel, isDoneStatus, kindSlug, normProjectStatus, setTaskStatus, taskProgress } from '../domain/tasks.js';
import { ConcessaoPickModal, NewConcessaoModal } from '../modals/concessao.js';
import { TaskModal } from '../modals/task.js';
import { makeRowOpenable, renderEtaChip, renderTagChips } from '../ui/chips.js';
import { renderServicesCard } from '../ui/services.js';

export class ProjectPanel extends obsidian.MarkdownRenderChild {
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
    const rel = (f) => f && (f.path === this.sourcePath || f.path.startsWith(TASKS_DIR) || f.path.startsWith(EVENTS_DIR) || f.path.startsWith(PROJECTS_DIR) || f.path.startsWith(CONCESSOES_DIR) || f.path.startsWith(SERVICES_DIR));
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
    const fav = plugin.isFavProject(file.path);
    const fb = head.createEl('button', { cls: 'central-small-btn central-tp-star' + (fav ? ' is-on' : ''), attr: { title: 'Favorito só neste dispositivo' } });
    obsidian.setIcon(fb.createSpan({ cls: 'central-tp-staricon' }), 'star');
    fb.createSpan({ text: 'Favorito' });
    fb.addEventListener('click', async () => { await plugin.toggleFavProject(file.path); this.refresh(); });
    const asel = head.createEl('select', { cls: 'dropdown central-pp-area', attr: { title: 'Área' } });
    const area = projectArea(fm);
    for (const a of PROJECT_AREAS) { const o = asel.createEl('option', { text: a, value: a }); if (a === area) o.selected = true; }
    asel.addEventListener('change', async () => { await app.fileManager.processFrontMatter(file, (f) => { f.area = asel.value; }); asel.blur(); });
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

    // serviços (servidor, pasta, portas) do projeto
    {
      const allSvc = plugin.getServices();
      renderServicesCard(root, plugin, filterServices(allSvc, { project: file.path }), allSvc, { projectFile: file });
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
      if (t.id) body.createSpan({ cls: 'central-task-id', text: '#' + t.id });
      const a = body.createEl('a', { cls: 'central-pp-tasktitle', text: t.title });
      a.addEventListener('click', (e) => { e.preventDefault(); this.plugin.openNote(t.file, e); });
      if (t.aguardando) body.createDiv({ cls: 'central-pp-aguardando', text: 'Aguardando: ' + t.aguardando });
      if (t.servidor) body.createDiv({ cls: 'central-pp-aguardando', text: 'Servidor: ' + t.servidor });
      const meta = r.createDiv({ cls: 'central-task-meta' });
      renderTagChips(meta, t.tags);
      if (t.imped && !t.done) meta.createSpan({ cls: 'central-pill central-p-urgente', text: t.impedLabel });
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
