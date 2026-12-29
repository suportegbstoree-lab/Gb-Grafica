import test from 'node:test';
import assert from 'node:assert/strict';
import { assertManualMinimumPages, manualLabelUnitCount, manualMinimumPages, manualOrderStage, manualLabelEntries, manualCategories, filteredManualCategories, filterManualLabels, type ManualCategorySort, type ManualOrderStatus } from './workshopManualOrders';

test('categorias contam etiquetas uma vez por categoria, omitem excluídas e mantêm ordem numérica e alfabética', () => {
  const header = { id: 'a'.repeat(64), revision: 'b'.repeat(32), state: 'ready', importedAt: 1 } as any;
  const directory = { categories: [{ id: 'one', name: '10 Adesivos' }, { id: 'two', name: '2 Cadernos' }, { id: 'three', name: 'Álbuns' }], assignments: { p: 'two', q: 'two', r: 'one' } };
  const product = (key: string, description: string) => ({ key, description, sku: key, variation: '' });
  const entries = manualLabelEntries([{ header, pages: [
    { number: 1, products: [product('p', 'Caderno 10'), product('q', 'Foto')] },
    { number: 2, products: [product('p', 'Caderno 2')] },
    { number: 3, products: [product('r', 'Adesivo')] },
    { number: 4, products: [product('p', 'Não contar')], excluded: true },
  ] }]);
  assert.deepEqual(entries.map(entry => entry.label.number), [3, 2, 1]);
  const expected: Record<ManualCategorySort, string[]> = { 'name-asc': ['two', 'one', 'three'], 'name-desc': ['three', 'one', 'two'], 'count-asc': ['three', 'one', 'two'], 'count-desc': ['two', 'one', 'three'] };
  for (const [sort, ids] of Object.entries(expected)) assert.deepEqual(manualCategories(directory, entries, sort as ManualCategorySort).map(group => group.id), ids);
  assert.equal(manualCategories(directory, entries, 'name-asc')[0].entries.length, 2);
  assert.equal(manualLabelEntries([{ header: { ...header, state: 'deleting' }, pages: [{ number: 1, products: [] }] }]).length, 0);
});


test('busca por prazo usa datas reais, desconhecidos ficam no fim em ambos sentidos e empates seguem 0-9A-Z', () => {
  const header = { id: 'a'.repeat(64), revision: 'b'.repeat(32), state: 'ready', importedAt: 999999 } as any;
  const entries = manualLabelEntries([{ header, pages: ['Caderno 2', 'Caderno 10', 'Álbum', 'Sem planilha'].map((description, index) => ({ number: index + 1, tracking: { version: 1, barcode: '0000' + index }, products: [{ key: 'p', sku: 'SKU' + index, description, variation: '' }] })) }]);
  const days = { '00000': '2027-01-02', '00001': '2026-12-31', '00002': '2026-12-31', '00003': null };
  const ids = (sort: 'deadline-asc' | 'deadline-desc') => filterManualLabels(entries, days, '', '', sort).map(entry => entry.label.number);
  assert.deepEqual(ids('deadline-asc'), [3, 2, 1, 4]); assert.deepEqual(ids('deadline-desc'), [1, 3, 2, 4]);
  assert.deepEqual(filterManualLabels(entries, days, '', '2026-12-31', 'deadline-asc').map(entry => entry.label.number), [3, 2]);
  assert.deepEqual(filterManualLabels(entries, days, 'SKU1', '2026-12-31', 'name-asc').map(entry => entry.label.number), [2]);
  assert.equal(filterManualLabels(entries, days, '', '2026-12-30', 'name-asc').length, 0);
  assert.equal(entries[0].title, 'Álbum', 'Ordenar não altera a lista original');
});

test('categorias mostram só manuais pendentes por padrão; feitos incluem todas as origens e respeitam prazos', () => {
  const header = { id: 'a'.repeat(64), revision: 'b'.repeat(32), state: 'ready', importedAt: 1 } as any;
  const directory = { categories: [{ id: 'one', name: 'Agendas' }, { id: 'two', name: 'Cadernos' }], assignments: { p: 'one', q: 'two' } };
  const entries = manualLabelEntries([{ header, pages: ['p', 'p', 'q', 'q', 'unknown', 'unknown', 'q', 'p', 'q', 'q', 'q', 'q'].map((key, index) => ({
    number: index + 1, tracking: { version: 1, barcode: '0000' + index }, products: [{ key, description: 'Pedido ' + index, sku: key, variation: '' }],
  })) }]);
  const statuses: Record<string, ManualOrderStatus> = {
    '00000': { inWorksheet: false, done: false, dueDay: '2026-12-23' },
    '00001': { inWorksheet: true, route: 'finished', done: true, manualPending: false, dueDay: '2026-12-24' },
    '00002': { inWorksheet: false, done: false, dueDay: null },
    '00003': { inWorksheet: true, route: 'review', inBatch: true, done: false, manualPending: true, dueDay: '2026-12-23' }, // lote manual aberto
    '00004': { inWorksheet: false, done: false, dueDay: '2026-12-24' },
    // 00005 still awaiting classification; not visible
    '00006': { inWorksheet: true, route: 'automatic', done: false, manualPending: false, review: true, dueDay: '2026-12-23' },
    '00007': { inWorksheet: false, done: true, manualPending: false, dueDay: '2026-12-24' }, // manual concluído
    '00008': { inWorksheet: true, route: 'review', inBatch: true, done: false, manualPending: false, dueDay: '2026-12-23' },
    '00009': { inWorksheet: true, done: false, dueDay: '2026-12-23' }, // importação antiga (CSV)
    '000010': { inWorksheet: true, route: 'manual', done: false, manualPending: true, dueDay: '2026-12-23' },
    '000011': { inWorksheet: true, route: 'finished', done: false, manualPending: false, dueDay: '2026-12-23' },
  };
  const groups = (filter: Parameters<typeof filteredManualCategories>[3], range: Parameters<typeof filteredManualCategories>[4] = null) =>
    Object.fromEntries(filteredManualCategories(directory, entries, statuses, filter, range).map(group => [group.name, group.entries.map(entry => entry.label.number)]));
  for (const filter of ['name-asc', 'name-desc', 'count-asc', 'count-desc', 'todo'] as const)
    assert.deepEqual(groups(filter), { Agendas: [1], Cadernos: [3, 4, 11], 'Sem categoria': [5] });
  assert.equal(manualOrderStage(entries.find(entry => entry.label.number === 4)!, statuses), 'review');
  assert.equal(manualOrderStage(entries.find(entry => entry.label.number === 1)!, statuses, new Set(['00000'])), 'review');
  for (const number of [7, 9, 10, 12])
    assert.equal(manualOrderStage(entries.find(entry => entry.label.number === number)!, statuses, new Set(['00006'])), 'excluded');
  assert.deepEqual(groups('done'), { Agendas: [2, 8], Cadernos: [] });
  const range = { start: '2026-12-24', end: '2026-12-24' };
  assert.deepEqual(groups('todo', range), { Agendas: [], Cadernos: [], 'Sem categoria': [5] });
  assert.deepEqual(groups('done', range), { Agendas: [2, 8], Cadernos: [] });
  statuses['00000'].done = true;
  assert.deepEqual(groups('name-asc'), { Agendas: [], Cadernos: [3, 4, 11], 'Sem categoria': [5] });
});

test('pedido composto soma unidades de todas as linhas, sem assumir quantidade desconhecida', () => {
  const product = { key: 'x', sku: 'SKU', description: 'Agenda', variation: 'Azul', quantity: 1 };
  assert.equal(manualLabelUnitCount({ products: [product] }), 1);
  assert.equal(manualLabelUnitCount({ products: [product, { ...product, variation: 'Verde' }] }), 2);
  assert.equal(manualLabelUnitCount({ products: [{ ...product, quantity: 3 }, { ...product, quantity: 2 }] }), 5);
  assert.equal(manualLabelUnitCount({ products: [product, { ...product, quantity: undefined }] }), null);
  assert.equal(manualLabelUnitCount({ products: [product], warning: 'Total divergente' }), null);
  assert.equal(manualLabelUnitCount({ products: [], issue: 'Não lido' }), null);
  assert.equal(manualMinimumPages(2), 4);
  assert.equal(manualMinimumPages(3), 6);
  assert.throws(() => assertManualMinimumPages(2, 3), /mínimo 4 páginas/);
  assert.doesNotThrow(() => assertManualMinimumPages(2, 5));
  assert.throws(() => manualMinimumPages(9), /limite atual de 16/);
});
