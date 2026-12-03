import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { staffWorkbookReportPdf } from './staffWorkbookReportPdf';
import type { StaffWorkbookReport } from '../lib/staffWorkbookConversion';

const report: StaffWorkbookReport = { name: 'Lote da saúde', createdAt: Date.parse('2026-12-03T01:30:00Z'), matched: 35, unmatched: 2,
  categories: [{ category: 'Caderneta da gestante', quantity: 10 }, { category: 'Caderneta de saúde', quantity: 25 }, { category: 'Caderneta do pet', quantity: 0 }] };
function texts(pdf: PDFDocument, index: number) {
  const streams = pdf.getPage(index).node.Contents() as PDFArray;
  const content = Array.from({ length: streams.size() }, (_, i) => Buffer.from(decodePDFRawStream(streams.lookup(i, PDFRawStream)).decode()).toString()).join('\n');
  return [...content.matchAll(/<([a-f0-9]+)> Tj/gi)].map(match => Buffer.from(match[1], 'hex').toString('latin1')).join(' ');
}

test('relatório é PDF A4 com texto selecionável, acentos, data local, contagens e zero', async () => {
  const blob = await staffWorkbookReportPdf(report);
  assert.equal(blob.type, 'application/pdf');
  const pdf = await PDFDocument.load(await blob.arrayBuffer());
  assert.equal(pdf.getPageCount(), 1); assert.equal(pdf.getTitle(), 'RELATÓRIO Lote da saúde');
  assert.ok(Math.abs(pdf.getPage(0).getWidth() - 595.28) < .01);
  const text = texts(pdf, 0);
  for (const value of ['Lote da saúde', 'Data 02/12/2026', 'Caderneta de saúde', 'Caderneta do pet 0', '35 unidade(s)', '2 unidade(s)', 'Página 1 de 1']) assert.ok(text.includes(value), value);
});

test('muitas categorias paginam sem perder linhas, repetem o cabeçalho e numeram todas as páginas', async () => {
  const categories = Array.from({ length: 100 }, (_, index) => ({ category: `Categoria ${String(index).padStart(3, '0')}`, quantity: index }));
  const pdf = await PDFDocument.load(await (await staffWorkbookReportPdf({ ...report, categories })).arrayBuffer());
  assert.ok(pdf.getPageCount() > 3);
  const pages = pdf.getPages().map((_, index) => texts(pdf, index)), all = pages.join(' ');
  for (const [index, text] of pages.entries()) {
    assert.ok(text.includes('RELATÓRIO DO LOTE')); assert.ok(text.includes('Categoria Quantidade'));
    assert.ok(text.includes(`Página ${index + 1} de ${pages.length}`));
  }
  for (const { category } of categories) assert.equal(all.split(category).length - 1, 1, category);
});
