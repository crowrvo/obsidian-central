import * as obsidian from 'obsidian';
import { conflictsFor, serviceFromFile } from '../domain/services.js';
import { tagLabel } from '../domain/tasks.js';
import { ServiceModal } from '../modals/service.js';
import { copyBtn, serviceClientTag } from '../ui/services.js';
import { ProjectPanel } from './project.js';

// Painel ```central-servico``` na nota do serviço.
export class ServicePanel extends ProjectPanel {
  async render() {
    const plugin = this.plugin;
    const app = plugin.app;
    const file = app.vault.getAbstractFileByPath(this.sourcePath);
    if (!(file instanceof obsidian.TFile)) return;
    const tok = ++this.token;
    const fm = (app.metadataCache.getFileCache(file) || {}).frontmatter || {};
    if (tok !== this.token || this.dead) return;
    const s = serviceFromFile(app, file, fm);
    const all = plugin.getServices();
    const clash = conflictsFor(s, all);
    const root = this.prepareRoot();
    const card = root.createDiv({ cls: 'central-card central-svc-card' });
    const head = card.createDiv({ cls: 'central-cc-head' });
    head.createEl('h2', { text: 'Serviço' });
    const ed = head.createEl('button', { cls: 'central-small-btn', text: 'Editar' });
    ed.addEventListener('click', () => new ServiceModal(app, plugin, file, null).open());
    const field = (label, fn) => {
      const r = card.createDiv({ cls: 'central-cc-field' });
      r.createSpan({ cls: 'central-cc-flabel', text: label });
      fn(r);
    };
    field('Servidor', (r) => r.createEl('code', { cls: 'central-cc-ftext', text: s.servidor || '–' }));
    field('Pasta', (r) => {
      r.createEl('code', { cls: 'central-cc-ftext', text: s.pasta || '–' });
      if (s.pasta) copyBtn(r, s.pasta, 'pasta');
    });
    field('Porta(s)', (r) => r.createEl('code', { cls: 'central-cc-ftext' + (clash.length ? ' is-conflict' : ''), text: s.portsText || '–' }));
    field('Projeto', (r) => {
      if (s.projectFile) {
        const a = r.createEl('a', { text: s.projectName });
        a.addEventListener('click', (e) => { e.preventDefault(); plugin.openNote(s.projectFile, e); });
      } else r.createSpan({ text: '–' });
    });
    field('Cliente', (r) => {
      const tag = serviceClientTag(s);
      const page = tag ? plugin.findConcessaoPage(tag) : null;
      if (page) {
        const a = r.createEl('a', { text: tagLabel(tag) });
        a.addEventListener('click', (e) => { e.preventDefault(); plugin.openNote(page, e); });
      } else r.createSpan({ text: tag ? tagLabel(tag) : '–' });
    });
    if (s.url) {
      field('URL', (r) => {
        if (/^https?:\/\//i.test(s.url)) r.createEl('a', { text: s.url, attr: { href: s.url, target: '_blank', rel: 'noopener' } });
        else r.createSpan({ text: s.url });
      });
    }
    if (clash.length) card.createDiv({ cls: 'central-svc-warn', text: 'Porta em conflito em ' + s.servidor + ' com: ' + clash.map((c) => c.name + ' (' + c.portsText + ')').join(', ') });
  }
}

