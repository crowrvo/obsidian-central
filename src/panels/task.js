import * as obsidian from 'obsidian';
import { PromptModal, linkTarget, normDate, vaultNotes } from 'obsidian-kit';
import { renderItemChip } from '../agenda/items.js';
import { PRIORITY_LABEL, PROJECTS_DIR, TASK_AREAS, TASK_SECTIONS, moment } from '../constants.js';
import { classifyProjectItems, daysText, impedPeriod, isDoneStatus, isTodayFlag, normPriority, normTaskStatus, setTaskStatus, tagLabel, taskIdOf, taskTags } from '../domain/tasks.js';
import { ProjectPanel } from './project.js';

export class TaskPanel extends ProjectPanel {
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
    const tid = taskIdOf(fm);
    if (tid) head.createSpan({ cls: 'central-task-id', text: '#' + tid });
    const seg = head.createDiv({ cls: 'central-tabs' });
    for (const st of ['Pendente', 'Em andamento', 'Impedimento', 'Concluída']) {
      const b = seg.createEl('button', { cls: 'central-tab' + (st === 'Impedimento' ? ' is-imped' : ''), text: st });
      if (st === status) b.addClass('is-active');
      b.addEventListener('click', () => set((f) => { setTaskStatus(f, st); }));
    }
    const imp = impedPeriod(fm, today);
    const dm = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
    if (imp && status === 'Impedimento' && !imp.ate) {
      head.createSpan({ cls: 'central-pp-meta', text: 'Parado desde ' + dm(imp.desde) + '/' + imp.desde.slice(0, 4) + ' · ' + (imp.days ? daysText(imp.days) : 'hoje') });
    } else if (imp && status !== 'Impedimento' && imp.ate) {
      head.createSpan({ cls: 'central-pp-meta', text: 'Impedimento: ' + dm(imp.desde) + ' a ' + dm(imp.ate) + ' · ' + daysText(imp.days) });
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
    star.disabled = status === 'Impedimento';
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
    di.disabled = status === 'Impedimento';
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
    if (due && !done && status !== 'Impedimento') {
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
    addBtn.addEventListener('click', () => new PromptModal(app, 'Novo item', 'Descreva o item', (text) => plugin.addProjectAction(file, text, TASK_SECTIONS), { cls: 'central-modal' }).open());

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
