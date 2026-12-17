import * as obsidian from 'obsidian';

// Modal: código de plugin recebido pela sincronização precisa de confirmação.
export class PluginCodeModal extends obsidian.Modal {
  constructor(app, ids, done) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.ids = ids;
    this.done = done;
    this.answered = false;
  }

  onOpen() {
    const el = this.contentEl;
    el.empty();
    el.createEl('h3', { text: 'Código de plugin recebido pela sincronização' });
    el.createEl('p', { text: 'Plugins: ' + this.ids.join(', ') });
    el.createEl('p', { text: 'Aplicar substitui o código desses plugins nesta vault (há cópia de segurança em .trash/sync). Recarregue o Obsidian depois.' });
    const row = el.createDiv({ cls: 'modal-button-container' });
    row.createEl('button', { text: 'Aplicar', cls: 'mod-cta' }).addEventListener('click', () => this.finish(true));
    row.createEl('button', { text: 'Agora não' }).addEventListener('click', () => this.finish(false));
  }

  finish(v) {
    if (!this.answered) { this.answered = true; this.done(v); }
    this.close();
  }

  onClose() {
    this.contentEl.empty();
    if (!this.answered) { this.answered = true; this.done(false); }
  }
}
