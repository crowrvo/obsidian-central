import * as obsidian from 'obsidian';
import { PORTS_TYPE } from '../constants.js';
import { concessaoParts } from '../domain/concessao.js';
import { conflictPaths, filterServices, findFreeRange, formatPorts, groupByServer } from '../domain/services.js';
import { tagLabel } from '../domain/tasks.js';
import { concessaoOptions, ServiceModal } from '../modals/service.js';
import { serviceClientTag } from '../ui/services.js';

export class CentralPortsView extends obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.navigation = obsidian.Platform.isMobile;
    this.plugin = plugin;
    this.fProject = '';
    this.fTag = '';
    this.free = { servidor: '', count: '1', start: '1024', result: '' };
    this.refresh = obsidian.debounce(() => this.render(), 300, true);
  }

  getViewType() { return PORTS_TYPE; }
  getDisplayText() { return 'Portas'; }
  getIcon() { return 'network'; }

  async onOpen() {
    const app = this.app;
    this.registerEvent(app.metadataCache.on('changed', () => this.refresh()));
    this.registerEvent(app.metadataCache.on('resolved', () => this.refresh()));
    this.registerEvent(app.vault.on('create', () => this.refresh()));
    this.registerEvent(app.vault.on('delete', () => this.refresh()));
    this.registerEvent(app.vault.on('rename', () => this.refresh()));
    this.registerDomEvent(this.contentEl, 'focusout', () => {
      window.setTimeout(() => { if (this.pending) { this.pending = false; this.render(); } }, 0);
    });
    this.render();
  }

  async onClose() {
    if (this.refresh.cancel) this.refresh.cancel();
    this.contentEl.empty();
  }

  render(force) {
    // não recria a tela em refresh automático enquanto um campo está com foco (digitação no "achar porta livre")
    const a = document.activeElement;
    if (!force && a && this.contentEl.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && this.rendered) { this.pending = true; return; }
    this.rendered = true;
    this.pending = false;
    const plugin = this.plugin;
    const root = this.contentEl;
    const scrollTop = root.scrollTop;
    root.empty();
    root.addClass('central-view');
    root.addClass('central-ports');
    const all = plugin.getServices();
    const bad = conflictPaths(all);

    const tb = root.createDiv({ cls: 'central-ag-toolbar' });
    tb.createEl('h2', { cls: 'central-ag-title', text: 'Portas' });
    tb.createDiv({ cls: 'central-ag-spacer' });
    const add = tb.createEl('button', { cls: 'mod-cta', text: '+ Serviço' });
    add.addEventListener('click', () => new ServiceModal(plugin.app, plugin, null, {}).open());

    // filtros
    const fr = root.createDiv({ cls: 'central-svc-filters' });
    const projects = new Map();
    for (const s of all) if (s.projectFile) projects.set(s.projectFile.path, s.projectFile.basename);
    const ps = fr.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Filtrar por projeto' } });
    ps.createEl('option', { text: 'Todos os projetos', value: '' });
    for (const [p, n] of Array.from(projects).sort((x, y) => x[1].localeCompare(y[1], 'pt-BR'))) ps.createEl('option', { text: n, value: p });
    ps.value = this.fProject;
    ps.addEventListener('change', () => { this.fProject = ps.value; this.render(true); });
    const opts = concessaoOptions(plugin.app);
    for (const s of all) { const t = serviceClientTag(s); if (t && !opts.some((o) => o.tag === t)) opts.push({ tag: t, label: tagLabel(t) }); }
    const cs = fr.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Filtrar por cliente' } });
    cs.createEl('option', { text: 'Todos os clientes', value: '' });
    for (const o of opts.sort((x, y) => x.label.localeCompare(y.label, 'pt-BR'))) cs.createEl('option', { text: o.label, value: o.tag });
    cs.value = this.fTag;
    cs.addEventListener('change', () => { this.fTag = cs.value; this.render(true); });

    // achar porta livre (considera todos os serviços do servidor, sem filtro)
    const ff = root.createDiv({ cls: 'central-card central-svc-free' });
    ff.createEl('h2', { text: 'Achar porta livre' });
    const row = ff.createDiv({ cls: 'central-svc-filters' });
    const srv = row.createEl('input', { type: 'text', attr: { placeholder: 'Servidor', list: 'central-ports-servers' } });
    const dl = row.createEl('datalist', { attr: { id: 'central-ports-servers' } });
    for (const s of plugin.knownServers()) dl.createEl('option', { value: s });
    srv.value = this.free.servidor;
    const cnt = row.createEl('input', { type: 'number', attr: { min: '1', max: '65535', placeholder: 'Quantidade', 'aria-label': 'Quantidade de portas' } });
    cnt.value = this.free.count;
    const st = row.createEl('input', { type: 'number', attr: { min: '1', max: '65535', placeholder: 'A partir de', 'aria-label': 'Porta inicial' } });
    st.value = this.free.start;
    const out = ff.createDiv({ cls: 'central-svc-free-result', text: this.free.result });
    const go = row.createEl('button', { cls: 'central-small-btn', text: 'Buscar' });
    const run = () => {
      this.free = { servidor: srv.value.trim(), count: cnt.value, start: st.value, result: '' };
      if (!this.free.servidor) { this.free.result = 'Informe o servidor.'; } else {
        const r = findFreeRange(all, this.free.servidor, cnt.value, st.value);
        this.free.result = r ? 'Livre em ' + this.free.servidor + ': ' + formatPorts([r]) : 'Não há intervalo livre com essa quantidade.';
      }
      out.setText(this.free.result);
    };
    go.addEventListener('click', run);
    for (const i of [srv, cnt, st]) i.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) run(); });

    // ocupação por servidor
    const list = filterServices(all, { project: this.fProject, tag: this.fTag });
    const groups = groupByServer(list);
    if (!groups.length) root.createDiv({ cls: 'central-card' }).createDiv({ cls: 'central-empty-text', text: 'Nenhum serviço com porta cadastrada.' });
    for (const g of groups) {
      const card = root.createDiv({ cls: 'central-card' });
      card.createEl('h2', { text: g.servidor || '(sem servidor)' });
      const tbl = card.createEl('table', { cls: 'central-svc-table' });
      const tr = tbl.createEl('thead').createEl('tr');
      for (const h of ['Porta(s)', 'Serviço', 'Projeto', 'Cliente']) tr.createEl('th', { text: h });
      const body = tbl.createEl('tbody');
      for (const it of g.items) {
        const s = it.svc;
        const r = body.createEl('tr', { cls: g.servidor && bad.has(s.file.path) ? 'is-conflict' : '' });
        r.createEl('td', { cls: 'central-svc-ports', text: formatPorts([it]) });
        const a = r.createEl('td').createEl('a', { text: s.name });
        a.addEventListener('click', (e) => { e.preventDefault(); plugin.openNote(s.file, e); });
        r.createEl('td', { text: s.projectName || '–' });
        const tag = serviceClientTag(s);
        r.createEl('td', { text: tag && concessaoParts(tag).length ? tagLabel(tag) : '–' });
      }
    }
    root.scrollTop = scrollTop;
  }
}
