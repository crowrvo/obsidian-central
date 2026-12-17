import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(s, c, n) { return s === 'obsidian' ? { url: 'data:text/javascript,export class Modal {}; export class Notice {}', shortCircuit: true } : n(s, c); }
`));
const { hasInvalidPorts, parsePorts, formatPorts, rangesOverlap, conflictsFor, findFreeRange, groupByServer, serviceFromFile } = await import('../src/domain/services.js');

const svc = (name, servidor, portas) => ({ file: { path: name + '.md', basename: name }, name, servidor, ports: parsePorts(portas), tags: [] });

test('parsePorts aceita número, intervalo e lista', () => {
  assert.deepEqual(parsePorts(8080), [{ from: 8080, to: 8080 }]);
  assert.deepEqual(parsePorts('40000-40100'), [{ from: 40000, to: 40100 }]);
  assert.deepEqual(parsePorts('443, 80'), [{ from: 80, to: 80 }, { from: 443, to: 443 }]);
  assert.deepEqual(parsePorts('100-90'), [{ from: 90, to: 100 }]);
  assert.deepEqual(parsePorts(['80', 81]), [{ from: 80, to: 80 }, { from: 81, to: 81 }]);
  assert.deepEqual(parsePorts('abc, 0, 70000, 5-'), []);
  assert.deepEqual(parsePorts(null), []);
  assert.deepEqual(parsePorts('80 - 90, 443'), [{ from: 80, to: 90 }, { from: 443, to: 443 }]);
  assert.equal(hasInvalidPorts('80, abc'), true);
  assert.equal(hasInvalidPorts('70000'), true);
  assert.equal(hasInvalidPorts('80 - 90, 443'), false);
  assert.equal(formatPorts(parsePorts('443,80,40000-40100')), '80, 443, 40000-40100');
});

test('rangesOverlap', () => {
  assert.equal(rangesOverlap(parsePorts('40000-40100'), parsePorts(40050)), true);
  assert.equal(rangesOverlap(parsePorts('40000-40100'), parsePorts(40100)), true);
  assert.equal(rangesOverlap(parsePorts('40000-40100'), parsePorts(40101)), false);
  assert.equal(rangesOverlap(parsePorts('80,443'), parsePorts('443')), true);
  assert.equal(rangesOverlap([], parsePorts(80)), false);
});

test('conflictsFor: mesmo servidor (sem caixa) e sobreposição', () => {
  const a = svc('totem', 'SRV1', '40000-40100');
  const b = svc('api', 'srv1 ', 40010);
  const c = svc('outro', 'SRV2', 40010);
  const all = [a, b, c];
  assert.deepEqual(conflictsFor(b, all).map((s) => s.name), ['totem']);
  assert.deepEqual(conflictsFor(c, all), []);
  assert.deepEqual(conflictsFor(svc('x', '', 80), all), []);
});

test('findFreeRange e groupByServer', () => {
  const all = [svc('a', 'S', '1024-1030'), svc('b', 'S', 1032), svc('c', 'T', 1024)];
  assert.deepEqual(findFreeRange(all, 'S', 1, 1024), { from: 1031, to: 1031 });
  assert.deepEqual(findFreeRange(all, 'S', 2, 1024), { from: 1033, to: 1034 });
  assert.deepEqual(findFreeRange(all, 's', 5, 2000), { from: 2000, to: 2004 });
  assert.equal(findFreeRange(all, 'S', 10, 65530), null);
  const g = groupByServer(all);
  assert.deepEqual(g.map((x) => x.servidor), ['S', 'T']);
  assert.deepEqual(g[0].items.map((i) => i.svc.name), ['a', 'b']);
});

test('serviceFromFile lê frontmatter', () => {
  const app = { metadataCache: { getFirstLinkpathDest: (l) => ({ path: l + '.md', basename: 'X' }) } };
  const s = serviceFromFile(app, { path: 'Servicos/api.md', basename: 'api' }, { project: '[[Projetos/X|X]]', servidor: 'S1', pasta: 'C:\\a', porta: 8080, portas: '9000-9001', tags: ['concessao/g/c'] });
  assert.equal(s.projectName, 'X');
  assert.equal(s.portsText, '8080, 9000-9001');
  assert.deepEqual(s.tags, ['concessao/g/c']);
});
