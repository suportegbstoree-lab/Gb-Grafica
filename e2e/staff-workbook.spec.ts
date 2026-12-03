import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { zipSync, strToU8 } from 'fflate';
import { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { parseStaffPdfCsv } from '../src/lib/staffPdfCsv';

const headers = ['Nº de Pedido da Plataforma', 'SKU', 'Número de rastreio', 'Nome para personalização', 'Prazo de envio', 'Quantidade de itens', 'Plataformas'];
function workbook(rows: string[][]) {
  const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  return Buffer.from(zipSync({
    'xl/workbook.xml': strToU8(`<workbook xmlns="${ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Pedidos" r:id="s1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="s1" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet xmlns="${ns}"><sheetData>${[headers, ...rows].map((row, index) => `<row r="${index + 1}">${row.map((value, column) => `<c r="${String.fromCharCode(65 + column)}${index + 1}" t="inlineStr"><is><t>${escape(value)}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`),
  }));
}
async function open(page: Page, rows: string[][], extra = '') {
  await page.goto('/__e2e/staff-pdf?resume&xlsx-categories&owner=' + randomUUID() + extra);
  await page.getByRole('button', { name: 'Planilha e CSV', exact: true }).click();
  await page.getByLabel('Arquivo XLSX', { exact: true }).setInputFiles({ name: 'Semana 49.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook(rows) });
  await expect(page.getByLabel('SKU', { exact: true })).toHaveValue('B');
}
async function download(page: Page, name: string) {
  const event = page.waitForEvent('download'); await page.getByRole('button', { name, exact: true }).click();
  const result = await event; return { bytes: await readFile((await result.path())!), name: result.suggestedFilename() };
}
const row = (id: string, sku: string, quantity = '1') => [id, sku, '000123' + id, 'ANA', '2026-12-05', quantity, 'Shopee'];

test('XLSX separa SKU exato, semelhante, inexistente, ambíguo e molde sem base; relatório é PDF', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-03T01:30:00Z'));
  await open(page, [row('001', 'Kit de teste', '2'), row('002', 'KIT-Kit de teste-BR'), row('003', 'Sem base', '2'), row('004', 'Livro Receita'), row('005', 'Duplicado'), row('006', 'Molde sozinho')]);
  await page.getByRole('button', { name: 'Converter e revisar pedidos', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '3 unidade(s) com base correspondente. 5 unidade(s)' })).toBeVisible();
  const csv = parseStaffPdfCsv((await download(page, 'Baixar CSV revisado')).bytes.toString('utf8'));
  expect(csv.slice(1).map(cells => cells[0])).toEqual(['001', '001', '004']);
  expect(csv[1][1]).toBe('000123001'); expect(csv[1][2]).toBe('Kit de teste');
  const noMold = page.getByRole('row').filter({ hasText: '004' }); await expect(noMold.getByLabel('Base do registro 7')).toHaveValue('c'.repeat(32));
  await expect(noMold.getByLabel('Molde do registro 7')).toHaveValue('');
  const report = page.getByRole('region', { name: 'Relatório do lote XLSX' });
  await report.getByText('Conferir categorias e nome do lote', { exact: true }).click();
  await report.getByLabel('Nome do lote no relatório').fill('Lote de quinta');
  await expect(report.getByRole('row').filter({ hasText: 'Caderneta de saúde' })).toContainText('2');
  await expect(report.getByRole('row').filter({ hasText: 'Caderneta do pet' })).toContainText('0');
  const exported = await download(page, 'Baixar relatório PDF'); expect(exported.name).toBe('relatorio-Lote de quinta.pdf');
  await writeFile(test.info().outputPath('relatorio-lote.pdf'), exported.bytes);
  const pdf = await PDFDocument.load(exported.bytes); expect(pdf.getTitle()).toBe('RELATÓRIO Lote de quinta'); expect(pdf.getPageCount()).toBe(1);
  const contents = pdf.getPage(0).node.Contents() as PDFArray;
  const commands = Array.from({ length: contents.size() }, (_, index) => Buffer.from(decodePDFRawStream(contents.lookup(index, PDFRawStream)).decode()).toString()).join('\n');
  const texts = [...commands.matchAll(/<([a-f0-9]+)> Tj/gi)].map(match => Buffer.from(match[1], 'hex').toString('latin1')).join(' ');
  expect(texts).toContain('Caderneta de saúde'); expect(texts).toContain('02/12/2026'); expect(texts).toContain('5 unidade(s)');
  await page.getByRole('button', { name: 'Pedidos em Observação', exact: true }).click();
  await expect(page.getByText('Nenhum pedido em observação.', { exact: true })).toBeVisible();
});

test('baixar CSV não cria observações e conserva o relatório ao recarregar e converter novamente', async ({ page }) => {
  await open(page, [row('001', 'Kit de teste'), row('002', 'Kit de teste COM NOME', '2')]);
  for (let attempt = 0; attempt < 2; attempt++) {
    const csv = parseStaffPdfCsv((await download(page, 'Baixar CSV selecionado')).bytes.toString('utf8'));
    expect(csv).toHaveLength(2); expect(csv[1][0]).toBe('001');
  }
  await page.reload(); await page.getByRole('button', { name: 'Pedidos em Observação', exact: true }).click();
  await expect(page.getByText('Nenhum pedido em observação.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Planilha e CSV', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Relatório do lote XLSX' })).toContainText('1 unidade(s) com base');
  await page.getByRole('button', { name: 'Converter e revisar pedidos', exact: true }).click();
  const reviewed = parseStaffPdfCsv((await download(page, 'Baixar CSV revisado')).bytes.toString('utf8')); expect(reviewed).toHaveLength(2);
});

test('sem correspondências exporta apenas cabeçalho e relatório indica produção manual', async ({ page }) => {
  await open(page, [row('001', 'Kit de teste COM NOME')]);
  const csv = parseStaffPdfCsv((await download(page, 'Baixar CSV selecionado')).bytes.toString('utf8')); expect(csv).toHaveLength(1);
  await expect(page.getByRole('region', { name: 'Relatório do lote XLSX' })).toContainText('1 unidade(s) para produção manual');
});

test('biblioteca incompleta impede classificação e relatório cabe no celular', async ({ page }) => {
  await open(page, [row('001', 'Kit de teste')], '&xlsx-truncated');
  await page.getByRole('button', { name: 'Converter e revisar pedidos', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('biblioteca de bases está incompleta');
  await expect(page.getByRole('region', { name: 'Relatório do lote XLSX' })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, [row('001', 'Kit de teste'), row('002', 'Não existe')]);
  await page.getByRole('button', { name: 'Converter e revisar pedidos', exact: true }).click();
  const report = page.getByRole('region', { name: 'Relatório do lote XLSX' }); await report.getByText('Conferir categorias e nome do lote', { exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await report.screenshot({ path: test.info().outputPath('xlsx-relatorio-mobile.png') });
});


test('XLSX retira só as etiquetas automáticas de Pedidos manuais e deixa as sem base em A fazer', async ({ page }) => {
  const scope = randomUUID(); await page.goto('/__e2e/manual-orders?scope=' + scope);
  await page.getByRole('button', { name: 'Planilha e CSV', exact: true }).click();
  const automatic = row('001', 'Kit de teste'); automatic[2] = '0001234567890001';
  const manual = row('002', 'Personalizado sem base'); manual[2] = '0001234567890000';
  await page.getByLabel('Arquivo XLSX', { exact: true }).setInputFiles({ name: 'Roteamento.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook([automatic, manual]) });
  await download(page, 'Baixar CSV selecionado');
  await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cadernos com foto.*1 etiqueta/ })).toBeEnabled();
  await page.getByRole('button', { name: /Cadernos com foto.*1 etiqueta/ }).click();
  const labels = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
  await expect(labels.getByRole('button', { name: /^Caderno 10 / })).toBeVisible();
  await expect(labels.getByRole('button', { name: /^Caderno 2 / })).toHaveCount(0);
  await page.reload(); await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cadernos com foto.*1 etiqueta/ })).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath('pedidos-roteados.png'), fullPage: true });
});
