import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultPdfLayout, type StaffPdfBase, type StaffPdfLayoutView } from './staffPdf.js';
import { convertStaffWorkbook, exactWorkbookBaseMatcher, workbookReportDate, workbookManualRouting } from './staffWorkbookConversion.js';

const base = (id: string, name: string, category = 'Caderneta de saúde'): StaffPdfBase => ({ id, name, category, source: 'internal', revision: 'v1', pageCount: 2, pages: [{ width: 595, height: 842 }, { width: 595, height: 842 }] });
const bases = [base('a', 'Floral.pdf'), base('b', 'Receitas.pdf', 'Livro de receita'), base('c', 'Gatinho.pdf', 'Caderneta do pet')];
const layouts: StaffPdfLayoutView[] = [{ id: 'm', name: 'Floral', revision: 'v1', layout: { ...defaultPdfLayout(), base_id: 'a', base_pdf_name: 'Floral.pdf' } }];
const settings = { columns: { modelo: 1, barcode: 2, nome: 3, prazo_envio: 4, quantidade_itens: 5, origem: 6 }, orderColumn: 0, firstRow: 2,
  name: 'Semana 49', workbookId: 'a'.repeat(36), sheet: 0, sourceId: 'b'.repeat(36), bases, layouts, now: Date.parse('2026-12-03T01:30:00Z') };

test('SKU compara o nome inteiro: não aceita prefixos, sufixos, aproximações, troca de acentos ou caixa', () => {
  const match = exactWorkbookBaseMatcher([bases[0], base('s', 'Saúde.pdf')]);
  for (const sku of ['Floral', 'Floral.pdf', ' Floral.PDF ']) assert.equal(match(sku)?.id, 'a');
  for (const sku of ['', 'Floral Azul', 'KIT-Floral-A5', 'Floral COM NOME', 'floral', 'FLORAL', 'Saude', 'Saúde extra', 'Flo']) assert.equal(match(sku), undefined, sku);
  assert.equal(match('Sau\u0301de')?.id, 's', 'A composição Unicode do mesmo texto não muda o SKU');
});

test('nome cadastrado e original são válidos, ambiguidades entre categorias nunca escolhem uma base', () => {
  const renamed = { ...bases[0], name: 'Nome exibido.pdf', sourceName: 'SKU-001.pdf' };
  const match = exactWorkbookBaseMatcher([renamed]);
  assert.equal(match('SKU-001')?.id, 'a'); assert.equal(match('Nome exibido')?.id, 'a');
  const duplicate = exactWorkbookBaseMatcher([renamed, base('other', 'SKU-001.pdf', 'Outra categoria')]);
  assert.equal(duplicate('SKU-001'), undefined); assert.equal(duplicate('Nome exibido')?.id, 'a');
});

test('quantidades expandem antes da classificação, relatório inclui zeros e campos não são confundidos com a categoria', () => {
  const input = [
    ['0001', 'Floral', '000123', 'ANA', '2026-12-04', '2.0', 'Shopee'],
    ['0002', 'Floral COM NOME', '000124', 'BIA', '2026-12-05', '3', 'TikTok'],
    ['0003', 'Receitas', '000125', 'EVA', '', '', 'Shopee'],
  ];
  const snapshot = JSON.stringify(input), result = convertStaffWorkbook({ ...settings, rows: input });
  assert.equal(result.rows.length, 7); assert.deepEqual(result.rejected.map(row => row.index), [3, 4, 5]);
  assert.deepEqual(result.rows[3], ['0002', '000124', 'Floral COM NOME', 'BIA', '2026-12-05', '1', 'TikTok']);
  assert.deepEqual(Object.keys(result.models), ['1', '2', '6']); assert.equal(result.models[1].layoutId, 'm');
  assert.equal(result.models[6].baseId, 'b'); assert.equal(result.models[6].layoutId, '', 'Falta de molde não é falta de base');
  assert.deepEqual(result.report.categories, [{ category: 'Caderneta de saúde', quantity: 2 }, { category: 'Caderneta do pet', quantity: 0 }, { category: 'Livro de receita', quantity: 1 }]);
  assert.equal(result.report.matched, 3); assert.equal(result.report.unmatched, 3); assert.equal(JSON.stringify(input), snapshot);
  assert.deepEqual(convertStaffWorkbook({ ...settings, rows: input }).rejected, result.rejected, 'Mesma conversão tem identidades estáveis');
});

test('nenhuma base deixa relatório zerado e todas as unidades para produção manual; quantidades inválidas não geram resultado parcial', () => {
  const rows = [['P', 'SEM BASE', '000123', '', '', '2', '']];
  const result = convertStaffWorkbook({ ...settings, rows, bases: [] });
  assert.equal(result.report.matched, 0); assert.equal(result.report.unmatched, 2); assert.deepEqual(result.models, {});
  for (const quantity of ['0', '1.5', '10001']) assert.throws(() => convertStaffWorkbook({ ...settings, rows: [[...rows[0].slice(0, 5), quantity, '']] }), /quantidade|10.000/);
});

test('data do relatório usa o dia da conversão em São Paulo', () => {
  assert.equal(workbookReportDate(settings.now), '02/12/2026');
});


test('roteamento separa pedido automático e manual por rastreio completo; pedido misto mantém a parte manual', () => {
  const result = convertStaffWorkbook({ ...settings, rows: [
    ['A', 'Floral', '000123', 'Ana', '2026-12-04', '1', ''],
    ['B', 'SEM BASE', '000124', 'Bia', '2026-12-05', '1', ''],
    ['C', 'Floral', '000125', 'Eva', '2026-12-06', '1', ''],
    ['C', 'SEM BASE', '000125', 'Eva', '2026-12-06', '1', ''],
  ] });
  assert.deepEqual(workbookManualRouting(result), [
    { barcode: '000123', matched: true, dueDay: '2026-12-04' },
    { barcode: '000124', matched: false, dueDay: '2026-12-05' },
    { barcode: '000125', matched: false, dueDay: '2026-12-06' },
  ]);
});
