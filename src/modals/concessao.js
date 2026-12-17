import * as obsidian from 'obsidian';
import { sanitizeName, slugify, vaultNotes } from 'obsidian-kit';
import { normServers, setListItem } from '../domain/concessao.js';

export class ServerModal extends obsidian.Modal {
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

export class NewConcessaoModal extends obsidian.Modal {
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
export class ConcessaoPickModal extends (obsidian.FuzzySuggestModal || obsidian.Modal) {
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

export class ServerPickModal extends (obsidian.FuzzySuggestModal || obsidian.Modal) {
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
