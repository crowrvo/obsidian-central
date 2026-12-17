import * as obsidian from 'obsidian';
import { moment } from '../constants.js';
import { SyncEngine, isSyncExcluded, parseExcludes, sha256Hex, syncTimeoutMs } from '../sync/engine.js';
import { buildSyncFs, reconcileIndexed } from '../sync/fs.js';
import { PluginCodeModal } from '../sync/plugin-code-modal.js';
import { ConflictModal } from '../sync/conflict-modal.js';

export class SyncMethods {
  // ---------- sincronização (plugin) ----------
  syncSecretId() { return 'central-sync-token'; }

  async loadSync(saved) {
    const s = Object.assign({ enabled: false, url: '', token: '', device: '', minutes: 5, excludes: '', syncPlugins: true }, saved && saved.sync);
    s.minutes = Math.max(1, Number(s.minutes) || 5);
    let migrate = false;
    if (!s.device) {
      const P = obsidian.Platform || {};
      const mobile = !!(P.isMobile || P.isMobileApp || P.isAndroidApp || P.isIosApp);
      s.device = (mobile ? 'celular' : 'desktop') + '-' + Math.random().toString(36).slice(2, 6);
      migrate = true;
    }
    {
      const P = obsidian.Platform || {};
      if ((P.isMobile || P.isMobileApp || P.isAndroidApp || P.isIosApp) && /^desktop-/.test(s.device)) { s.device = s.device.replace(/^desktop-/, 'celular-'); migrate = true; }
    }
    const st = this.secretStore();
    if (st && s.secret) {
      try { const v = await st.getSecret(this.syncSecretId()); s.token = typeof v === 'string' ? v : ''; } catch (e) { s.token = ''; }
    } else if (st && s.token) migrate = true;
    delete s.secret;
    this.settings.sync = s;
    if (migrate) await this.saveData(this.persistable());
  }

  syncHost() {
    try { return new URL(String(this.settings.sync.url).trim()).host; } catch (e) { return 'servidor'; }
  }

  syncSanitize(m) {
    let t = String(m || 'erro');
    const s = this.settings.sync;
    for (const x of [s.token, s.url && s.url.trim()]) if (x) t = t.split(x).join('***');
    return t;
  }

  syncHttp() {
    return async (o) => {
      const s = this.settings.sync;
      const base = s.url.trim().replace(/\/+$/, '');
      const headers = Object.assign({}, o.headers);
      if (!o.noAuth) headers.Authorization = 'Bearer ' + s.token;
      let timer;
      const timeout = new Promise((_, rej) => { timer = window.setTimeout(() => rej(new Error('tempo esgotado')), syncTimeoutMs(o.size)); });
      try {
        const r = await Promise.race([
          obsidian.requestUrl({ url: base + o.path, method: o.method, headers, body: o.body, contentType: o.contentType, throw: false }),
          timeout,
        ]);
        const hs = {};
        for (const k of Object.keys(r.headers || {})) hs[k.toLowerCase()] = r.headers[k];
        const isFile = o.method === 'GET' && o.path.startsWith('/v1/file');
        let json = null;
        if (!isFile) { try { json = r.json; } catch (e) { json = null; } }
        return { status: r.status, json, arrayBuffer: isFile && r.status === 200 ? r.arrayBuffer : null, headers: hs };
      } catch (e) {
        throw new Error(this.syncSanitize(e && e.message));
      } finally { window.clearTimeout(timer); }
    };
  }

  syncStatePath() { return this.app.vault.configDir + '/plugins/' + this.manifest.id + '/sync-state.json'; }

  async loadSyncState() {
    const ad = this.app.vault.adapter;
    const p = this.syncStatePath();
    for (const f of [p, p + '.tmp']) {
      try {
        if (await ad.exists(f)) {
          const o = JSON.parse(await ad.read(f));
          if (o && typeof o === 'object') return o;
        }
      } catch (e) { /* corrompido: tenta o próximo */ }
    }
    return {};
  }

  async saveSyncState() {
    const ad = this.app.vault.adapter;
    const p = this.syncStatePath();
    const tmp = p + '.tmp';
    try {
      await ad.write(tmp, JSON.stringify(this.syncState || {}));
      try { await ad.rename(tmp, p); } catch (e) {
        try { if (await ad.exists(p)) await ad.remove(p); } catch (e2) { /* ignora */ }
        await ad.rename(tmp, p);
      }
    } catch (e) { /* ignora */ }
  }

  syncDeps(state, opts) {
    const ad = this.app.vault.adapter;
    const mk = async (dir) => {
      if (!dir || await ad.exists(dir)) return;
      const i = dir.lastIndexOf('/');
      if (i > 0) await mk(dir.slice(0, i));
      try { await ad.mkdir(dir); } catch (e) { if (!(await ad.exists(dir))) throw e; }
    };
    return {
      state,
      device: this.settings.sync.device,
      excludes: parseExcludes(this.settings.sync.excludes),
      configDir: this.app.vault.configDir,
      warned: this.syncWarned,
      noPluginCode: !this.settings.sync.syncPlugins,
      confirmDeletions: !!(opts && opts.confirmDeletions),
      confirmPlugins: (ids) => new Promise((res) => new PluginCodeModal(this.app, ids, res).open()),
      resolveConflicts: (list) => (opts && opts.manual ? new Promise((res) => { const m = new ConflictModal(this.app, list, (v) => { if (this.conflictModal === m) this.conflictModal = null; res(v); }); this.conflictModal = m; m.open(); }) : Promise.resolve(null)),
      persist: () => this.saveSyncState(),
      now: () => new Date(),
      notice: (m) => new obsidian.Notice(m),
      sha256: sha256Hex,
      http: this.syncHttp(),
      isBusy: (p) => {
        const f = this.app.workspace.getActiveFile();
        return !!f && f.path === p && Date.now() - (this.syncTouched[p] || 0) < 2000;
      },
      fs: buildSyncFs(this.app, { restartHint: () => this.restartHint() }),
      raw: {
        mkdirp: mk,
        writeBinary: (p, buf) => ad.writeBinary(p, buf),
        exists: (p) => ad.exists(p),
        list: async (p) => { const r = await ad.list(p); return { files: r.files || [], folders: r.folders || [] }; },
        rmdir: (p, rec) => ad.rmdir(p, rec),
      },
    };
  }

  restartHint() {
    if (this.restartHinted) return;
    this.restartHinted = true;
    new obsidian.Notice('Reinicie o Obsidian para ver os arquivos recebidos.');
  }

  // Arquivos que existem no disco (e na base do sync) mas não no índice do Obsidian.
  async reindexReceived() {
    const vault = this.app.vault;
    const ad = vault.adapter;
    const cfg = vault.configDir;
    const state = this.syncState || await this.loadSyncState();
    let missing = 0;
    let fixed = 0;
    for (const p of Object.keys(state.base || {})) {
      if (p === cfg || p.startsWith(cfg + '/') || p.startsWith('.trash/')) continue;
      if (vault.getAbstractFileByPath(p) || !(await ad.exists(p))) continue;
      missing++;
      if (await reconcileIndexed(this.app, p)) fixed++;
    }
    if (!missing) new obsidian.Notice('Todos os arquivos sincronizados já estão no índice.');
    else if (fixed === missing) new obsidian.Notice('Reindexados ' + fixed + ' arquivo(s).');
    else { this.restartHint(); }
  }

  setSyncStatus(patch) {
    this.syncStatus = Object.assign({}, this.syncStatus, patch);
    for (const fn of Array.from(this.syncSubs)) { if (fn() === false) this.syncSubs.delete(fn); }
  }

  syncStatusText() {
    const st = this.syncStatus || {};
    const parts = [];
    if (st.state === 'syncing') parts.push('Sincronizando...');
    if (st.at) {
      parts.push('Última sincronização: ' + moment(st.at).format('DD/MM HH:mm'));
      const x = st.stats;
      if (x) parts.push('enviados ' + x.pushed + ', baixados ' + x.pulled + ', removidos ' + (x.deletedLocal + x.deletedRemote) + '; conflitos resolvidos ' + x.conflicts + (x.conflictsPending ? ', ' + x.conflictsPending + ' conflitos pendentes' : '') + (x.postponed ? ', adiados ' + x.postponed : ''));
    }
    if (st.error) parts.push('Erro: ' + st.error);
    return parts.length ? parts.join(' - ') : 'Ainda não sincronizado.';
  }

  bindSyncBadge(el) {
    let first = true;
    const paint = () => {
      if (!first && !el.isConnected) return false;
      first = false;
      const st = this.syncStatus || {};
      const state = st.state || 'idle';
      el.className = 'central-sync-badge is-' + state;
      el.style.display = this.settings.sync.enabled ? '' : 'none';
      el.setText(state === 'ok' && st.stats && st.stats.conflictsPending ? st.stats.conflictsPending + ' conflitos' : state === 'syncing' ? 'Sincronizando' : state === 'error' ? 'Erro de sincronização' : st.at ? 'Sincronizado ' + moment(st.at).format('HH:mm') : 'Sincronizar');
      el.setAttr('title', this.syncStatusText());
      return true;
    };
    el.addEventListener('click', () => this.runSync(true));
    this.syncSubs.add(paint);
    paint();
    return () => this.syncSubs.delete(paint);
  }

  async runSync(manual, opts) {
    const s = this.settings.sync;
    this.vaultSyncLastTick = Date.now();
    if (!s.enabled) { if (manual) new obsidian.Notice('Ative a sincronização nas configurações do Trabalho.'); return; }
    if (!/^https?:\/\//i.test(String(s.url).trim()) || !s.token) {
      this.setSyncStatus({ state: 'error', error: 'Configure a URL e o token.' });
      if (manual) new obsidian.Notice('Sincronização: configure a URL e o token.');
      return;
    }
    if (this.syncRunning) {
      this.syncQueued = true;
      if (manual) new obsidian.Notice('Sincronização já em andamento.');
      return;
    }
    this.syncRunning = true;
    for (const k of Object.keys(this.syncTouched)) if (Date.now() - this.syncTouched[k] > 60000) delete this.syncTouched[k];
    this.setSyncStatus({ state: 'syncing' });
    let prevErr = this.syncStatus.error;
    try {
      const key = (await sha256Hex(new TextEncoder().encode(String(s.url).trim()).buffer)).slice(0, 16);
      let state = this.syncState || await this.loadSyncState();
      if (state.server !== key) state = { server: key };
      this.syncState = state;
      const stats = await new SyncEngine(this.syncDeps(state, Object.assign({}, opts, { manual: !!manual }))).run();
      await this.saveSyncState();
      const err = stats.errors.length ? this.syncSanitize(stats.errors[0]) + (stats.errors.length > 1 ? ' (+' + (stats.errors.length - 1) + ')' : '') : '';
      this.setSyncStatus({ state: err ? 'error' : 'ok', at: Date.now(), stats, error: err });
      if (err && (manual || err !== prevErr)) new obsidian.Notice('Sincronização com falhas em ' + this.syncHost() + '. Veja o status nas configurações.');
      else if (manual) new obsidian.Notice('Sincronizado: enviados ' + stats.pushed + ', baixados ' + stats.pulled + '.');
      if (stats.conflictsPending && stats.conflictsPending !== this.syncConflictsNoticed) new obsidian.Notice(stats.conflictsPending + ' conflitos — sincronize manualmente para escolher');
      this.syncConflictsNoticed = stats.conflictsPending || 0;
      if (stats.pluginUpdated) new obsidian.Notice('Plugin atualizado pela sincronização — recarregue o Obsidian');
      if (stats.postponed) this.syncDebounced();
    } catch (e) {
      await this.saveSyncState();
      const msg = this.syncSanitize(e && e.message);
      this.setSyncStatus({ state: 'error', error: msg });
      if (manual || msg !== prevErr) new obsidian.Notice('Sincronização falhou (' + this.syncHost() + '): ' + msg);
    } finally {
      this.syncRunning = false;
      if (this.syncQueued) { this.syncQueued = false; window.setTimeout(() => this.runSync(false), 500); }
    }
  }

  async testSyncConnection() {
    const host = this.syncHost();
    try {
      const http = this.syncHttp();
      const h = await http({ method: 'GET', path: '/v1/health', noAuth: true });
      if (h.status !== 200) { new obsidian.Notice('Servidor ' + host + ' respondeu HTTP ' + h.status + ' no health.'); return; }
      const m = await http({ method: 'GET', path: '/v1/manifest?since=999999999999' });
      if (m.status === 401) new obsidian.Notice('Token inválido.');
      else if (m.status === 503) new obsidian.Notice('Worker sem token configurado — rode wrangler secret put SYNC_TOKEN');
      else if (m.status !== 200) new obsidian.Notice('Manifest em ' + host + ' respondeu HTTP ' + m.status + '.');
      else new obsidian.Notice('Conexão OK com ' + host + '.');
    } catch (e) {
      new obsidian.Notice('Falha ao conectar em ' + host + ': ' + this.syncSanitize(e && e.message));
    }
  }

  rescheduleVaultSync() {
    if (this.vaultSyncTimer) window.clearInterval(this.vaultSyncTimer);
    const ms = Math.max(1, Number(this.settings.sync.minutes) || 5) * 60000;
    this.vaultSyncMs = ms;
    if (!this.vaultSyncLastTick) this.vaultSyncLastTick = Date.now();
    // Em segundo plano (minimizado, outra janela em foco, app do celular fechado na tela) não consulta o servidor:
    // economiza requisições. Edições locais continuam subindo pelo debounce de onVaultChange.
    this.vaultSyncTimer = window.setInterval(() => {
      if (!this.settings.sync.enabled || this.appInBackground()) return;
      this.vaultSyncLastTick = Date.now();
      this.runSync(false);
    }, ms);
    this.registerInterval(this.vaultSyncTimer);
    if (!this.vaultSyncFgHooked) {
      this.vaultSyncFgHooked = true;
      // Ao voltar para o app, sincroniza na hora se a última consulta já passou do intervalo.
      const onForeground = () => {
        if (!this.settings.sync.enabled || this.appInBackground()) return;
        if (Date.now() - (this.vaultSyncLastTick || 0) < (this.vaultSyncMs || 300000)) return;
        this.vaultSyncLastTick = Date.now();
        this.runSync(false);
      };
      this.registerDomEvent(document, 'visibilitychange', onForeground);
      this.registerDomEvent(window, 'focus', onForeground);
    }
  }

  appInBackground() {
    return document.visibilityState === 'hidden' || (typeof document.hasFocus === 'function' && !document.hasFocus());
  }

  onVaultChange(file, oldPath) {
    if (!file) return;
    const s = this.settings.sync;
    this.syncTouched[file.path] = Date.now();
    if (oldPath) this.syncTouched[oldPath] = Date.now();
    if (!s.enabled || this.syncRunning) return;
    const ex = parseExcludes(s.excludes);
    const cfg = this.app.vault.configDir;
    const o = { noPluginCode: !s.syncPlugins };
    if ([file.path, oldPath].some((p) => p && !isSyncExcluded(p, ex, cfg, o))) this.syncDebounced();
  }
}
