import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(s, c, n) { return s === 'obsidian' ? { url: 'data:text/javascript,export class Modal {}; export class Notice {}', shortCircuit: true } : n(s, c); }
`));
const { isAgendaTaskStatus } = await import('../src/domain/tasks.js');

test('agenda mostra Pendente e Em andamento', () => {
  for (const s of ['Pendente', 'Em andamento', '', undefined]) assert.equal(isAgendaTaskStatus(s), true, String(s));
});

test('agenda esconde Concluída e Impedimento', () => {
  for (const s of ['Concluída', 'concluido', 'done', 'Impedimento', 'impedida']) assert.equal(isAgendaTaskStatus(s), false, s);
});
