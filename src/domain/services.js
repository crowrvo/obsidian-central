import { linkTarget, tagIsUnder } from 'obsidian-kit';

const MAX_PORT = 65535;

const cmpRange = (a, b) => a.from - b.from || a.to - b.to;
const normServer = (s) => String(s == null ? '' : s).trim().toLowerCase();

// 80 | "80" | "40000-40100" | "80, 443" | [..] -> [{from, to}] (ordenado; itens inválidos são ignorados)
export function parsePorts(v) {
  const out = [];
  const add = (x) => {
    if (x == null) return;
    if (Array.isArray(x)) { x.forEach(add); return; }
    if (typeof x === 'number') {
      if (Number.isInteger(x) && x >= 1 && x <= MAX_PORT) out.push({ from: x, to: x });
      return;
    }
    for (const part of String(x).replace(/\s*[-–]\s*/g, '-').split(/[\s,;]+/).filter(Boolean)) {
      const m = part.match(/^(\d{1,5})(?:\s*[-–]\s*(\d{1,5}))?$/);
      if (!m) continue;
      let a = parseInt(m[1], 10);
      let b = m[2] == null ? a : parseInt(m[2], 10);
      if (a > b) [a, b] = [b, a];
      if (a >= 1 && b <= MAX_PORT) out.push({ from: a, to: b });
    }
  };
  add(v);
  return out.sort(cmpRange);
}

// true se algum token informado não é porta/intervalo válido.
export function hasInvalidPorts(v) {
  const toks = String(v == null ? '' : v).replace(/\s*[-–]\s*/g, '-').split(/[\s,;]+/).filter(Boolean);
  return toks.length !== parsePorts(toks).length;
}

export function formatPorts(ranges) {
  return (ranges || []).map((r) => (r.from === r.to ? String(r.from) : r.from + '-' + r.to)).join(', ');
}

export function rangesOverlap(a, b) {
  for (const x of a) for (const y of b) if (x.from <= y.to && y.from <= x.to) return true;
  return false;
}

export function sameServerName(a, b) { return normServer(a) === normServer(b); }

// frontmatter -> serviço (porta: número ou texto; portas: texto "a-b"/lista)
export function serviceFromFile(app, f, fm) {
  const link = linkTarget(fm.project);
  const pf = link ? app.metadataCache.getFirstLinkpathDest(link, f.path) : null;
  let tags = fm.tags;
  if (tags == null) tags = [];
  if (!Array.isArray(tags)) tags = String(tags).split(/[,\s]+/);
  tags = tags.map((x) => String(x == null ? '' : x).trim().replace(/^#/, '')).filter(Boolean);
  const ports = parsePorts([fm.porta, fm.portas]);
  const str = (x) => (x == null ? '' : String(x).trim());
  return {
    file: f,
    name: f.basename,
    projectFile: pf,
    projectName: pf ? pf.basename : link,
    servidor: str(fm.servidor),
    pasta: str(fm.pasta),
    url: str(fm.url),
    tags,
    ports,
    portsText: formatPorts(ports),
  };
}

// Serviços que ocupam a mesma porta no mesmo servidor (exclui o próprio, por caminho).
export function conflictsFor(svc, all) {
  if (!svc.servidor || !svc.ports.length) return [];
  return all.filter((o) => o.file.path !== svc.file.path && sameServerName(o.servidor, svc.servidor) && rangesOverlap(svc.ports, o.ports));
}

// Set de caminhos de serviços que conflitam com algum outro.
export function conflictPaths(all) {
  const set = new Set();
  for (const s of all) if (conflictsFor(s, all).length) set.add(s.file.path);
  return set;
}

// Candidato ainda não salvo: { servidor, ports, path? } contra os existentes.
export function conflictsForPorts(servidor, ports, all, selfPath) {
  return conflictsFor({ file: { path: selfPath || '' }, servidor, ports }, all);
}

// [{servidor, items:[{from,to,svc}]}] ordenado por servidor e porta; serviços sem servidor ficam em '(sem servidor)'.
export function groupByServer(all) {
  const map = new Map();
  for (const s of all) {
    const key = s.servidor || '';
    const k = normServer(key);
    let g = map.get(k);
    if (!g) { g = { servidor: key, items: [] }; map.set(k, g); }
    for (const r of s.ports) g.items.push({ from: r.from, to: r.to, svc: s });
  }
  const groups = Array.from(map.values());
  for (const g of groups) g.items.sort((a, b) => cmpRange(a, b) || a.svc.name.localeCompare(b.svc.name, 'pt-BR'));
  return groups.sort((a, b) => (a.servidor ? 0 : 1) - (b.servidor ? 0 : 1) || a.servidor.localeCompare(b.servidor, 'pt-BR'));
}

// Próxima porta/intervalo livre no servidor: `count` portas seguidas a partir de `start`.
export function findFreeRange(all, servidor, count, start) {
  const n = Math.max(1, Math.floor(Number(count)) || 1);
  let from = Math.max(1, Math.floor(Number(start)) || 1024);
  const busy = [];
  for (const s of all) if (sameServerName(s.servidor, servidor)) busy.push(...s.ports);
  busy.sort(cmpRange);
  for (const r of busy) {
    if (r.to < from) continue;
    if (r.from >= from + n) break;
    from = r.to + 1;
  }
  return from + n - 1 <= MAX_PORT ? { from, to: from + n - 1 } : null;
}

// Filtro por projeto (caminho) e/ou cliente (tag; inclui filhas).
export function filterServices(all, { project, tag } = {}) {
  return all.filter((s) => (!project || (s.projectFile && s.projectFile.path === project)) && (!tag || s.tags.some((t) => tagIsUnder(t, tag))));
}

export function buildServiceContent(o) {
  const q = (s) => JSON.stringify(String(s == null ? '' : s));
  const lines = ['---', 'type: servico', 'project: ' + q(o.project), 'servidor: ' + q(o.servidor), 'pasta: ' + q(o.pasta)];
  const ranges = parsePorts(o.portas);
  if (ranges.length === 1 && ranges[0].from === ranges[0].to) lines.push('porta: ' + ranges[0].from);
  else lines.push('portas: ' + q(formatPorts(ranges)));
  if (o.url) lines.push('url: ' + q(o.url));
  const tgs = (o.tags || []).map((x) => String(x).trim().replace(/^#/, '')).filter(Boolean);
  if (tgs.length) lines.push('tags:', ...tgs.map((x) => '  - ' + (/^[\w/-]+$/.test(x) ? x : JSON.stringify(x))));
  lines.push('cssclasses: [central-servico]', '---', '', '```central-servico', '```', '', '## Notas', '');
  return lines.join('\n');
}
