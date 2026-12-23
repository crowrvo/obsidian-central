import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayOffName, easter, folgaDays, holidayName, isDiaUtil, migrateWorkHours, proximoDiaUtil } from '../src/domain/calendar.js';

test('Páscoa em vários anos', () => {
  for (const d of ['2000-04-23', '2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2028-04-16', '2038-04-25']) {
    assert.equal(easter(Number(d.slice(0, 4))), d);
  }
});

test('feriados nacionais, sem pontos facultativos', () => {
  for (const d of ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25']) assert.ok(holidayName('2031-' + d), d);
  assert.equal(holidayName('2026-04-03'), 'Sexta-feira Santa');
  assert.equal(holidayName('2027-03-26'), 'Sexta-feira Santa');
  // Carnaval e Corpus Christi de 2026
  for (const d of ['2026-02-17', '2026-06-04', '2026-12-24']) assert.equal(holidayName(d), '', d);
});

test('folga de um ou vários dias', () => {
  const f = folgaDays([{ date: '2026-12-24', name: 'Recesso' }, { date: '2026-12-30', endDate: '2027-01-02' }]);
  assert.equal(dayOffName('2026-12-24', f), 'Recesso');
  assert.equal(dayOffName('2027-01-02', f), 'Folga');
  assert.equal(dayOffName('2026-12-25', f), 'Natal');
  assert.equal(dayOffName('2026-12-23', f), '');
});

test('dia útil e próximo dia útil', () => {
  const f = folgaDays([{ date: '2026-12-24', name: 'Recesso' }]);
  assert.equal(isDiaUtil('2026-12-23', f), true);
  assert.equal(isDiaUtil('2026-12-24', f), false);
  assert.equal(isDiaUtil('2026-12-24'), true);
  assert.equal(isDiaUtil('2026-12-26'), false);
  assert.equal(isDiaUtil('2026-12-27'), false);
  assert.equal(proximoDiaUtil('2026-12-23', f), '2026-12-28');
  assert.equal(proximoDiaUtil('2026-12-31'), '2027-01-04');
});

test('migração do expediente acontece uma vez', () => {
  const old = { workStart: 7, workEnd: 22 };
  assert.equal(migrateWorkHours(old), true);
  assert.deepEqual([old.workStart, old.workEnd], [10, 19]);
  old.workStart = 7;
  old.workEnd = 22;
  assert.equal(migrateWorkHours(old), false);
  assert.deepEqual([old.workStart, old.workEnd], [7, 22]);
  const custom = { workStart: 8, workEnd: 22 };
  migrateWorkHours(custom);
  assert.deepEqual([custom.workStart, custom.workEnd], [8, 22]);
});
