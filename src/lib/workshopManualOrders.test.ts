import test from 'node:test';
import assert from 'node:assert/strict';
import { manualLabelEntries, manualCategories, type ManualCategorySort } from './workshopManualOrders';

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
