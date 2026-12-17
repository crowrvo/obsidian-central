import * as obsidian from 'obsidian';
import { sanitizeName, vaultNotes } from 'obsidian-kit';
import { TASKS_DIR } from '../constants.js';
import { taskFromFile } from '../domain/tasks.js';

// Busca de tarefa pelo número (#N) ou pelo título.
export class TaskIdPickModal extends obsidian.SuggestModal {
  constructor(app, plugin) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.plugin = plugin;
    this.setPlaceholder('Número (#12) ou título da tarefa…');
  }
  allTasks() {
    const out = [];
    for (const f of vaultNotes(this.app)) {
      if (!f.path.startsWith(TASKS_DIR)) continue;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (!fm || String(fm.type == null ? '' : fm.type).trim().toLowerCase() !== 'task') continue;
      out.push(taskFromFile(this.app, f, fm));
    }
    return out;
  }
  getSuggestions(query) {
    const q = String(query || '').trim().toLowerCase().replace(/^#/, '');
    let list = this.allTasks();
    if (q) list = list.filter((t) => (t.id != null && String(t.id).startsWith(q)) || t.title.toLowerCase().includes(q));
    list.sort((a, b) => (b.id || 0) - (a.id || 0));
    return list.slice(0, 50);
  }
  renderSuggestion(t, el) { el.setText((t.id ? '#' + t.id : '#–') + '  ' + t.title); }
  onChooseSuggestion(t) { this.plugin.openNote(t.file); }
}

export class TaskModal extends obsidian.Modal {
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
