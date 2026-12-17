// Tenta indexar um arquivo que existe no disco mas não no índice do Obsidian (mobile não tem file watcher).
export async function reconcileIndexed(app, p) {
  const ad = app.vault.adapter;
  if (typeof ad.reconcileFile !== 'function') return false;
  try {
    const parts = p.split('/');
    parts.pop();
    let dir = '';
    for (const seg of parts) {
      dir = dir ? dir + '/' + seg : seg;
      if (!app.vault.getAbstractFileByPath(dir) && typeof ad.reconcileFolderCreation === 'function') {
        try { await ad.reconcileFolderCreation(dir, dir); } catch (e) { /* tenta mesmo assim */ }
      }
    }
    await ad.reconcileFile(p, p);
    return true;
  } catch (e) { return false; }
}

// Camada de arquivos do sync. Fora de configDir/.trash/*.sync-tmp usa a API de Vault (indexa na hora);
// dentro de configDir usa o adaptador direto. hooks.restartHint() é chamado quando não há como indexar.
export function buildSyncFs(app, hooks) {
  const vault = app.vault;
  const ad = vault.adapter;
  const cfg = vault.configDir;
  const viaVault = (p) => !(p === cfg || p.startsWith(cfg + '/')) && !p.startsWith('.trash/') && !p.endsWith('.sync-tmp');
  const parent = (p) => { const i = p.lastIndexOf('/'); return i > 0 ? p.slice(0, i) : ''; };
  const isFile = (f) => !!f && typeof f.extension === 'string';
  const mk = async (dir) => {
    if (!dir || await ad.exists(dir)) return;
    const i = dir.lastIndexOf('/');
    if (i > 0) await mk(dir.slice(0, i));
    try { await ad.mkdir(dir); } catch (e) { if (!(await ad.exists(dir))) throw e; }
  };
  const mkVault = async (dir) => {
    if (!dir || vault.getAbstractFileByPath(dir)) return;
    const i = dir.lastIndexOf('/');
    if (i > 0) await mkVault(dir.slice(0, i));
    try { await vault.createFolder(dir); } catch (e) { if (!(await ad.exists(dir))) throw e; }
  };
  const hint = async (p) => { if (!(await reconcileIndexed(app, p)) && hooks && hooks.restartHint) hooks.restartHint(); };
  const fs = {
    list: async (dir) => { const r = await ad.list(dir); return { files: r.files || [], folders: r.folders || [] }; },
    stat: async (p) => { const x = await ad.stat(p); return x && x.type === 'file' ? { size: x.size, mtime: x.mtime } : null; },
    readBinary: (p) => ad.readBinary(p),
    exists: (p) => ad.exists(p),
    write: async (p, buf, mtime) => {
      const o = mtime ? { mtime } : undefined;
      if (!viaVault(p)) {
        // .sync-tmp de um destino na vault: cria as pastas pela API de Vault para que fiquem indexadas
        if (p.endsWith('.sync-tmp') && viaVault(p.slice(0, -'.sync-tmp'.length))) await mkVault(parent(p)); else await mk(parent(p));
        await ad.writeBinary(p, buf, o);
        return;
      }
      const f = vault.getAbstractFileByPath(p);
      if (isFile(f)) { await vault.modifyBinary(f, buf, o); return; }
      if (await ad.exists(p)) { await ad.writeBinary(p, buf, o); await hint(p); return; } // índice desatualizado
      await mkVault(parent(p));
      await vault.createBinary(p, buf, o);
    },
    remove: async (p) => {
      if (viaVault(p)) {
        const f = vault.getAbstractFileByPath(p);
        if (isFile(f)) { await vault.delete(f); return; }
      }
      await ad.remove(p);
    },
    rename: async (a, b) => {
      if (a.endsWith('.sync-tmp') && viaVault(b)) {
        const st = await ad.stat(a);
        const buf = await ad.readBinary(a);
        await fs.write(b, buf, st && st.mtime);
        await ad.remove(a);
        return;
      }
      await ad.rename(a, b);
    },
  };
  return fs;
}
