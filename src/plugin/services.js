import * as obsidian from 'obsidian';
import { sanitizeName, vaultNotes } from 'obsidian-kit';
import { SERVICES_DIR } from '../constants.js';
import { buildServiceContent, serviceFromFile } from '../domain/services.js';
import { normServers } from '../domain/concessao.js';

export class ServiceMethods {
  // todos os serviços (notas type: servico em Servicos/)
  getServices() {
    const out = [];
    for (const f of vaultNotes(this.app)) {
      if (!f.path.startsWith(SERVICES_DIR)) continue;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (!fm || String(fm.type == null ? '' : fm.type).trim().toLowerCase() !== 'servico') continue;
      out.push(serviceFromFile(this.app, f, fm));
    }
    return out;
  }

  // nomes de servidor conhecidos: os das concessões + os já usados em serviços
  knownServers() {
    const set = new Map();
    const add = (n) => { const k = String(n || '').trim(); if (k && !set.has(k.toLowerCase())) set.set(k.toLowerCase(), k); };
    for (const f of vaultNotes(this.app)) {
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (fm && fm.type === 'concessao') normServers(fm.servidores).forEach((s) => add(s.nome));
    }
    this.getServices().forEach((s) => add(s.servidor));
    return Array.from(set.values()).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }

  async createServiceNote(d) {
    const name = sanitizeName(d.name || '').slice(0, 120).trim();
    if (!name) return null;
    const vault = this.app.vault;
    try {
      const dir = SERVICES_DIR.slice(0, -1);
      if (!vault.getAbstractFileByPath(dir)) await vault.createFolder(dir);
      let path = SERVICES_DIR + name + '.md';
      let n = 2;
      while (vault.getAbstractFileByPath(path)) path = SERVICES_DIR + name + ' ' + n++ + '.md';
      const f = await vault.create(path, buildServiceContent(d));
      new obsidian.Notice('Serviço criado: ' + name);
      return f;
    } catch (e) {
      new obsidian.Notice('Erro ao criar serviço: ' + (e && e.message ? e.message : e));
      return null;
    }
  }
}
