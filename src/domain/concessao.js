import { tagIsUnder } from 'obsidian-kit';
import { tagLabel } from './tasks.js';

// 'concessao/grupo/rodovia-x' -> ['grupo', 'rodovia-x']; fora de concessao -> [].
export function concessaoParts(tag) {
  const p = String(tag == null ? '' : tag).replace(/^#/, '').split('/').filter(Boolean);
  return p[0] === 'concessao' ? p.slice(1) : [];
}

// Nome da página, grupo e se é página de grupo, inferidos só da tag.
export function concessaoInfer(tag) {
  const parts = concessaoParts(tag);
  if (!parts.length) return null;
  return {
    name: tagLabel('concessao/' + parts[parts.length - 1]),
    isGroup: parts.length === 1,
    groupTag: parts.length > 1 ? 'concessao/' + parts[0] : '',
    grupo: parts.length > 1 ? tagLabel('concessao/' + parts[0]) : '',
  };
}

export function taskMatchesTag(t, tag) { return (t.tags || []).some((x) => tagIsUnder(x, tag)); }
export function sameServer(a, b) { return String(a == null ? '' : a).trim().toLowerCase() === String(b == null ? '' : b).trim().toLowerCase(); }

// frontmatter -> [{nome, ip, usuario, senha}] (strings simples; aceita string solta como nome; a senha não é aparada)
export function normServers(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v) {
    let nome = '';
    let ip = '';
    let usuario = '';
    let senha = '';
    if (x && typeof x === 'object') {
      nome = String(x.nome == null ? '' : x.nome).trim();
      ip = String(x.ip == null ? '' : x.ip).trim();
      usuario = String(x.usuario == null ? '' : x.usuario).trim();
      senha = String(x.senha == null ? '' : x.senha);
    } else if (x != null) nome = String(x).trim();
    if (nome || ip || usuario || senha) out.push({ nome, ip, usuario, senha });
  }
  return out;
}

// frontmatter -> [{chave, valor}] (mantém linhas vazias: são linhas em edição)
export function normDetalhes(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v) {
    if (x && typeof x === 'object') out.push({ chave: String(x.chave == null ? '' : x.chave).trim(), valor: String(x.valor == null ? '' : x.valor).trim() });
  }
  return out;
}

export function setListItem(list, i, item) {
  const out = list.slice();
  if (i >= 0 && i < out.length) out[i] = item; else out.push(item);
  return out;
}

export function removeListItem(list, i) { return list.filter((_, k) => k !== i); }

// Impedimentos abertos de um servidor: tarefa com `servidor` igual e tag dentro da concessão.
export function serverImpediments(tasks, tag, nome) {
  return tasks.filter((t) => !t.done && t.imped && t.servidor && sameServer(t.servidor, nome) && taskMatchesTag(t, tag));
}

export function concessaoCounts(tasks, tag) {
  const m = tasks.filter((t) => taskMatchesTag(t, tag));
  return { open: m.filter((t) => !t.done).length, imped: m.filter((t) => !t.done && t.imped).length, total: m.length };
}

// Árvore grupo -> concessões a partir das tarefas (cada tarefa conta uma vez por nó).
export function buildConcessaoTree(tasks, extraTags) {
  const groups = new Map();
  const count = (set) => {
    let open = 0;
    let imped = 0;
    for (const t of set) if (!t.done) { open++; if (t.imped) imped++; }
    return { open, imped };
  };
  for (const t of tasks) {
    for (const tag of t.tags || []) {
      const parts = concessaoParts(tag);
      if (!parts.length) continue;
      const gtag = 'concessao/' + parts[0];
      let g = groups.get(gtag);
      if (!g) { g = { tag: gtag, name: tagLabel(gtag), all: new Set(), own: new Set(), kids: new Map() }; groups.set(gtag, g); }
      g.all.add(t);
      if (parts.length === 1) { g.own.add(t); continue; }
      const ctag = 'concessao/' + parts[0] + '/' + parts[1];
      let c = g.kids.get(ctag);
      if (!c) { c = { tag: ctag, name: tagLabel(ctag).split(' · ').pop(), set: new Set() }; g.kids.set(ctag, c); }
      c.set.add(t);
    }
  }
  // clientes vinculados à mão no projeto (frontmatter `clientes`), mesmo sem tarefas
  const manual = new Set();
  for (const raw of extraTags || []) {
    const tag = String(raw == null ? '' : raw).trim().replace(/^#/, '');
    const parts = concessaoParts(tag);
    if (!parts.length) continue;
    const gtag = 'concessao/' + parts[0];
    let g = groups.get(gtag);
    if (!g) { g = { tag: gtag, name: tagLabel(gtag), all: new Set(), own: new Set(), kids: new Map() }; groups.set(gtag, g); }
    if (parts.length === 1) { manual.add(gtag); continue; }
    const ctag = gtag + '/' + parts[1];
    if (!g.kids.has(ctag)) g.kids.set(ctag, { tag: ctag, name: tagLabel(ctag).split(' · ').pop(), set: new Set() });
    manual.add(ctag);
  }
  const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR');
  return Array.from(groups.values()).map((g) => Object.assign({ tag: g.tag, name: g.name, ownCount: g.own.size, manual: manual.has(g.tag) }, count(g.all), {
    children: Array.from(g.kids.values()).map((c) => Object.assign({ tag: c.tag, name: c.name, manual: manual.has(c.tag) }, count(c.set))).sort(byName),
  })).sort(byName);
}

export function buildConcessaoContent(o) {
  const q = (s) => JSON.stringify(String(s == null ? '' : s));
  const lines = ['---', 'type: concessao', 'tag: ' + o.tag];
  if (o.grupo) lines.push('grupo: ' + q(o.grupo));
  lines.push('cssclasses: [central-concessao]');
  const sv = normServers(o.servidores);
  if (sv.length) { lines.push('servidores:'); for (const s of sv) { lines.push('  - nome: ' + q(s.nome), '    ip: ' + q(s.ip)); if (s.usuario) lines.push('    usuario: ' + q(s.usuario)); if (s.senha) lines.push('    senha: ' + q(s.senha)); } } else lines.push('servidores: []');
  const dt = normDetalhes(o.detalhes);
  if (dt.length) { lines.push('detalhes:'); for (const d of dt) lines.push('  - chave: ' + q(d.chave), '    valor: ' + q(d.valor)); } else lines.push('detalhes: []');
  lines.push('---', '', '```central-concessao', '```', '', '## Notas', '');
  return lines.join('\n');
}
