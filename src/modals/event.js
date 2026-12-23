import * as obsidian from 'obsidian';
import { normTime, vaultNotes } from 'obsidian-kit';
import { addHour } from '../agenda/ics.js';
import { fmtRangeLong } from '../agenda/items.js';
import { PROJECTS_DIR, moment } from '../constants.js';

export class EventModal extends obsidian.Modal {
  constructor(app, plugin, pre) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.plugin = plugin;
    const p = pre || {};
    const start = p.start || moment().add(1, 'hour').startOf('hour').format('HH:mm');
    this.data = {
      title: p.title || '',
      date: p.date || moment().format('YYYY-MM-DD'),
      endDate: '',
      allDay: !!p.allDay,
      start,
      end: p.end || addHour(start),
      kind: 'Compromisso',
      location: '',
      project: p.projectFile ? '[[' + p.projectFile.path.replace(/\.md$/, '') + '|' + p.projectFile.basename + ']]' : '',
    };
    this.pre = p;
    this.endTouched = !!p.end;
  }

  onOpen() {
    const d = this.data;
    const el = this.contentEl;
    el.empty();
    this.titleEl.setText('Novo evento');

    new obsidian.Setting(el).setName('Título').addText((t) => {
      t.setPlaceholder('Ex.: Reunião com cliente').setValue(d.title).onChange((v) => { d.title = v; });
      t.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) this.save(); });
      window.setTimeout(() => t.inputEl.focus(), 50);
    });
    new obsidian.Setting(el).setName('Data').addText((t) => {
      t.inputEl.type = 'date';
      t.setValue(d.date).onChange((v) => { d.date = v; });
    });
    new obsidian.Setting(el).setName('Data final').setDesc('Opcional, para eventos de vários dias.').addText((t) => {
      t.inputEl.type = 'date';
      t.setValue(d.endDate).onChange((v) => { d.endDate = v; });
    });
    let timeSetting = null;
    new obsidian.Setting(el).setName('Dia inteiro').addToggle((t) => t.setValue(d.allDay).onChange((v) => {
      d.allDay = v;
      if (timeSetting) timeSetting.settingEl.style.display = v ? 'none' : '';
    }));
    let endInput = null;
    timeSetting = new obsidian.Setting(el).setName('Horário')
      .addText((t) => {
        t.inputEl.type = 'time';
        t.setValue(d.start).onChange((v) => {
          d.start = v;
          if (!this.endTouched && v) { d.end = addHour(v); if (endInput) endInput.setValue(d.end); }
        });
      })
      .addText((t) => {
        endInput = t;
        t.inputEl.type = 'time';
        t.setValue(d.end).onChange((v) => { d.end = v; this.endTouched = true; });
      });
    timeSetting.settingEl.style.display = d.allDay ? 'none' : '';
    new obsidian.Setting(el).setName('Tipo').addDropdown((dd) => dd
      .addOption('Compromisso', 'Compromisso')
      .addOption('Reunião', 'Reunião')
      .addOption('Impedimento', 'Impedimento')
      .addOption('Folga', 'Folga')
      .setValue(d.kind).onChange((v) => { d.kind = v; }));
    new obsidian.Setting(el).setName('Local').addText((t) => t.setValue(d.location).onChange((v) => { d.location = v; }));

    const projects = vaultNotes(this.app).filter((f) => {
      if (!f.path.startsWith(PROJECTS_DIR)) return false;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      return fm && String(fm.type || '').toLowerCase() === 'project';
    }).sort((a, b) => a.basename.localeCompare(b.basename));
    new obsidian.Setting(el).setName('Projeto').addDropdown((dd) => {
      dd.addOption('', '(nenhum)');
      for (const f of projects) dd.addOption(f.path, f.basename);
      dd.setValue(this.pre && this.pre.projectFile ? this.pre.projectFile.path : '').onChange((v) => {
        const f = projects.find((x) => x.path === v);
        d.project = f ? '[[' + f.path.replace(/\.md$/, '') + '|' + f.basename + ']]' : '';
      });
    });

    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Salvar').setCta().onClick(() => this.save()))
      .addButton((b) => b.setButtonText('Cancelar').onClick(() => this.close()));
  }

  async save() {
    if (this.saving) return;
    const d = this.data;
    if (!d.title.trim()) { new obsidian.Notice('Informe um título.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) { new obsidian.Notice('Informe uma data válida.'); return; }
    if (!d.allDay) {
      if (!normTime(d.start)) { new obsidian.Notice('Informe o horário de início.'); return; }
      const sameDay = !d.endDate || d.endDate === d.date;
      if (d.end && sameDay && d.end <= d.start && d.end !== '23:59') { new obsidian.Notice('O fim deve ser depois do início.'); return; }
    }
    if (d.endDate && d.endDate < d.date) { new obsidian.Notice('A data final deve ser depois da inicial.'); return; }
    this.saving = true;
    const ok = await this.plugin.createEventNote(d);
    this.saving = false;
    if (ok) this.close();
  }

  onClose() { this.contentEl.empty(); }
}

export class IcsDetailModal extends obsidian.Modal {
  constructor(app, plugin, item) {
    super(app);
    if (this.modalEl) this.modalEl.addClass('central-modal');
    this.plugin = plugin;
    this.item = item;
  }

  onOpen() {
    const it = this.item;
    const el = this.contentEl;
    el.empty();
    this.titleEl.setText(it.title);
    const row = (label, value) => {
      const r = el.createDiv({ cls: 'central-detail-row' });
      r.createSpan({ cls: 'central-detail-label', text: label });
      r.createSpan({ text: value });
    };
    row('Quando', fmtRangeLong(it));
    if (it.location) row('Local', it.location);
    row('Calendário', it.calName || '');
    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Criar nota').setCta().onClick(async () => {
        const s = moment(it.start);
        const e = moment(it.allDay ? it.end - 1 : it.end);
        const ok = await this.plugin.createEventNote({
          title: it.title,
          date: s.format('YYYY-MM-DD'),
          allDay: it.allDay,
          start: s.format('HH:mm'),
          end: e.format('HH:mm'),
          endDate: e.isSame(s, 'day') ? '' : e.format('YYYY-MM-DD'),
          kind: 'Reunião',
          location: it.location || '',
          project: '',
          body: 'Origem: calendário ' + (it.calName || '') + '\n',
        });
        if (ok) this.close();
      }))
      .addButton((b) => b.setButtonText('Fechar').onClick(() => this.close()));
  }

  onClose() { this.contentEl.empty(); }
}
