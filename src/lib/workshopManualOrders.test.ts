import test from 'node:test';
import assert from 'node:assert/strict';
import { manualLabelEntries, manualCategories, filterManualLabels, type ManualCategorySort } from './workshopManualOrders';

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
