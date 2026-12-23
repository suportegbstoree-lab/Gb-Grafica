import test from 'node:test';
import assert from 'node:assert/strict';
import { deadlineCalendarDays, deadlinePresetRange, deadlineRange, matchesDeadlineRange, shiftDeadlineMonth } from './manualDeadlineRange';
import { productionDay } from './workshopProduction';

test('atalhos usam o dia civil de São Paulo e intervalos inclusivos, inclusive na virada do ano', () => {
  const today = productionDay(Date.parse('2027-01-01T02:59:59Z'));
  assert.equal(today, '2026-12-31');
  assert.deepEqual(deadlinePresetRange('yesterday', today), { start: '2026-12-30', end: '2026-12-30' });
  assert.deepEqual(deadlinePresetRange('today', today), { start: today, end: today });
  assert.deepEqual(deadlinePresetRange('tomorrow', today), { start: '2027-01-01', end: '2027-01-01' });
  assert.deepEqual(deadlinePresetRange('next7', today), { start: '2027-01-01', end: '2027-01-07' });
  assert.deepEqual(deadlinePresetRange('last7', today), { start: '2026-12-25', end: today });
  assert.deepEqual(deadlinePresetRange('last30', today), { start: '2026-12-02', end: today });
  assert.deepEqual(deadlinePresetRange('month', '2028-02-07'), { start: '2028-02-01', end: '2028-02-29' });
});
test('intervalo inclusivo normaliza seleção reversa e nunca contém prazo desconhecido', () => {
  const range = deadlineRange('2027-01-02', '2026-12-31');
  assert.deepEqual(range, { start: '2026-12-31', end: '2027-01-02' });
  for (const day of ['2026-12-31', '2027-01-01', '2027-01-02']) assert.equal(matchesDeadlineRange(day, range), true);
  for (const day of [null, undefined, '2026-12-30', '2027-01-03', '2026-12-32']) assert.equal(matchesDeadlineRange(day, range), false);
  assert.equal(matchesDeadlineRange(null, null), true);
  assert.equal(deadlineRange('2027-02-29', '2027-03-01'), null);
});
test('calendário começa na segunda, respeita fevereiro bissexto e atravessa anos', () => {
  assert.equal(shiftDeadlineMonth('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDeadlineMonth('2027-01-01', -1), '2026-12-01');
  const calendar = deadlineCalendarDays('2028-02-01');
  assert.equal(calendar[0], null); assert.equal(calendar[1], '2028-02-01');
  assert.equal(calendar.filter(Boolean).length, 29);
  assert.equal(calendar.filter(Boolean).at(-1), '2028-02-29');
});
