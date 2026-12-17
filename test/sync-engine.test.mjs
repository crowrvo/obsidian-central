import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// "obsidian" só tem tipos; stub para o import transitivo de obsidian-kit.
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(s, c, n) { return s === 'obsidian' ? { url: 'data:text/javascript,export class Modal {}; export class Notice {}', shortCircuit: true } : n(s, c); }
`));
const { decide, isSyncExcluded } = await import('../src/sync/engine.js');

const f = (hash, version) => ({ hash, size: 1, version });

test('conflito: local e remoto mudaram', () => {
  assert.equal(decide(f('L'), f('R', 3), f('B', 2)).action, 'conflict');
  assert.equal(decide(f('L'), f('R', 1), null).action, 'conflict');
});

test('sem base + tombstone remoto + local existe => conflict', () => {
  assert.equal(decide(f('L'), { hash: '', version: 4, deleted: true }, null).action, 'conflict');
});

test('sem base e sem remoto => push', () => {
  assert.deepEqual(decide(f('L'), null, null), { action: 'push', baseVersion: 0 });
});

test('local apagado, remoto inalterado => delete-remote', () => {
  assert.deepEqual(decide(null, f('B', 2), f('B', 2)), { action: 'delete-remote', baseVersion: 2 });
});

test('isSyncExcluded ignora ~novel-tmp-', () => {
  assert.equal(isSyncExcluded('Novels/x/~novel-tmp-abc.md', []), true);
  assert.equal(isSyncExcluded('~novel-tmp-1', []), true);
  assert.equal(isSyncExcluded('Novels/x/cap.md', []), false);
});
