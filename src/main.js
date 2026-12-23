import * as obsidian from 'obsidian';
import { openAndReveal } from 'obsidian-kit';
import { newCalId } from './agenda/ics.js';
import { AGENDA_TYPE, DEFAULT_SETTINGS, DEFAULT_SHORTCUTS, PORTS_TYPE, TASKS_DIR, VIEW_TYPE } from './constants.js';
import { ConcessaoPickModal, NewConcessaoModal } from './modals/concessao.js';
import { ServiceModal } from './modals/service.js';
import { TaskIdPickModal } from './modals/task.js';
import { ConcessaoPanel } from './panels/concessao.js';
import { migrateWorkHours } from './domain/calendar.js';
import { taskIdOf } from './domain/tasks.js';
import { ProjectPanel } from './panels/project.js';
import { ServicePanel } from './panels/services.js';
import { TaskPanel } from './panels/task.js';
import { CentralSettingTab } from './settings.js';
import { CentralAgendaView } from './views/agenda.js';
import { CentralView } from './views/dashboard.js';
import { CentralPortsView } from './views/ports.js';
import { AgendaMethods } from './plugin/agenda.js';
import { ServiceMethods } from './plugin/services.js';
import { ShortcutMethods } from './plugin/shortcuts.js';
import { WorkMethods } from './plugin/work.js';
import { SyncMethods } from './plugin/sync.js';
import { applyMixins } from 'obsidian-kit';

export default class CentralPlugin extends obsidian.Plugin {
  async onload() {
    await this.loadSettings();
    this.registerView(VIEW_TYPE, (leaf) => new CentralView(leaf, this));
    this.addRibbonIcon('layout-dashboard', 'Abrir Trabalho', () => this.activateView());
    this.addCommand({ id: 'open-central', name: 'Abrir Trabalho', callback: () => this.activateView() });
    this.registerView(AGENDA_TYPE, (leaf) => new CentralAgendaView(leaf, this));
    this.syncSoon = obsidian.debounce(() => this.syncCalendars(false), 2000, true);
    this.syncSubs = new Set();
    this.syncTouched = {};
    this.syncWarned = new Set();
    this.syncStatus = { state: 'idle' };
    this.syncDebounced = obsidian.debounce(() => this.runSync(false), 15000, true);
    this.addCommand({ id: 'sync-now', name: 'Sincronizar agora', callback: () => this.runSync(true) });
    this.addCommand({ id: 'reindex-received', name: 'Reindexar arquivos recebidos', callback: () => this.reindexReceived() });
    for (const ev of ['modify', 'create', 'delete']) this.registerEvent(this.app.vault.on(ev, (f) => this.onVaultChange(f)));
    this.registerEvent(this.app.vault.on('rename', (f, old) => {
      this.onVaultChange(f, old);
      const fav = this.settings.favProjects, i = fav.indexOf(old);
      if (i >= 0) { fav[i] = f.path; this.saveSettings(); }
    }));
    this.addRibbonIcon('calendar-days', 'Abrir Agenda', () => this.activateView(AGENDA_TYPE));
    this.addCommand({ id: 'open-agenda', name: 'Abrir Agenda', callback: () => this.activateView(AGENDA_TYPE) });
    this.addCommand({ id: 'new-event', name: 'Novo evento', callback: () => this.openEventModal({}) });
    this.registerMarkdownCodeBlockProcessor('central-project', (src, el, ctx) => {
      ctx.addChild(new ProjectPanel(el, this, ctx.sourcePath));
    });
    this.registerMarkdownCodeBlockProcessor('central-concessao', (src, el, ctx) => {
      ctx.addChild(new ConcessaoPanel(el, this, ctx.sourcePath));
    });
    this.addCommand({ id: 'new-concessao', name: 'Nova concessão', callback: () => new NewConcessaoModal(this.app, this).open() });
    this.addCommand({ id: 'open-concessao', name: 'Abrir concessão', callback: () => new ConcessaoPickModal(this.app, this, { allowNew: true }, (c) => {
      if (c === 'new') new NewConcessaoModal(this.app, this).open(); else if (c) this.openNote(c.file);
    }).open() });
    this.registerView(PORTS_TYPE, (leaf) => new CentralPortsView(leaf, this));
    this.registerMarkdownCodeBlockProcessor('central-servico', (src, el, ctx) => {
      ctx.addChild(new ServicePanel(el, this, ctx.sourcePath));
    });
    this.addCommand({ id: 'new-service', name: 'Novo serviço', callback: () => new ServiceModal(this.app, this, null, {}).open() });
    this.addCommand({ id: 'open-portas', name: 'Portas', callback: () => this.activateView(PORTS_TYPE) });
    this.addCommand({ id: 'new-impedimento', name: 'Novo impedimento', callback: () => this.registerImpedimento() });
    this.registerMarkdownCodeBlockProcessor('central-task', (src, el, ctx) => {
      ctx.addChild(new TaskPanel(el, this, ctx.sourcePath));
    });
    this.addCommand({
      id: 'insert-project-panel',
      name: 'Inserir painel de projeto na nota atual',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        if (!f || f.extension !== 'md') return false;
        if (!checking) this.insertProjectPanel(f);
        return true;
      },
    });
    this.addCommand({
      id: 'insert-task-panel',
      name: 'Inserir painel de tarefa na nota atual',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        if (!f || f.extension !== 'md') return false;
        if (!checking) this.insertProjectPanel(f, 'task');
        return true;
      },
    });
    this.addCommand({ id: 'open-task-by-id', name: 'Abrir tarefa pelo número', callback: () => new TaskIdPickModal(this.app, this).open() });
    this.ensureTaskIdsSoon = obsidian.debounce(() => this.ensureTaskIds(), 2000, true);
    this.registerEvent(this.app.metadataCache.on('changed', (f) => {
      if (!f || !f.path.startsWith(TASKS_DIR)) return;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (!fm || String(fm.type == null ? '' : fm.type).trim().toLowerCase() !== 'task') return;
      const id = taskIdOf(fm);
      if (id == null || this.taskIdEntries().some((e) => e.id === id && e.f.path !== f.path)) this.ensureTaskIdsSoon();
    }));
    this.addSettingTab(new CentralSettingTab(this.app, this));
    this.app.workspace.onLayoutReady(() => {
      // ids só depois do 1º sync: evita numerar de novo, offline, tarefas que outro aparelho já numerou.
      const firstIds = () => {
        if (this.app.metadataCache.resolved) { this.ensureTaskIds(); return; }
        const ref = this.app.metadataCache.on('resolved', () => { this.app.metadataCache.offref(ref); this.ensureTaskIds(); });
        this.registerEvent(ref);
      };
      if (this.settings.openOnStart) this.activateView();
      this.syncCalendars(false);
      this.rescheduleSync();
      this.rescheduleVaultSync();
      window.setTimeout(async () => {
        if (this.settings.sync.enabled) { try { await this.runSync(false); } catch (e) { console.error(e); } }
        firstIds();
      }, 5000);
    });
  }

  onunload() {
    if (this.conflictModal) this.conflictModal.close();
    if (this.ensureTaskIdsSoon && this.ensureTaskIdsSoon.cancel) this.ensureTaskIdsSoon.cancel();
  }

  async loadSettings() {
    const saved = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    this.settings.shortcuts = (Array.isArray(saved.shortcuts) ? saved.shortcuts : DEFAULT_SHORTCUTS).map((s) => Object.assign({}, s));
    this.settings.calendars = (Array.isArray(saved.calendars) ? saved.calendars : []).map((c) => Object.assign({ id: newCalId(), name: '', url: '', color: '#8e6bd8', enabled: true }, c));
    this.settings.icsCache = Object.assign({}, saved.icsCache);
    this.settings.hiddenSources = Object.assign({}, saved.hiddenSources);
    this.settings.syncMinutes = Math.max(5, Number(this.settings.syncMinutes) || 30);
    if (!(this.settings.workEnd > this.settings.workStart)) { this.settings.workStart = 10; this.settings.workEnd = 19; }
    await this.loadSync(saved);
    const store = this.secretStore();
    let migrate = false;
    for (const c of this.settings.calendars) {
      if (store && c.secret) {
        try { const v = await store.getSecret(this.secretId(c)); c.url = typeof v === 'string' ? v : ''; } catch (e) { c.url = ''; }
      } else if (store && c.url) migrate = true;
      delete c.secret;
    }
    if (migrate) await this.saveData(this.persistable());
    if (migrateWorkHours(this.settings)) await this.saveData(this.persistable());
    if (!this.settings.agendaShortcutsAdded) {
      const has = (t) => this.settings.shortcuts.some((x) => x.target === t);
      if (!has('central:new-event')) this.settings.shortcuts.push({ label: 'Novo evento', icon: 'calendar-plus', type: 'command', target: 'central:new-event' });
      if (!has('central:open-agenda')) this.settings.shortcuts.push({ label: 'Agenda', icon: 'calendar-days', type: 'command', target: 'central:open-agenda' });
      this.settings.agendaShortcutsAdded = true;
      await this.saveData(this.persistable());
    }
    if (!this.settings.portasShortcutAdded) {
      if (!this.settings.shortcuts.some((x) => x.target === 'central:open-portas')) this.settings.shortcuts.push({ label: 'Portas', icon: 'network', type: 'command', target: 'central:open-portas' });
      this.settings.portasShortcutAdded = true;
      await this.saveData(this.persistable());
    }
    // 1.6.2: troca Nota diária/Grafo por Concessões/Registrar impedimento nos atalhos salvos.
    if (!this.settings.concessaoShortcutsAdded) {
      const sc = this.settings.shortcuts.filter((x) => x.target !== 'daily-notes' && x.target !== 'graph:open');
      const has = (t) => sc.some((x) => x.target === t);
      const at = Math.min(2, sc.length);
      const add = [];
      if (!has('central:open-concessao')) add.push({ label: 'Concessões', icon: 'building-2', type: 'command', target: 'central:open-concessao' });
      if (!has('central:new-impedimento')) add.push({ label: 'Novo impedimento', icon: 'octagon-alert', type: 'command', target: 'central:new-impedimento' });
      sc.splice(at, 0, ...add);
      this.settings.shortcuts = sc;
      this.settings.concessaoShortcutsAdded = true;
      await this.saveData(this.persistable());
    }
  }

  async saveSettings() {
    await this.saveData(this.persistable());
    this.refreshViews();
  }

  async activateView(type) {
    type = type || VIEW_TYPE;
    const ws = this.app.workspace;
    // Celular: navega na aba atual (entra no histórico), assim o botão voltar retorna à tela anterior em vez de fechar o app.
    if (obsidian.Platform.isMobile) {
      const cur = ws.getLeaf(false);
      if (!(cur.view && cur.view.getViewType && cur.view.getViewType() === type)) await cur.setViewState({ type, active: true });
      ws.setActiveLeaf(cur, { focus: true });
      return cur;
    }
    const existing = ws.getLeavesOfType(type);
    if (existing.length) {
      ws.revealLeaf(existing[0]);
      return existing[0];
    }
    const leaf = ws.getLeaf('tab');
    await leaf.setViewState({ type, active: true });
    ws.revealLeaf(leaf);
    return leaf;
  }

  async activateAgenda(mode) {
    const leaf = await this.activateView(AGENDA_TYPE);
    if (leaf && leaf.loadIfDeferred) await leaf.loadIfDeferred();
    if (mode && leaf && leaf.view && leaf.view.setMode) leaf.view.setMode(mode);
  }

  // URL do ICS pode conter token: usa o armazenamento de segredos do Obsidian quando existir.
  secretStore() {
    const st = this.app.secretStorage;
    return st && typeof st.getSecret === 'function' && typeof st.setSecret === 'function' ? st : null;
  }

  secretId(cal) { return 'central-ics-' + String(cal.id).toLowerCase().replace(/[^a-z0-9]/g, ''); }

  forgetSecret(cal) {
    const st = this.secretStore();
    if (!st) return;
    try { const r = st.setSecret(this.secretId(cal), ''); if (r && r.catch) r.catch(() => {}); } catch (e) { /* ignora */ }
  }

  persistable() {
    const st = this.secretStore();
    const data = Object.assign({}, this.settings);
    data.calendars = this.settings.calendars.map((c) => {
      const o = Object.assign({}, c);
      if (st) {
        try {
          // URL vazia pode ser falha ao ler o segredo: não sobrescreve (limpar é via forgetSecret).
          if (c.url) {
            const r = st.setSecret(this.secretId(c), c.url);
            if (r && r.catch) r.catch(() => {});
          }
          o.url = '';
          o.secret = true;
        } catch (e) { /* fallback: mantém a URL no data.json */ }
      }
      return o;
    });
    const sy = Object.assign({}, this.settings.sync);
    if (st) {
      try {
        const r = st.setSecret(this.syncSecretId(), sy.token || '');
        if (r && r.catch) r.catch(() => {});
        sy.token = '';
        sy.secret = true;
      } catch (e) { /* fallback: mantém no data.json */ }
    }
    data.sync = sy;
    return data;
  }

  refreshViews() {
    for (const type of [VIEW_TYPE, AGENDA_TYPE, PORTS_TYPE]) {
      for (const leaf of this.app.workspace.getLeavesOfType(type)) {
        if (leaf.view && leaf.view.refresh) leaf.view.refresh();
      }
    }
  }

  // Abre a nota sem substituir a aba da Central/Agenda.
  openNote(file, e) {
    const ws = this.app.workspace;
    if (e && (e.ctrlKey || e.metaKey)) { openAndReveal(ws, ws.getLeaf('tab'), file); return; }
    // Celular: navega na própria aba (Central/Agenda/nota atual) para o botão voltar retornar à tela anterior.
    if (obsidian.Platform.isMobile) { openAndReveal(ws, ws.getLeaf(false), file); return; }
    let best = null;
    for (const l of ws.getLeavesOfType('markdown')) {
      if (l.getRoot && l.getRoot() !== ws.rootSplit) continue;
      if (!best || (l.activeTime || 0) > (best.activeTime || 0)) best = l;
    }
    openAndReveal(ws, best || ws.getLeaf('tab'), file);
  }
}

applyMixins(CentralPlugin, AgendaMethods, ShortcutMethods, WorkMethods, ServiceMethods, SyncMethods);
