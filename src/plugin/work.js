import * as obsidian from 'obsidian';
import { normDate, sanitizeName, toggleLineInContent, vaultNotes } from 'obsidian-kit';
import { CONCESSOES_DIR, TASKS_DIR, moment, session } from '../constants.js';
import { buildConcessaoContent, concessaoInfer, taskMatchesTag } from '../domain/concessao.js';
import { appendActionToContent, applyProjectPanel, applyTaskPanel, buildTaskContent, normTaskStatus, taskFromFile, taskIdOf } from '../domain/tasks.js';
import { ConcessaoPickModal, ServerPickModal } from '../modals/concessao.js';
import { TaskModal } from '../modals/task.js';

export class WorkMethods {
  // ----- projetos -----
  isFavProject(path) { return this.settings.favProjects.includes(path); }

  async toggleFavProject(path) {
    const fav = this.settings.favProjects;
    const i = fav.indexOf(path);
    if (i >= 0) fav.splice(i, 1); else fav.push(path);
    await this.saveSettings();
    this.refreshViews();
  }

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
    session.lastProjectContext = projectFile ? { page: f.path, project: projectFile.path, name: projectFile.basename, at: Date.now() } : null;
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
        id: this.nextTaskId(),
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

  // Registrar impedimento: concessão (opcional) → servidor (opcional) → tarefa em Impedimento.
  registerImpedimento() {
    new ConcessaoPickModal(this.app, this, { allowNone: true, placeholder: 'Impedimento em qual concessão?' }, (c) => {
      const open = (srv) => {
        const name = c ? c.file.basename : '';
        const title = 'Impedimento' + (srv ? ' ' + srv.nome : '') + (name ? ' — ' + name : '');
        const pre = { title, priority: 'Alta', status: 'Impedimento', pickProject: true };
        if (c && c.tag) pre.tags = [c.tag];
        if (srv) pre.servidor = srv.nome;
        const ctx = session.lastProjectContext && Date.now() - session.lastProjectContext.at < 30 * 60000 ? this.app.vault.getAbstractFileByPath(session.lastProjectContext.project) : null;
        new TaskModal(this.app, this, ctx instanceof obsidian.TFile ? ctx : null, pre).open();
      };
      if (c && c.servidores && c.servidores.length) new ServerPickModal(this.app, c.servidores, open).open();
      else open(null);
    }).open();
  }

  quickCapture(rawTitle) { return this.createTaskNote({ title: rawTitle }); }

  // ---------- id numérico das tarefas ----------
  // [{ f, id, created }] de todas as notas type: task em Tarefas/.
  taskIdEntries() {
    const out = [];
    for (const f of vaultNotes(this.app)) {
      if (!f.path.startsWith(TASKS_DIR)) continue;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (!fm || String(fm.type == null ? '' : fm.type).trim().toLowerCase() !== 'task') continue;
      out.push({ f, id: taskIdOf(fm), created: normDate(fm.criada) || normDate(fm.created) || '' });
    }
    return out;
  }

  nextTaskId() {
    let max = 0;
    for (const e of this.taskIdEntries()) if (e.id && e.id > max) max = e.id;
    return (this._lastTaskId = Math.max(max, this._lastTaskId || 0) + 1);
  }

  async ensureTaskIds() {
    if (this._ensuringIds || !this.app.metadataCache.resolved) { this._ensurePending = true; return; }
    this._ensuringIds = true;
    this._ensurePending = false;
    try {
      const entries = this.taskIdEntries();
      entries.sort((a, b) =>
        (a.created || '9999').localeCompare(b.created || '9999') ||
        (a.f.stat.ctime - b.f.stat.ctime) ||
        a.f.path.localeCompare(b.f.path));
      let max = this._lastTaskId || 0;
      for (const e of entries) if (e.id && e.id > max) max = e.id;
      const seen = new Set();
      const todo = [];
      for (const e of entries) {
        if (e.id && !seen.has(e.id)) { seen.add(e.id); continue; }
        todo.push(e); // sem id ou duplicado (a mais antiga de cada id foi mantida)
      }
      for (const e of todo) {
        const nid = ++max;
        this._lastTaskId = Math.max(this._lastTaskId || 0, nid);
        try {
          await this.app.fileManager.processFrontMatter(e.f, (fm) => { fm.id = nid; });
          if (e.id) console.log('[Central] id de tarefa duplicado #' + e.id + ' renumerado para #' + nid + ': ' + e.f.path);
          else console.log('[Central] id #' + nid + ' atribuído a ' + e.f.path);
        } catch (err) {
          console.error('[Central] falha ao gravar id em ' + e.f.path, err);
        }
      }
    } finally {
      this._ensuringIds = false;
      if (this._ensurePending) this.ensureTaskIds();
    }
  }
}
