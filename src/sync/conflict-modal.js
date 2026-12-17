import * as obsidian from 'obsidian';

// Modal: arquivos alterados nos dois lados; o usuário escolhe qual versão vence por arquivo.
export class ConflictModal extends obsidian.Modal {
  constructor(app, list, done) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.list = list;
    this.done = done;
    this.answered = false;
    this.choice = {};
    for (const it of list) this.choice[it.path] = 'remote';
  }

  onOpen() {
    const el = this.contentEl;
    el.empty();
    el.createEl('h3', { text: 'Conflitos de sincronização (' + this.list.length + ')' });
    el.createEl('p', { text: 'Estes arquivos mudaram na nuvem e neste dispositivo. Escolha qual versão vence; a outra é descartada (a local fica em .trash/sync quando a nuvem vence).' });
    const bulk = el.createDiv({ cls: 'modal-button-container' });
    const rows = [];
    const setAll = (v) => { for (const it of this.list) this.choice[it.path] = v; for (const r of rows) r(); };
    bulk.createEl('button', { text: 'Tudo nuvem' }).addEventListener('click', () => setAll('remote'));
    bulk.createEl('button', { text: 'Tudo local' }).addEventListener('click', () => setAll('local'));
    const box = el.createDiv();
    box.style.maxHeight = '50vh';
    box.style.overflowY = 'auto';
    for (const it of this.list) {
      const row = box.createDiv();
      row.style.display = 'flex';
      row.style.gap = '8px';
      row.style.alignItems = 'center';
      row.style.padding = '2px 0';
      const name = row.createSpan({ text: it.path });
      name.style.flex = '1';
      name.style.wordBreak = 'break-all';
      const sel = row.createEl('select');
      sel.createEl('option', { text: it.remoteDeleted ? 'Nuvem (apagado)' : 'Nuvem', value: 'remote' });
      sel.createEl('option', { text: 'Local', value: 'local' });
      sel.value = this.choice[it.path];
      sel.addEventListener('change', () => { this.choice[it.path] = sel.value; });
      rows.push(() => { sel.value = this.choice[it.path]; });
    }
    const row = el.createDiv({ cls: 'modal-button-container' });
    row.createEl('button', { text: 'Aplicar', cls: 'mod-cta' }).addEventListener('click', () => this.finish(Object.assign({}, this.choice)));
    row.createEl('button', { text: 'Agora não' }).addEventListener('click', () => this.finish(null));
  }

  finish(v) {
    if (!this.answered) { this.answered = true; this.done(v); }
    this.close();
  }

  onClose() {
    this.contentEl.empty();
    if (!this.answered) { this.answered = true; this.done(null); }
  }
}
