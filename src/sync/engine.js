import { pad2 } from 'obsidian-kit';

export const SYNC_MAX_BYTES = 10 * 1024 * 1024;
export const SYNC_BASE_EXCLUDES = ['workspace.json', 'workspace-mobile.json', 'workspaces.json', 'plugins/central/data.json', 'plugins/central/sync-state.json', 'plugins/central/sync-state.json.tmp'];

export function globToRegExp(g) {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        i++;
        if (g[i + 1] === '/') { re += '(?:.*/)?'; i++; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

export function nfc(p) { return typeof p === 'string' && p.normalize ? p.normalize('NFC') : p; }
export const SYNC_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

// Caminho seguro para tocar o disco: relativo, sem .., sem \, sem controle, sem unidade,
// sem caracteres inválidos no Windows, sem nome reservado e sem segmento terminado em "." ou espaço.
export function isSafeSyncPath(p) {
  if (typeof p !== 'string' || !p || p.length > 1024) return false;
  if (p.includes('\\') || /[\x00-\x1f\x7f]/.test(p) || /[:*?"<>|]/.test(p)) return false;
  if (p.startsWith('/')) return false;
  for (const s of p.split('/')) {
    if (!s || s === '.' || s === '..' || SYNC_RESERVED.test(s) || /[. ]$/.test(s)) return false;
  }
  return true;
}

export function syncTimeoutMs(bytes) { return 30000 + 10000 * Math.ceil((bytes || 0) / 1048576); }

// id do plugin se o caminho for código de plugin (main.js, manifest.json, styles.css).
export function pluginCodeId(path, cfg) {
  const pre = (cfg || '.obsidian') + '/plugins/';
  if (!path.startsWith(pre)) return null;
  const m = /^([^/]+)\/(main\.js|manifest\.json|styles\.css)$/.exec(path.slice(pre.length));
  return m ? m[1] : null;
}

export function parseExcludes(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

// Regras fixas + lista do usuário (glob simples: * ** ?; padrão sem "/" vale para qualquer nível).
export function isSyncExcluded(path, userPatterns, configDir, opts) {
  const cfg = configDir || '.obsidian';
  const p = String(path).replace(/^\/+/, '').replace(/\/+$/, '');
  if (p.endsWith('.sync-tmp')) return true;
  if (p.split('/').pop().startsWith('~novel-tmp-')) return true;
  if (/(^|\/)node_modules(\/|$)/.test(p)) return true;
  if (p === '.trash' || p.startsWith('.trash/')) return true;
  if (p === '.git' || p.startsWith('.git/')) return true;
  if (p === cfg + '/cache' || p.startsWith(cfg + '/cache/')) return true;
  for (const f of SYNC_BASE_EXCLUDES) if (p === cfg + '/' + f) return true;
  if (opts && opts.noPluginCode && pluginCodeId(p, cfg)) return true;
  const segs = p.split('/');
  for (const pat of userPatterns || []) {
    const re = globToRegExp(pat.replace(/\/+$/, ''));
    if (re.test(p)) return true;
    for (let i = 1; i < segs.length; i++) if (re.test(segs.slice(0, i).join('/'))) return true;
    if (!pat.includes('/') && segs.some((s) => re.test(s))) return true;
  }
  return false;
}

// Decisão 3-way por caminho. local/remote/base: ver contrato (remote.deleted = tombstone; remote null = sem linha).
export const sameC = (a, b) => a.hash === b.hash && (a.size == null || b.size == null || a.size === b.size);

export function decide(local, remote, base) {
  const rEx = !!(remote && !remote.deleted);
  const lEx = !!local;
  if (!base) {
    if (lEx && rEx) return { action: sameC(local, remote) ? 'adopt' : 'conflict' };
    if (lEx) {
      if (remote && remote.deleted) return { action: 'conflict' }; // apagado em outro dispositivo: usuário escolhe
      return { action: 'push', baseVersion: remote ? remote.version : 0 };
    }
    if (rEx) return { action: 'pull' };
    return { action: 'noop' };
  }
  if (lEx) {
    if (sameC(local, base)) {
      if (rEx) {
        if (remote.version === base.version) return { action: 'noop' };
        return { action: sameC(remote, base) ? 'adopt' : 'pull' };
      }
      if (remote && remote.deleted) return { action: 'delete-local' };
      return { action: 'push', baseVersion: 0 }; // servidor perdeu a linha: reenvia
    }
    if (rEx) {
      if (remote.version === base.version) return { action: 'push', baseVersion: remote.version };
      if (sameC(remote, local)) return { action: 'adopt' };
      if (sameC(remote, base)) return { action: 'push', baseVersion: remote.version }; // só a versão subiu, conteúdo igual
      return { action: 'conflict' };
    }
    return { action: 'push', baseVersion: remote ? remote.version : 0 };
  }
  if (rEx) {
    if (remote.version === base.version || sameC(remote, base)) return { action: 'delete-remote', baseVersion: remote.version };
    return { action: 'pull' }; // alteração remota vence a exclusão local
  }
  return { action: 'forget' };
}

export function conflictName(path, device, date) {
  let dev = String(device == null ? '' : device).replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').trim();
  if (!dev || /^\.+$/.test(dev)) dev = '-';
  const i = path.lastIndexOf('/');
  const dir = i >= 0 ? path.slice(0, i + 1) : '';
  const file = i >= 0 ? path.slice(i + 1) : path;
  const dot = file.lastIndexOf('.');
  const name = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot) : '';
  const when = date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) + ' ' + pad2(date.getHours()) + pad2(date.getMinutes());
  return dir + name + ' (conflito ' + dev + ' ' + when + ')' + ext;
}

export function syncStamp(d) {
  return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
}

export async function sha256Hex(buf) {
  const c = typeof crypto !== 'undefined' ? crypto : window.crypto;
  const d = await c.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function runPool(items, n, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(workers);
}

export class SyncConflictError extends Error {
  constructor(current) { super('conflito de versão'); this.current = current || null; }
}

export function syncHttpError(res) {
  if (res.status === 401) return new Error('Token inválido (401)');
  if (res.status === 503) return new Error('Worker sem token configurado — rode wrangler secret put SYNC_TOKEN');
  return new Error('HTTP ' + res.status);
}

// Motor de sincronização; todas as dependências (rede, arquivos, hash, relógio) são injetadas.
export class SyncEngine {
  constructor(d) {
    this.d = d;
    this.state = d.state;
    this.state.base = this.state.base || {};
    this.state.remote = this.state.remote || {};
    this.state.hc = this.state.hc || {};
    this.state.cursor = this.state.cursor || 0;
    this.warned = d.warned || new Set();
    this.cfg = d.configDir || '.obsidian';
  }

  warnOnce(msg) { if (!this.warned.has(msg)) { this.warned.add(msg); this.d.notice(msg); } this.stats.skipped++; }

  rp(path) { const r = this.state.remote[path]; return (r && r.raw) || path; }

  excluded(p) { return isSyncExcluded(p, this.d.excludes, this.cfg, { noPluginCode: !!this.d.noPluginCode }); }

  req(method, path, extra) { return this.d.http(Object.assign({ method, path }, extra || {})); }

  async persist() {
    if (!this.d.persist || this.persisting) return;
    this.persisting = true;
    try { await this.d.persist(); } catch (e) { /* ignora */ } finally { this.persisting = false; }
  }

  async run() {
    const d = this.d;
    this.stats = { pushed: 0, pulled: 0, deletedLocal: 0, deletedRemote: 0, conflicts: 0, conflictsPending: 0, postponed: 0, skipped: 0, pluginDeferred: 0, errors: [], pluginUpdated: false };
    this.stamp = syncStamp(d.now());
    await this.fetchManifest();
    const { files: local, skipped } = await this.scanLocal();
    const paths = new Set(local.keys());
    for (const p of Object.keys(this.state.remote)) if (isSafeSyncPath(p) && !this.excluded(p)) paths.add(p);
    for (const p of Object.keys(this.state.base)) if (isSafeSyncPath(p) && !this.excluded(p)) paths.add(p);
    const groups = new Map();
    for (const p of paths) {
      const r = this.state.remote[p];
      if (!local.has(p) && !(r && !r.deleted)) continue;
      const k = p.toLowerCase();
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(p);
    }
    const collide = new Set();
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      for (const p of g) collide.add(p);
      this.warnOnce('Caminhos que só diferem por maiúsculas/minúsculas foram ignorados: ' + g.slice(0, 3).map((x) => JSON.stringify(x)).join(', '));
    }
    // arquivos locais ignorados no scan (grandes, nome inválido, duplicados) nunca contam como apagados
    const plan = Array.from(paths).sort().filter((p) => !collide.has(p) && !skipped.has(p)).map((p) => {
      const loc = local.get(p) || null;
      const dec = decide(loc ? { hash: loc.hash, size: loc.size } : null, this.state.remote[p] || null, this.state.base[p] || null);
      return { p, loc, dec };
    });

    const dels = plan.filter((it) => it.dec.action === 'delete-remote' || it.dec.action === 'delete-local').length;
    const known = Object.keys(this.state.base).length;
    if (!d.confirmDeletions && dels > 10 && dels > known * 0.2) {
      const e = new Error('Muitas exclusões (' + dels + ') — confirme em Configurações');
      e.guard = true;
      e.count = dels;
      throw e;
    }

    let planned = plan;
    this.choices = {};
    const confl = plan.filter((it) => it.dec.action === 'conflict');
    if (confl.length) {
      let picked = null;
      if (d.resolveConflicts) {
        try { picked = await d.resolveConflicts(confl.map((it) => ({ path: it.p, local: it.loc && { hash: it.loc.hash, size: it.loc.size, mtime: it.loc.mtime }, remote: this.state.remote[it.p] || null, remoteDeleted: !!(this.state.remote[it.p] && this.state.remote[it.p].deleted) }))); } catch (e) { picked = null; }
      }
      const pend = new Set();
      for (const it of confl) {
        const c = picked && picked[it.p];
        if (c === 'local' || c === 'remote') this.choices[it.p] = c; else pend.add(it.p);
      }
      if (pend.size) {
        this.stats.conflictsPending = pend.size;
        planned = plan.filter((it) => !pend.has(it.p));
      }
    }

    let exec = planned;
    if (d.confirmPlugins) {
      const inc = planned.filter((it) => ['pull', 'conflict', 'delete-local'].includes(it.dec.action) && pluginCodeId(it.p, this.cfg));
      if (inc.length) {
        const ids = Array.from(new Set(inc.map((it) => pluginCodeId(it.p, this.cfg)))).sort();
        if (!(await d.confirmPlugins(ids))) {
          const defer = new Set(inc.map((it) => it.p));
          exec = planned.filter((it) => !defer.has(it.p));
          this.stats.pluginDeferred = inc.length;
        }
      }
    }

    let ops = 0;
    await runPool(exec, 3, async (it) => {
      try {
        await this.syncPath(it.p, it.loc, false);
        if (it.dec.action !== 'noop' && ++ops % 20 === 0) await this.persist();
      } catch (e) {
        this.stats.errors.push(it.p + ': ' + (e && e.message ? e.message : 'erro'));
      }
    });
    await this.prune();
    return this.stats;
  }

  async fetchManifest() {
    const st = this.state;
    const full = !st.cursor || !Object.keys(st.remote).length || (this.d.now().getTime() - (st.fullAt || 0)) > 86400000;
    const res = await this.req('GET', '/v1/manifest' + (full ? '' : '?since=' + st.cursor));
    if (res.status !== 200 || !res.json) throw syncHttpError(res);
    if (full) { st.remote = {}; st.fullAt = this.d.now().getTime(); }
    for (const row of res.json.files || []) {
      const raw = row && row.path;
      const p = nfc(raw);
      if (!isSafeSyncPath(p)) { this.warnOnce('Caminho inválido do servidor ignorado: ' + JSON.stringify(String(raw)).slice(0, 80)); continue; }
      if (this.excluded(p)) continue;
      st.remote[p] = Object.assign({}, row, { path: p }, p !== raw ? { raw } : {});
    }
    if (typeof res.json.cursor === 'number') st.cursor = res.json.cursor;
  }

  async listAll(dir) {
    const out = [];
    const r = await this.d.fs.list(dir);
    for (const f of r.files) out.push(String(f).replace(/^\/+/, ''));
    for (const sub of r.folders) {
      const s = String(sub).replace(/^\/+/, '');
      if (!this.excluded(s)) out.push(...await this.listAll(s));
    }
    return out;
  }

  // Retorna { files: Map(caminho NFC -> info), skipped: Set } — "skipped" existe no disco mas não é sincronizável agora.
  async scanLocal() {
    const d = this.d;
    const out = new Map();
    const skipped = new Set();
    const seen = new Set();
    const dup = new Set();
    const max = d.maxBytes || SYNC_MAX_BYTES;
    let list = await this.listAll('/');
    const tmps = list.filter((p) => p.endsWith('.sync-tmp'));
    if (tmps.length) {
      // sobras de uma escrita interrompida: recupera se o destino sumiu, senão descarta
      const have = new Set(list);
      for (const t of tmps) {
        const target = t.slice(0, -'.sync-tmp'.length);
        try {
          if (!have.has(target)) { await d.fs.rename(t, target); list.push(target); } else await d.fs.remove(t);
        } catch (e) { /* tenta de novo no próximo ciclo */ }
      }
      list = list.filter((p) => !p.endsWith('.sync-tmp'));
    }
    for (const p of list) {
      if (this.excluded(p)) continue;
      const key = nfc(p);
      if (!isSafeSyncPath(key)) { this.warnOnce('Arquivo local com nome inválido ignorado: ' + JSON.stringify(key).slice(0, 80)); skipped.add(key); continue; }
      const stt = await d.fs.stat(p);
      if (!stt) { skipped.add(key); continue; }
      if (stt.size > max) {
        if (!this.warned.has(p)) { this.warned.add(p); d.notice('Arquivo grande demais para sincronizar (> 10 MB): ' + p); }
        skipped.add(key);
        continue;
      }
      let hash;
      const hc = this.state.hc[p];
      if (hc && hc.size === stt.size && hc.mtime === stt.mtime) hash = hc.hash;
      else {
        hash = await d.sha256(await d.fs.readBinary(p));
        this.state.hc[p] = { size: stt.size, mtime: stt.mtime, hash };
      }
      seen.add(p);
      if (dup.has(key)) continue;
      if (out.has(key)) { this.warnOnce('Dois arquivos locais com o mesmo nome normalizado: ' + JSON.stringify(key).slice(0, 80)); out.delete(key); dup.add(key); skipped.add(key); continue; }
      out.set(key, { hash, size: stt.size, mtime: stt.mtime, fsPath: p });
    }
    for (const p of Object.keys(this.state.hc)) if (!seen.has(p)) delete this.state.hc[p];
    return { files: out, skipped };
  }

  // true = copiado (ou o arquivo não existe); false = falhou e o arquivo NÃO deve ser alterado.
  async backup(path) {
    try {
      if (!(await this.d.fs.exists(path))) return true;
      const buf = await this.d.fs.readBinary(path);
      const dest = '.trash/sync/' + this.stamp + '/' + path;
      await this.d.raw.mkdirp(dest.slice(0, dest.lastIndexOf('/')));
      await this.d.raw.writeBinary(dest, buf);
      return true;
    } catch (e) { return false; }
  }

  // O arquivo local continua igual ao que foi escaneado? (evita sobrescrever edição feita durante a sync)
  async stable(path, loc) {
    const now = await this.d.fs.stat(path);
    if (!loc) return !now;
    return !!now && now.size === loc.size && now.mtime === loc.mtime;
  }

  async prune() {
    const raw = this.d.raw;
    try {
      if (!(await raw.exists('.trash/sync'))) return;
      const cutoff = this.d.now().getTime() - 7 * 86400000;
      for (const f of (await raw.list('.trash/sync')).folders) {
        const m = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(f);
        if (m && new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() < cutoff) await raw.rmdir(f, true);
      }
    } catch (e) { /* limpeza é opcional */ }
  }

  setRemote(path, row) {
    const prev = this.state.remote[path];
    this.state.remote[path] = Object.assign({ path }, prev && prev.raw ? { raw: prev.raw } : {}, row);
  }

  async put(path, baseVersion, buf, mtime, hash) {
    const res = await this.req('PUT', '/v1/file?path=' + encodeURIComponent(this.rp(path)) + '&base=' + baseVersion, {
      headers: { 'X-Hash': hash, 'X-Mtime': String(mtime), 'X-Device': this.d.device },
      body: buf,
      contentType: 'application/octet-stream',
      size: buf.byteLength,
    });
    if (res.status === 409) throw new SyncConflictError(res.json && res.json.current);
    if (res.status !== 200 || !res.json) throw syncHttpError(res);
    if (res.json.hash && res.json.hash !== hash) throw new Error('o servidor devolveu hash diferente do enviado; será reavaliado no próximo ciclo');
    this.setRemote(path, { hash, version: res.json.version, size: buf.byteLength, mtime, deleted: false });
    return res.json.version;
  }

  async get(path, expected) {
    const max = this.d.maxBytes || SYNC_MAX_BYTES;
    const r0 = this.state.remote[path];
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await this.req('GET', '/v1/file?path=' + encodeURIComponent(this.rp(path)), { size: (r0 && r0.size) || 0 });
      if (res.status === 404) return null;
      if (res.status !== 200) throw syncHttpError(res);
      const buf = res.arrayBuffer;
      if (!buf || buf.byteLength > max) throw new Error('arquivo remoto inválido ou grande demais (> 10 MB)');
      const hash = await this.d.sha256(buf);
      const exp = (res.headers && res.headers['x-hash']) || expected;
      if (exp && exp !== hash) {
        if (attempt === 1) throw new Error('hash divergente no download; arquivo ignorado');
        continue;
      }
      return {
        buf, hash,
        version: parseInt(res.headers && res.headers['x-version'], 10) || 0,
        mtime: parseInt(res.headers && res.headers['x-mtime'], 10) || this.d.now().getTime(),
      };
    }
    return null;
  }

  // Escreve em "<arquivo>.sync-tmp" e troca pelo destino (rename; se o adaptador recusar, remove o destino e tenta de novo).
  async writeLocal(path, got) {
    const fs = this.d.fs;
    const tmp = path + '.sync-tmp';
    await fs.write(tmp, got.buf, got.mtime);
    try {
      try { await fs.rename(tmp, path); } catch (e) {
        if (await fs.exists(path)) await fs.remove(path);
        await fs.rename(tmp, path);
      }
    } catch (e) {
      await fs.write(path, got.buf, got.mtime);
      try { if (await fs.exists(tmp)) await fs.remove(tmp); } catch (e2) { /* ignora */ }
    }
    const stt = await fs.stat(path);
    if (stt) this.state.hc[path] = { size: stt.size, mtime: stt.mtime, hash: got.hash };
    if (pluginCodeId(path, this.cfg)) this.stats.pluginUpdated = true;
  }

  async syncPath(path, loc, retry) {
    const st = this.state;
    const remote = st.remote[path] || null;
    const base = st.base[path] || null;
    const lp = (loc && loc.fsPath) || path;
    const max = this.d.maxBytes || SYNC_MAX_BYTES;
    const tooBig = () => { if (remote && !remote.deleted && remote.size > max) { this.warnOnce('Arquivo remoto grande demais para sincronizar (> 10 MB): ' + path); return true; } return false; };
    const dec = decide(loc ? { hash: loc.hash, size: loc.size } : null, remote, base);
    const busy = () => this.d.isBusy && this.d.isBusy(path);
    const postpone = () => { this.stats.postponed++; };
    try {
      switch (dec.action) {
        case 'noop': return;
        case 'forget': delete st.base[path]; delete st.hc[path]; return;
        case 'adopt': st.base[path] = { hash: loc.hash, size: loc.size, version: remote.version }; return;
        case 'push': {
          // arquivo zerado e recém-modificado, mas a base tinha conteúdo: provável escrita em andamento
          if (loc.size === 0 && base && base.size > 0 && this.d.now().getTime() - loc.mtime < 10000) { postpone(); return; }
          const buf = await this.d.fs.readBinary(lp);
          const hash = await this.d.sha256(buf);
          const version = await this.put(path, dec.baseVersion, buf, loc.mtime, hash);
          st.base[path] = { hash, size: buf.byteLength, version };
          this.stats.pushed++;
          return;
        }
        case 'pull': {
          if (busy()) { postpone(); return; }
          if (tooBig()) return;
          const got = await this.get(path, remote && remote.hash);
          if (!got) {
            this.setRemote(path, Object.assign({}, remote, { deleted: true }));
            if (!retry) return this.syncPath(path, loc, true);
            throw new Error('arquivo remoto ausente');
          }
          if (busy() || !(await this.stable(lp, loc))) { postpone(); return; }
          if (loc && !(await this.backup(lp))) throw new Error('não foi possível guardar a cópia de segurança; arquivo local mantido');
          await this.writeLocal(lp, got);
          st.base[path] = { hash: got.hash, size: got.buf.byteLength, version: got.version };
          this.setRemote(path, { hash: got.hash, version: got.version, size: got.buf.byteLength, mtime: got.mtime, deleted: false });
          this.stats.pulled++;
          return;
        }
        case 'delete-local': {
          if (busy() || !(await this.stable(lp, loc))) { postpone(); return; }
          if (!(await this.backup(lp))) throw new Error('não foi possível guardar a cópia de segurança; arquivo local mantido');
          await this.d.fs.remove(lp);
          delete st.base[path];
          delete st.hc[lp];
          this.stats.deletedLocal++;
          return;
        }
        case 'delete-remote': {
          const res = await this.req('DELETE', '/v1/file?path=' + encodeURIComponent(this.rp(path)) + '&base=' + dec.baseVersion);
          if (res.status === 409) throw new SyncConflictError(res.json && res.json.current);
          if (res.status !== 200 || !res.json) throw syncHttpError(res);
          this.setRemote(path, { hash: '', version: res.json.version, deleted: true });
          delete st.base[path];
          this.stats.deletedRemote++;
          return;
        }
        case 'conflict': {
          const choice = this.choices && this.choices[path];
          if (!choice) { this.stats.conflictsPending++; return; }
          if (busy()) { postpone(); return; }
          const tomb = !!(remote && remote.deleted);
          if (choice === 'local') {
            if (loc.size === 0 && base && base.size > 0 && this.d.now().getTime() - loc.mtime < 10000) { postpone(); return; }
            if (!(await this.stable(lp, loc))) { postpone(); return; }
            const buf = await this.d.fs.readBinary(lp);
            const hash = await this.d.sha256(buf);
            const version = await this.put(path, tomb ? 0 : remote.version, buf, loc.mtime, hash);
            st.base[path] = { hash, size: buf.byteLength, version };
            this.stats.pushed++;
            this.stats.conflicts++;
            return;
          }
          if (tomb) {
            if (!(await this.stable(lp, loc))) { postpone(); return; }
            if (!(await this.backup(lp))) throw new Error('não foi possível guardar a cópia de segurança; arquivo local mantido');
            await this.d.fs.remove(lp);
            delete st.base[path];
            delete st.hc[lp];
            this.stats.deletedLocal++;
            this.stats.conflicts++;
            return;
          }
          if (tooBig()) return;
          const got = await this.get(path, remote && remote.hash);
          if (!got) { this.setRemote(path, Object.assign({}, remote, { deleted: true })); if (!retry) return this.syncPath(path, loc, true); throw new Error('arquivo remoto ausente'); }
          if (busy() || !(await this.stable(lp, loc))) { postpone(); return; }
          if (!(await this.backup(lp))) throw new Error('não foi possível guardar a cópia de segurança; arquivo local mantido');
          await this.writeLocal(lp, got);
          st.base[path] = { hash: got.hash, size: got.buf.byteLength, version: got.version };
          this.setRemote(path, { hash: got.hash, version: got.version, size: got.buf.byteLength, mtime: got.mtime, deleted: false });
          this.stats.pulled++;
          this.stats.conflicts++;
          return;
        }
        default: return;
      }
    } catch (e) {
      if (e instanceof SyncConflictError && !retry) {
        const cur = e.current;
        if (cur) this.setRemote(path, Object.assign({}, remote, { version: cur.version, hash: cur.hash || '', deleted: !!cur.deleted }));
        return this.syncPath(path, loc, true);
      }
      throw e;
    }
  }
}
