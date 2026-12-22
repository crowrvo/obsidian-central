import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(s, c, n) { return s === 'obsidian' ? { url: 'data:text/javascript,export class Modal {}; export class Notice {}', shortCircuit: true } : n(s, c); }
`));
const { setTaskStatus, buildTaskContent, impedLabel } = await import('../src/domain/tasks.js');

test('entrar e sair de Impedimento registra o período', () => {
  const f = { status: 'Pendente', due: '2026-01-01', today: '2026-01-10' };
  setTaskStatus(f, 'Impedimento', '2026-01-10');
  assert.deepEqual(f, { status: 'Impedimento', due: null, today: false, impedimento_desde: '2026-01-10' });
  setTaskStatus(f, 'Impedimento', '2026-01-12');
  assert.equal(f.impedimento_desde, '2026-01-10');
  setTaskStatus(f, 'Concluída', '2026-01-15');
  assert.equal(f.impedimento_desde, '2026-01-10');
  assert.equal(f.impedimento_ate, '2026-01-15');
});

test('reentrada preserva o período anterior', () => {
  const f = { status: 'Pendente', impedimento_desde: '2026-01-10', impedimento_ate: '2026-01-15' };
  setTaskStatus(f, 'Impedimento', '2026-02-01');
  assert.deepEqual(f.impedimento_historico, ['2026-01-10 a 2026-01-15']);
  assert.equal(f.impedimento_desde, '2026-02-01');
  assert.equal('impedimento_ate' in f, false);
});

test('sair sem data de início não inventa período', () => {
  const f = { status: 'Impedimento' };
  setTaskStatus(f, 'Pendente', '2026-01-15');
  assert.equal('impedimento_desde' in f || 'impedimento_ate' in f, false);
});

test('criação já impedida e texto da pill', () => {
  const c = buildTaskContent({ status: 'Impedimento', due: '2026-01-20', created: '2026-01-10', name: 'x' });
  assert.match(c, /\ndue: \n/);
  assert.match(c, /\nimpedimento_desde: 2026-01-10\n/);
  const fm = { impedimento_desde: '2026-01-10' };
  assert.equal(impedLabel(fm, '2026-01-10'), 'Impedimento · hoje');
  assert.equal(impedLabel(fm, '2026-01-11'), 'Impedimento · 1 dia');
  assert.equal(impedLabel(fm, '2026-01-13'), 'Impedimento · 3 dias');
});
