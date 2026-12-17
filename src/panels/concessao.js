import * as obsidian from 'obsidian';
import { copyText, tagIsUnder } from 'obsidian-kit';
import { moment, session } from '../constants.js';
import { concessaoCounts, concessaoInfer, concessaoParts, normDetalhes, normServers, removeListItem, serverImpediments, setListItem } from '../domain/concessao.js';
import { filterServices } from '../domain/services.js';
import { compareTasks, tagLabel } from '../domain/tasks.js';
import { ServerModal } from '../modals/concessao.js';
import { TaskModal } from '../modals/task.js';
import { renderServicesCard } from '../ui/services.js';
import { ProjectPanel } from './project.js';

export class ConcessaoPanel extends ProjectPanel {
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
      const c = session.lastProjectContext;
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
        if (t.id) line.createSpan({ cls: 'central-task-id', text: '#' + t.id });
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

    // serviços (servidor, pasta, portas) do cliente
    {
      const allSvc = plugin.getServices();
      renderServicesCard(root, plugin, filterServices(allSvc, { tag }), allSvc, { tag, projectFile: filterFile instanceof obsidian.TFile ? filterFile : null });
    }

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
