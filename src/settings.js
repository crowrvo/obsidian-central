import * as obsidian from 'obsidian';
import { safeColor } from 'obsidian-kit';
import { newCalId } from './agenda/ics.js';
import { DEFAULT_SHORTCUTS, moment } from './constants.js';

export class CentralSettingTab extends obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const el = this.containerEl;
    el.empty();
    const plugin = this.plugin;

    new obsidian.Setting(el)
      .setName('Abrir Trabalho ao iniciar')
      .setDesc('Abre o painel automaticamente quando o Obsidian carregar.')
      .addToggle((t) => t.setValue(plugin.settings.openOnStart).onChange(async (v) => {
        plugin.settings.openOnStart = v;
        await plugin.saveSettings();
      }));

    new obsidian.Setting(el).setName('Atalhos').setHeading();
    el.createEl('p', {
      cls: 'setting-item-description',
      text: 'Tipos: comando (id do comando, ou "name:Nome do comando"), arquivo (caminho na vault) ou url. Ícones usam nomes do Lucide.',
    });

    plugin.settings.shortcuts.forEach((s, i) => {
      const row = new obsidian.Setting(el);
      row.addText((t) => t.setPlaceholder('Nome').setValue(s.label).onChange(async (v) => { s.label = v; await plugin.saveSettings(); }));
      row.addText((t) => t.setPlaceholder('Ícone').setValue(s.icon).onChange(async (v) => { s.icon = v; await plugin.saveSettings(); }));
      row.addDropdown((d) => d
        .addOption('command', 'Comando')
        .addOption('file', 'Arquivo')
        .addOption('url', 'URL')
        .setValue(s.type)
        .onChange(async (v) => { s.type = v; await plugin.saveSettings(); }));
      row.addText((t) => t.setPlaceholder('Destino').setValue(s.target).onChange(async (v) => { s.target = v; await plugin.saveSettings(); }));
      row.addExtraButton((b) => b.setIcon('trash').setTooltip('Remover').onClick(async () => {
        plugin.settings.shortcuts.splice(i, 1);
        await plugin.saveSettings();
        this.display();
      }));
    });

    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Adicionar atalho').setCta().onClick(async () => {
        plugin.settings.shortcuts.push({ label: 'Novo atalho', icon: 'star', type: 'command', target: '' });
        await plugin.saveSettings();
        this.display();
      }))
      .addButton((b) => b.setButtonText('Restaurar padrão').onClick(async () => {
        plugin.settings.shortcuts = DEFAULT_SHORTCUTS.map((s) => Object.assign({}, s));
        await plugin.saveSettings();
        this.display();
      }));
    this.displayAgenda(el);
    this.displaySync(el);
  }

  hide() { if (this.unsubSync) { this.unsubSync(); this.unsubSync = null; } }

  displaySync(el) {
    const plugin = this.plugin;
    const s = plugin.settings.sync;
    if (this.unsubSync) this.unsubSync();
    new obsidian.Setting(el).setName('Sincronização').setHeading();
    el.createEl('p', { cls: 'setting-item-description', text: 'Limitação: renomear um arquivo mudando só maiúsculas/minúsculas (ex.: nota.md para Nota.md) não é suportado; os dois nomes são ignorados até você resolver manualmente.' });
    if (!plugin.secretStore()) {
      el.createEl('p', { cls: 'setting-item-description', text: 'Aviso: este Obsidian não tem armazenamento de segredos; o token será salvo em texto no data.json do plugin.' });
    }
    new obsidian.Setting(el)
      .setName('Ativar sincronização')
      .setDesc('Sincroniza a vault inteira (inclusive .obsidian) com o Worker.')
      .addToggle((t) => t.setValue(s.enabled).onChange(async (v) => {
        s.enabled = v;
        await plugin.saveSettings();
        plugin.setSyncStatus({});
        if (v) plugin.runSync(false);
      }));
    new obsidian.Setting(el).setName('URL do Worker').addText((t) => t
      .setPlaceholder('https://sync.seudominio.com').setValue(s.url)
      .onChange(async (v) => { s.url = v.trim(); await plugin.saveSettings(); }));
    new obsidian.Setting(el).setName('Token').addText((t) => {
      t.inputEl.type = 'password';
      t.setPlaceholder('token').setValue(s.token).onChange(async (v) => { s.token = v.trim(); await plugin.saveSettings(); });
    });
    new obsidian.Setting(el).setName('Nome do dispositivo').addText((t) => t
      .setValue(s.device).onChange(async (v) => { s.device = v.trim() || s.device; await plugin.saveSettings(); }));
    new obsidian.Setting(el).setName('Intervalo (minutos)').addText((t) => t
      .setValue(String(s.minutes)).onChange(async (v) => {
        s.minutes = Math.max(1, parseInt(v, 10) || 5);
        await plugin.saveSettings();
        plugin.rescheduleVaultSync();
      }));
    new obsidian.Setting(el)
      .setName('Exclusões extras')
      .setDesc('Um padrão por linha (* ** ?). Ex.: Privado/** ou *.tmp. Linhas com # são ignoradas.')
      .addTextArea((t) => t.setValue(s.excludes).onChange(async (v) => { s.excludes = v; await plugin.saveSettings(); }));
    new obsidian.Setting(el)
      .setName('Sincronizar código de plugins')
      .setDesc('Desligado: main.js, manifest.json e styles.css de plugins não são enviados nem recebidos. Ligado: o código recebido só é aplicado após confirmação.')
      .addToggle((t) => t.setValue(s.syncPlugins).onChange(async (v) => { s.syncPlugins = v; await plugin.saveSettings(); }));
    const status = new obsidian.Setting(el).setName('Status').setDesc(plugin.syncStatusText());
    const sub = () => {
      if (!status.settingEl.isConnected) return false;
      status.setDesc(plugin.syncStatusText());
      return true;
    };
    plugin.syncSubs.add(sub);
    this.unsubSync = () => plugin.syncSubs.delete(sub);
    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Testar conexão').onClick(() => plugin.testSyncConnection()))
      .addButton((b) => b.setButtonText('Sincronizar agora').setCta().onClick(() => plugin.runSync(true)))
      .addButton((b) => b.setButtonText('Confirmar exclusões e sincronizar').onClick(() => plugin.runSync(true, { confirmDeletions: true })));
  }

  displayAgenda(el) {
    const plugin = this.plugin;
    new obsidian.Setting(el).setName('Agenda').setHeading();

    new obsidian.Setting(el).setName('Visão padrão da Agenda').addDropdown((d) => d
      .addOption('month', 'Mês').addOption('week', 'Semana').addOption('day', 'Dia').addOption('list', 'Lista')
      .setValue(plugin.settings.defaultView)
      .onChange(async (v) => { plugin.settings.defaultView = v; await plugin.saveSettings(); }));

    const hour = (key, name) => new obsidian.Setting(el).setName(name).addText((t) => {
      t.inputEl.type = 'number';
      t.inputEl.min = '0';
      t.inputEl.max = '24';
      t.setValue(String(plugin.settings[key])).onChange(async (v) => {
        const n = parseInt(v, 10);
        if (!isFinite(n) || n < 0 || n > 24) return;
        const old = plugin.settings[key];
        plugin.settings[key] = n;
        if (plugin.settings.workEnd <= plugin.settings.workStart) { plugin.settings[key] = old; return; }
        await plugin.saveSettings();
      });
    });
    hour('workStart', 'Início do expediente (hora, grade semanal)');
    hour('workEnd', 'Fim do expediente (hora, grade semanal)');

    new obsidian.Setting(el)
      .setName('Intervalo de atualização dos calendários (min)')
      .setDesc('Mínimo 5.')
      .addText((t) => {
        t.inputEl.type = 'number';
        t.setValue(String(plugin.settings.syncMinutes)).onChange(async (v) => {
          const n = parseInt(v, 10);
          if (!isFinite(n) || n < 5) return;
          plugin.settings.syncMinutes = n;
          await plugin.saveSettings();
          plugin.rescheduleSync();
        });
      });

    new obsidian.Setting(el).setName('Calendários externos (somente leitura)').setHeading();
    el.createEl('p', {
      cls: 'setting-item-description',
      text: 'Informe a URL ICS (https:// ou webcal://). Se o Obsidian tiver armazenamento seguro de segredos, a URL fica nele; caso contrário, fica em texto puro na configuração do plugin dentro da vault (.obsidian/plugins/central/data.json) e será sincronizada ou versionada junto com a vault. Nesse caso, não versione esse arquivo. A URL nunca é exibida em avisos.',
    });
    plugin.settings.calendars.forEach((c, i) => {
      const cache = plugin.settings.icsCache[c.id];
      let status = 'Nunca sincronizado';
      if (cache && cache.lastSync) status = 'Última sincronização: ' + moment(cache.lastSync).format('DD/MM HH:mm');
      if (cache && cache.error) status += ' · Erro: ' + cache.error;
      const row = new obsidian.Setting(el).setDesc(status);
      row.addText((t) => t.setPlaceholder('Nome').setValue(c.name).onChange(async (v) => { c.name = v; await plugin.saveSettings(); }));
      row.addText((t) => {
        t.inputEl.type = 'password';
        t.setPlaceholder('URL ICS').setValue(c.url).onChange(async (v) => { c.url = v.trim(); await plugin.saveSettings(); plugin.syncSoon(); });
      });
      row.addColorPicker((p) => p.setValue(safeColor(c.color) || '#8e6bd8').onChange(async (v) => { c.color = v; await plugin.saveSettings(); }));
      row.addToggle((t) => t.setValue(c.enabled).setTooltip('Ativo').onChange(async (v) => { c.enabled = v; await plugin.saveSettings(); plugin.syncSoon(); }));
      row.addExtraButton((b) => b.setIcon('trash').setTooltip('Remover').onClick(async () => {
        plugin.settings.calendars.splice(i, 1);
        delete plugin.settings.icsCache[c.id];
        plugin.forgetSecret(c);
        await plugin.saveSettings();
        this.display();
      }));
    });
    new obsidian.Setting(el)
      .addButton((b) => b.setButtonText('Adicionar calendário').setCta().onClick(async () => {
        plugin.settings.calendars.push({ id: newCalId(), name: 'Novo calendário', url: '', color: '#8e6bd8', enabled: true });
        await plugin.saveSettings();
        this.display();
      }))
      .addButton((b) => b.setButtonText('Atualizar agora').onClick(async () => {
        await plugin.syncCalendars(true);
        this.display();
      }));
  }

}
