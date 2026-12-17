import * as obsidian from 'obsidian';
import { sanitizeName, vaultNotes } from 'obsidian-kit';
import { concessaoParts } from '../domain/concessao.js';
import { conflictsForPorts, formatPorts, hasInvalidPorts, parsePorts, serviceFromFile } from '../domain/services.js';
import { tagLabel } from '../domain/tasks.js';

// Lista de concessões/clientes: [{tag, label}] a partir das páginas type: concessao.
export function concessaoOptions(app) {
  const out = [];
  for (const f of vaultNotes(app)) {
    const fm = (app.metadataCache.getFileCache(f) || {}).frontmatter;
    if (!fm || fm.type !== 'concessao') continue;
    const tag = String(fm.tag || '').trim().replace(/^#/, '');
    if (tag && concessaoParts(tag).length) out.push({ tag, label: tagLabel(tag) });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
}

// Cria (file ausente) ou edita um serviço. pre: { projectFile, tag, servidor }.
export class ServiceModal extends obsidian.Modal {
  constructor(app, plugin, file, pre) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.plugin = plugin;
    this.file = file || null;
    pre = pre || {};
    let cur = null;
    if (file) {
      const fm = (app.metadataCache.getFileCache(file) || {}).frontmatter || {};
      cur = serviceFromFile(app, file, fm);
    }
    const conc = cur ? cur.tags.find((t) => concessaoParts(t).length) : pre.tag;
    this.data = {
      name: cur ? cur.name : '',
      project: cur ? (cur.projectFile ? cur.projectFile.path : '') : (pre.projectFile ? pre.projectFile.path : ''),
      tag: conc || '',
      servidor: cur ? cur.servidor : pre.servidor || '',
      pasta: cur ? cur.pasta : '',
      portas: cur ? cur.portsText : '',
      url: cur ? cur.url : '',
    };
    this.confirmed = false;
  }

  onOpen() {
    const d = this.data;
    const el = this.contentEl;
    el.empty();
    this.titleEl.setText(this.file ? 'Editar serviço' : 'Novo serviço');
    const enter = (inp) => inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) this.save(); });
    new obsidian.Setting(el).setName('Nome').addText((t) => {
      t.setValue(d.name).onChange((v) => { d.name = v; });
      if (this.file) t.setDisabled(true);
      enter(t.inputEl);
      window.setTimeout(() => t.inputEl.focus(), 50);
    });
    const projs = vaultNotes(this.app).filter((f) => ((this.app.metadataCache.getFileCache(f) || {}).frontmatter || {}).type === 'project')
      .sort((a, b) => a.basename.localeCompare(b.basename, 'pt-BR'));
    new obsidian.Setting(el).setName('Projeto').addDropdown((dd) => {
      dd.addOption('', '(sem projeto)');
      for (const f of projs) dd.addOption(f.path, f.basename);
      dd.setValue(d.project).onChange((v) => { d.project = v; });
    });
    const opts = concessaoOptions(this.app);
    if (d.tag && !opts.some((o) => o.tag === d.tag)) opts.push({ tag: d.tag, label: tagLabel(d.tag) });
    new obsidian.Setting(el).setName('Cliente / concessão').addDropdown((dd) => {
      dd.addOption('', '(nenhum)');
      for (const o of opts) dd.addOption(o.tag, o.label);
      dd.setValue(d.tag).onChange((v) => { d.tag = v; });
    });
    new obsidian.Setting(el).setName('Servidor').setDesc('Escolha um conhecido ou digite outro.').addText((t) => {
      t.setValue(d.servidor).onChange((v) => { d.servidor = v; this.clearWarn(); });
      const dl = el.createEl('datalist', { attr: { id: 'central-svc-servers' } });
      for (const s of this.plugin.knownServers()) dl.createEl('option', { value: s });
      t.inputEl.setAttr('list', 'central-svc-servers');
      enter(t.inputEl);
    });
    new obsidian.Setting(el).setName('Pasta').addText((t) => { t.setValue(d.pasta).onChange((v) => { d.pasta = v; }); enter(t.inputEl); });
    new obsidian.Setting(el).setName('Porta(s)').setDesc('Ex.: 8080, 80, 443 ou 40000-40100.').addText((t) => {
      t.setValue(d.portas).onChange((v) => { d.portas = v; this.clearWarn(); });
      enter(t.inputEl);
    });
    new obsidian.Setting(el).setName('URL').addText((t) => { t.setValue(d.url).onChange((v) => { d.url = v; }); enter(t.inputEl); });
    this.warnEl = el.createDiv({ cls: 'central-svc-warn' });
    this.warnEl.hide();
    const s = new obsidian.Setting(el);
    s.addButton((b) => { this.saveBtn = b; b.setButtonText('Salvar').setCta().onClick(() => this.save()); });
    s.addButton((b) => b.setButtonText('Cancelar').onClick(() => this.close()));
  }

  clearWarn() {
    this.confirmed = false;
    if (this.warnEl) this.warnEl.hide();
    if (this.saveBtn) this.saveBtn.setButtonText('Salvar');
  }

  async save() {
    if (this.busy) return;
    const d = this.data;
    const name = sanitizeName(d.name);
    if (!name) { new obsidian.Notice('Informe o nome do serviço.'); return; }
    const ports = parsePorts(d.portas);
    if (hasInvalidPorts(d.portas)) { new obsidian.Notice('Portas inválidas. Use 8080, 80, 443 ou 40000-40100.'); return; }
    const servidor = d.servidor.trim();
    if (!this.confirmed && servidor && ports.length) {
      const clash = conflictsForPorts(servidor, ports, this.plugin.getServices(), this.file ? this.file.path : '');
      if (clash.length) {
        this.confirmed = true;
        this.warnEl.empty();
        this.warnEl.show();
        this.warnEl.setText('Porta já ocupada em ' + servidor + ' por: ' + clash.map((c) => c.name + ' (' + c.portsText + ')').join(', ') + '. Clique de novo para salvar mesmo assim.');
        this.saveBtn.setButtonText('Salvar mesmo assim');
        return;
      }
    }
    this.busy = true;
    try {
      const pf = d.project ? this.app.vault.getAbstractFileByPath(d.project) : null;
      const project = pf instanceof obsidian.TFile ? '[[' + pf.path.replace(/\.md$/, '') + '|' + pf.basename + ']]' : '';
      const portasTxt = formatPorts(ports);
      if (this.file) {
        await this.app.fileManager.processFrontMatter(this.file, (f) => {
          f.project = project;
          f.servidor = servidor;
          f.pasta = d.pasta.trim();
          delete f.porta;
          delete f.portas;
          if (ports.length === 1 && ports[0].from === ports[0].to) f.porta = ports[0].from; else f.portas = portasTxt;
          if (d.url.trim()) f.url = d.url.trim(); else delete f.url;
          const keep = (Array.isArray(f.tags) ? f.tags : f.tags ? [f.tags] : []).filter((t) => !concessaoParts(t).length);
          if (d.tag) keep.push(d.tag);
          if (keep.length) f.tags = keep; else delete f.tags;
        });
        this.close();
      } else {
        const f = await this.plugin.createServiceNote({
          name, project, servidor, pasta: d.pasta.trim(), portas: portasTxt, url: d.url.trim(), tags: d.tag ? [d.tag] : [],
        });
        if (f) this.close();
      }
    } catch (e) {
      new obsidian.Notice('Não foi possível salvar o serviço.');
    }
    this.busy = false;
  }

  onClose() { this.contentEl.empty(); }
}
