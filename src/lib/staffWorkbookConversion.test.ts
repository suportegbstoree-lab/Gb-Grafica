import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultPdfLayout, type StaffPdfBase, type StaffPdfLayoutView } from './staffPdf.js';
import { convertStaffWorkbook, restoreWorkbookRows, workbookReportDate, workbookManualRouting } from './staffWorkbookConversion.js';
import { selectedColumnsCsv } from './spreadsheetCsv.js';
import { parseStaffPdfCsv } from './staffPdfCsv.js';

const base = (id: string, name: string, category = 'Caderneta de saúde'): StaffPdfBase => ({ id, name, category, source: 'internal', revision: 'v1', pageCount: 2, pages: [{ width: 595, height: 842 }, { width: 595, height: 842 }] });
const bases = [base('a', 'Floral.pdf'), base('b', 'Receitas.pdf', 'Livro de receita'), base('c', 'Gatinho.pdf', 'Caderneta do pet')];
const layouts: StaffPdfLayoutView[] = [{ id: 'm', name: 'Floral_template', revision: 'v1', layout: { ...defaultPdfLayout(), base_id: 'a', base_pdf_name: 'Floral.pdf' } }];
const settings = { columns: { modelo: 1, barcode: 2, nome: 3, prazo_envio: 4, quantidade_itens: 5, origem: 6 }, orderColumn: 0, firstRow: 2,
  name: 'Semana 49', workbookId: 'a'.repeat(36), sheet: 0, sourceId: 'b'.repeat(36), bases, layouts, now: Date.parse('2026-12-03T01:30:00Z') };
const row = (sku: string) => ['0001', sku, '000123', 'Ana', '2026-12-04', '1', 'Shopee'];

test('conversão restaura o tratamento anterior de SKU, opções de nome e aliases sem retirar linhas', () => {
  for (const sku of ['Floral', 'Floral COM NOME', 'floral', 'KIT-Floral-A5']) {
    const result = convertStaffWorkbook({ ...settings, rows: [row(sku)] });
    assert.equal(result.rows.length, 2); assert.equal(result.models[1].baseId, 'a', sku);
  }
  const renamed = { ...bases[0], name: 'Nome exibido.pdf', sourceName: 'Floral.pdf' };
  const result = convertStaffWorkbook({ ...settings, rows: [row('Floral')], bases: [renamed] });
  assert.equal(result.models[1].baseId, 'a');
});

test('nomes sem base e bases ambíguas permanecem na planilha, disponíveis para revisão', () => {
  const result = convertStaffWorkbook({ ...settings, layouts: [], rows: [row('SEM BASE'), row('Floral')], bases: [...bases, base('other', 'Floral.pdf')] });
  assert.equal(result.rows.length, 3); assert.deepEqual(result.unresolved.map(item => item.index), [1, 2]);
  assert.deepEqual(result.models, {});
});

test('quantidades mantêm a expansão anterior e o relatório não agrupa nem retira pedidos do CSV', () => {
  const input = [
    ['0001', 'Floral', '000123', 'ANA', '2026-12-04', '2.0', 'Shopee'],
    ['0002', 'SEM BASE', '000124', 'BIA', '2026-12-05', '3', 'TikTok'],
    ['0003', 'Receitas', '000125', 'EVA', '', '', 'Shopee'],
  ];
  const snapshot = JSON.stringify(input), result = convertStaffWorkbook({ ...settings, rows: input });
  assert.equal(result.rows.length, 7); assert.deepEqual(result.unresolved.map(item => item.index), [3, 4, 5]);
  assert.deepEqual(result.rows[3], ['0002', '000124', 'SEM BASE', 'BIA', '2026-12-05', '1', 'TikTok']);
  assert.deepEqual(Object.keys(result.models), ['1', '2', '6']); assert.equal(result.models[1].layoutId, 'm');
  assert.equal(result.models[6].baseId, 'b'); assert.equal(result.models[6].layoutId, '');
  assert.deepEqual(result.report.categories, [{ category: 'Caderneta de saúde', quantity: 2 }, { category: 'Caderneta do pet', quantity: 0 }, { category: 'Livro de receita', quantity: 1 }]);
  assert.equal(result.report.matched, 3); assert.equal(result.report.unmatched, 3); assert.equal(JSON.stringify(input), snapshot);
  const csv = selectedColumnsCsv(result.rows, result.rows[0].map((_, index) => index), ',');
  assert.deepEqual(parseStaffPdfCsv(csv), result.rows);
  assert.deepEqual(convertStaffWorkbook({ ...settings, rows: input }).unresolved, result.unresolved);
});

test('sem biblioteca e com biblioteca incompleta a conversão mantém todos os registros', () => {
  const rows = [['P', 'SEM BASE', '000123', '', '', '2', '']];
  const result = convertStaffWorkbook({ ...settings, rows, bases: [] });
  assert.equal(result.rows.length, 3); assert.equal(result.report.unmatched, 2); assert.deepEqual(result.models, {});
  const incomplete = convertStaffWorkbook({ ...settings, rows: [row('Floral')], truncated: true });
  assert.equal(incomplete.rows.length, 2); assert.equal(incomplete.report.incomplete, true); assert.deepEqual(incomplete.models, {});
  assert.deepEqual(workbookManualRouting(incomplete), [{ barcode: '000123', matched: true, dueDay: '2026-12-04', marketplace: 'shopee' }]);
  for (const quantity of ['0', '1.5', '10001']) assert.throws(() => convertStaffWorkbook({ ...settings, rows: [[...rows[0].slice(0, 5), quantity, '']] }), /quantidade|10.000/);
});

test('data do relatório usa o dia da conversão em São Paulo', () => {
  assert.equal(workbookReportDate(settings.now), '02/12/2026');
});

test('a separação das etiquetas usa apenas o rastreio completo da planilha, mesmo sem base ou em pedido misto', () => {
  const result = convertStaffWorkbook({ ...settings, rows: [
    ['A', 'KIT-Floral-A5', '000123', 'Ana', '2026-12-04', '1', ''],
    ['B', 'SEM BASE', '000124', 'Bia', '2026-12-05', '1', ''],
    ['C', 'Floral', '000125', 'Eva', '2026-12-06', '1', ''],
    ['C', 'SEM BASE', '000125', 'Eva', '2026-12-06', '1', ''],
  ] });
  assert.equal(result.rows.length, 5);
  assert.deepEqual(workbookManualRouting(result), [
    { barcode: '000123', matched: true, dueDay: '2026-12-04' },
    { barcode: '000124', matched: true, dueDay: '2026-12-05' },
    { barcode: '000125', matched: true, dueDay: '2026-12-06' },
  ]);
});

test('rascunho antigo recupera as linhas filtradas sem sobrescrever revisões, observações ou identidades da fila', () => {
  const source = { workbookId: 'workbook', id: 'source', rows: [['pedido'], null, ['revisto'], null], manualRows: [{ index: 1, row: ['recuperar'] }, { index: 2, row: ['antigo'] }, { index: 3, row: ['em observacao'] }] };
  const restored = restoreWorkbookRows(source, new Set([3]));
  assert.deepEqual(restored.rows, [['pedido'], ['recuperar'], ['revisto'], null]);
  assert.equal(restored.id, 'source'); assert.equal(restored.manualRows, undefined); assert.equal(source.rows[1], null);
  assert.equal(restoreWorkbookRows(restored), restored);
});

test('notas do comprador permanecem independentes do nome e são preservadas nas unidades expandidas', () => {
  const result = convertStaffWorkbook({ ...settings, columns: { ...settings.columns, notas_do_comprador: 7 }, rows: [[...row('Floral'), 'Eva\nCom carinho']] });
  assert.equal(result.rows[0].at(-1), 'notas_do_comprador');
  assert.equal(result.rows[1].at(-1), 'Eva\nCom carinho');
  assert.equal(result.rows[1][3], row('Floral')[3]);
});
