import assert from 'node:assert/strict';
import test from 'node:test';
import { worksheetReview, worksheetUnitIdentity, type WorksheetSelection } from './workshopWorksheet.js';

const first = { unitKey: '["kit",1]', sku: 'Kit', text: 'Ana', baseId: 'base', layoutId: 'mold', category: 'Cadernos' };
const second = { ...first, unitKey: '["kit",2]' };
const day = '2026-12-30';
const automatic: WorksheetSelection = {
  sourceId: 'original-xlsx', barcode: 'BR00000000001', reference: '001', dueDay: day,
  version: 9, route: 'automatic', marketplace: 'shopee', buyerNote: 'Nota do comprador',
  items: [first, second], csvItems: [first, second], labelLinked: false,
};
const manual: WorksheetSelection = {
  ...automatic, barcode: 'BR00000000002', reference: '002', route: 'manual',
  items: [], csvItems: [{ unitKey: '["sem base",0]', sku: 'Sem base', text: 'Bia' }],
};

test('revisão por data preserva identidade da unidade pendente, nota e versão; pedidos manuais não ganham molde', () => {
  const result = worksheetReview([
    automatic,
    manual,
    { ...automatic, barcode: 'BR00000000003', dueDay: '2027-01-04' },
    { ...automatic, barcode: 'BR00000000004', route: 'finished' },
    automatic,
  ], [day], new Set([worksheetUnitIdentity(automatic.barcode, first.unitKey)]));
  assert.equal(result.rows.length, 3);
  assert.equal(result.rows[0].at(-1), 'notas_do_comprador');
  assert.deepEqual(result.rows[1], ['001', automatic.barcode, 'Kit', 'Ana', day, '1', 'shopee', 'Nota do comprador']);
  assert.equal(result.rows[2][1], manual.barcode);
  assert.deepEqual(result.units, {
    1: { barcode: automatic.barcode, unitKey: second.unitKey, worksheetVersion: 9 },
    2: { barcode: manual.barcode, unitKey: manual.csvItems![0].unitKey, worksheetVersion: 9 },
  });
  assert.deepEqual(result.models, { 1: { baseId: 'base', layoutId: 'mold' } });
});

test('nenhuma data selecionada não inclui pedidos e seleção de prazo vazio é explícita', () => {
  const noDeadline = { ...automatic, dueDay: null };
  assert.equal(worksheetReview([automatic, noDeadline], [], new Set()).rows.length, 1);
  assert.equal(worksheetReview([automatic, noDeadline], [''], new Set()).rows.length, 3);
});
