import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { zipSync, strToU8 } from 'fflate';
import { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { selectedColumnsCsv } from '../src/lib/spreadsheetCsv';
import { parseStaffPdfCsv } from '../src/lib/staffPdfCsv';

const headers = ['Nº de Pedido da Plataforma', 'SKU', 'Número de rastreio', 'Nome para personalização', 'Prazo de envio', 'Quantidade de itens', 'Plataformas'];
function workbook(rows: string[][], customHeaders = headers) {
  const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  return Buffer.from(zipSync({
    'xl/workbook.xml': strToU8(`<workbook xmlns="${ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Pedidos" r:id="s1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="s1" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet xmlns="${ns}"><sheetData>${[customHeaders, ...rows].map((row, index) => `<row r="${index + 1}">${row.map((value, column) => `<c r="${String.fromCharCode(65 + column)}${index + 1}" t="inlineStr"><is><t>${escape(value)}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`),
  }));
}
async function area(page: Page, name: string, value: string) {
  if ((page.viewportSize()?.width ?? 1280) < 768) await page.getByLabel('Área de PDFs', { exact: true }).selectOption(value);
  else await page.getByRole('button', { name, exact: true }).click();
}
async function open(page: Page, rows: string[][], extra = '') {
  await page.goto('/__e2e/staff-pdf?resume&xlsx-categories&owner=' + randomUUID() + extra);
  await area(page, 'Planilha e CSV', 'csv');
  await page.getByLabel('Arquivo XLSX', { exact: true }).setInputFiles({ name: 'Semana 49.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook(rows) });
  await expect(page.getByLabel('SKU', { exact: true })).toHaveValue('B');
}
async function download(page: Page, name: string) {
  const event = page.waitForEvent('download'); await page.getByRole('button', { name, exact: true }).click();
  const result = await event; return { bytes: await readFile((await result.path())!), name: result.suggestedFilename() };
}
const row = (id: string, sku: string, quantity = '1') => [id, sku, '000123' + id, 'ANA', '2026-12-05', quantity, 'Shopee'];

test('XLSX preserva todas as linhas e o tratamento anterior de SKU; relatório continua em PDF', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-03T01:30:00Z'));
  await open(page, [row('001', 'Kit de teste', '2'), row('002', 'KIT-Kit de teste-BR'), row('003', 'Sem base', '2'), row('004', 'Livro Receita'), row('005', 'Duplicado'), row('006', 'Molde sozinho')]);
  await page.getByRole('button', { name: 'Converter e revisar pedidos', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '8 unidade(s) convertida(s). Todas as linhas' })).toBeVisible();
  const csv = parseStaffPdfCsv((await download(page, 'Baixar CSV revisado')).bytes.toString('utf8'));
  expect(csv.slice(1).map(cells => cells[0])).toEqual(['001', '001', '002', '003', '003', '004', '005', '006']);
  expect(csv[1][1]).toBe('000123001'); expect(csv[1][2]).toBe('Kit de teste');
  const noMold = page.getByRole('row').filter({ hasText: '004' }); await expect(noMold.getByLabel('Base do registro 7')).toHaveValue('c'.repeat(32));
  await expect(noMold.getByLabel('Molde do registro 7')).toHaveValue('');
  const report = page.getByRole('region', { name: 'Relatório do lote XLSX' });
  await report.getByText('Conferir categorias e nome do lote', { exact: true }).click();
  await report.getByLabel('Nome do lote no relatório').fill('Lote de quinta');
  await expect(report.getByRole('row').filter({ hasText: 'Caderneta de saúde' })).toContainText('3');
  await expect(report.getByRole('row').filter({ hasText: 'Caderneta do pet' })).toContainText('0');
  const exported = await download(page, 'Baixar relatório PDF'); expect(exported.name).toBe('relatorio-Lote de quinta.pdf');
  await writeFile(test.info().outputPath('relatorio-lote.pdf'), exported.bytes);
  const pdf = await PDFDocument.load(exported.bytes); expect(pdf.getTitle()).toBe('RELATÓRIO Lote de quinta'); expect(pdf.getPageCount()).toBe(1);
  const contents = pdf.getPage(0).node.Contents() as PDFArray;
  const commands = Array.from({ length: contents.size() }, (_, index) => Buffer.from(decodePDFRawStream(contents.lookup(index, PDFRawStream)).decode()).toString()).join('\n');
  const texts = [...commands.matchAll(/<([a-f0-9]+)> Tj/gi)].map(match => Buffer.from(match[1], 'hex').toString('latin1')).join(' ');
  expect(texts).toContain('Caderneta de saúde'); expect(texts).toContain('02/12/2026'); expect(texts).toContain('4 unidade(s)');
  await page.getByRole('button', { name: 'Pedidos em Observação', exact: true }).click();
  await expect(page.getByText('Nenhum pedido em observação.', { exact: true })).toBeVisible();
});

test('baixar CSV não cria observações e conserva o relatório ao recarregar e converter novamente', async ({ page }) => {
  await open(page, [row('001', 'Kit de teste'), row('002', 'Kit de teste COM NOME', '2')]);
  for (let attempt = 0; attempt < 2; attempt++) {
    const csv = parseStaffPdfCsv((await download(page, 'Baixar CSV selecionado')).bytes.toString('utf8'));
    expect(csv).toHaveLength(4); expect(csv.slice(1).map(cells => cells[0])).toEqual(['001', '002', '002']);
  }
  await page.reload(); await page.getByRole('button', { name: 'Pedidos em Observação', exact: true }).click();
  await expect(page.getByText('Nenhum pedido em observação.', { exact: true })).toBeVisible();
  await area(page, 'Planilha e CSV', 'csv');
  await expect(page.getByRole('region', { name: 'Relatório do lote XLSX' })).toContainText('3 unidade(s) com base');
  await page.getByRole('button', { name: 'Converter e revisar pedidos', exact: true }).click();
  const reviewed = parseStaffPdfCsv((await download(page, 'Baixar CSV revisado')).bytes.toString('utf8')); expect(reviewed).toHaveLength(4);
});

test('sem base identificada o pedido permanece no CSV, sem criar observações', async ({ page }) => {
  await open(page, [row('001', 'Personalizado sem base')]);
  const csv = parseStaffPdfCsv((await download(page, 'Baixar CSV selecionado')).bytes.toString('utf8')); expect(csv).toHaveLength(2); expect(csv[1][2]).toBe('Personalizado sem base');
  await expect(page.getByRole('region', { name: 'Relatório do lote XLSX' })).toContainText('1 unidade(s) sem base identificada');
});

test('biblioteca incompleta permite conversão sem descartar linhas e relatório cabe no celular', async ({ page }) => {
  await open(page, [row('001', 'Kit de teste')], '&xlsx-truncated');
  await page.getByRole('button', { name: 'Converter e revisar pedidos', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Biblioteca de bases incompleta' })).toBeVisible();
  expect(parseStaffPdfCsv((await download(page, 'Baixar CSV revisado')).bytes.toString('utf8'))).toHaveLength(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, [row('001', 'Kit de teste'), row('002', 'Não existe')]);
  await page.getByRole('button', { name: 'Converter e revisar pedidos', exact: true }).click();
  const report = page.getByRole('region', { name: 'Relatório do lote XLSX' }); await report.getByText('Conferir categorias e nome do lote', { exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await report.screenshot({ path: test.info().outputPath('xlsx-relatorio-mobile.png') });
});


test('XLSX legado mantém registros sem base na revisão de planilha e encaminha etiquetas sem vínculo a pedidos manuais', async ({ page, request }) => {
  const scope = randomUUID(); await page.goto('/__e2e/manual-orders?legacy&scope=' + scope);
  await area(page, 'Planilha e CSV', 'csv');
  const automatic = row('001', 'Kit de teste'); automatic[2] = '0001234567890001';
  const withoutBase = row('002', 'Sem base'); withoutBase[2] = '0001234567890002';
  await page.getByLabel('Arquivo XLSX', { exact: true }).setInputFiles({ name: 'Roteamento.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook([automatic, withoutBase]) });
  const converted = parseStaffPdfCsv((await download(page, 'Baixar CSV selecionado')).bytes.toString('utf8'));
  expect(converted).toHaveLength(3); expect(converted[2][2]).toBe('Sem base');
  const lookup = async (barcode: string) => (await (await request.post('/__e2e/manual/' + scope + '/library/manual-orders/lookup', { data: { barcodes: [barcode] } })).json()).orders[barcode];
  await expect.poll(async () => (await lookup('0001234567890002')).inWorksheet).toBe(true);
  expect((await lookup('0001234567890000')).inWorksheet).toBe(false);
  await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cadernos com foto.*2 etiqueta/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Adesivos.*1 etiqueta/ })).toBeVisible();
  await page.getByRole('button', { name: /Cadernos com foto.*2 etiqueta/ }).click();
  const labels = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
  await expect(labels.getByRole('button', { name: /^Caderno 10 / })).toBeVisible();
  await expect(labels.getByRole('button', { name: /^Caderno 2 / })).toBeVisible();
  await labels.getByRole('button', { name: /^Caderno 10 / }).click();
  await expect(page.getByRole('button', { name: 'Editar pedido' })).toBeEnabled();
  await page.getByRole('button', { name: 'Voltar às etiquetas' }).click();
  await page.reload(); await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cadernos com foto.*2 etiqueta/ })).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath('pedidos-roteados.png'), fullPage: true });
});

test('CSV gerado pelo XLSX reabre com aspas, separadores, quebras de linha e zeros à esquerda', async ({ page }) => {
  const name = 'MARIA "BIA", JOÃO; ANA | LIA\nDE SOUZA';
  const automatic = row('00000000000000000001', 'Kit de teste'); automatic[3] = name;
  const manual = row('00000000000000000002', 'Personalizado, azul; "capa"'); manual[3] = name;
  await open(page, [automatic, manual]);
  const converted = await download(page, 'Baixar CSV selecionado');
  const initial = parseStaffPdfCsv(converted.bytes.toString('utf8'));
  expect(initial).toHaveLength(3); expect(initial[1][3]).toBe(name); expect(initial[2][2]).toBe(manual[1]);
  await page.getByLabel('Arquivo CSV', { exact: true }).setInputFiles({ name: converted.name, mimeType: 'text/csv', buffer: converted.bytes });
  await expect(page.getByLabel('Base do registro 2')).toHaveValue('a'.repeat(32));
  await expect(page.getByRole('alert')).toHaveCount(0);
  const reviewed = parseStaffPdfCsv((await download(page, 'Baixar CSV revisado')).bytes.toString('utf8'));
  expect(reviewed.map(cells => cells.slice(0, 3))).toEqual(initial.map(cells => cells.slice(0, 3)));
  expect(reviewed[1][3]).toBe('Maria "Bia", João; Ana | Lia\nDe Souza');
});

test('importação CSV detecta separador além da amostra inicial e lê UTF-16 do Excel', async ({ page }) => {
  await page.goto('/__e2e/staff-pdf?resume&owner=' + randomUUID()); await area(page, 'Planilha e CSV', 'csv');
  const csv = ['pedido_plataforma;origem,af_clean', ...Array.from({ length: 12 }, (_, i) => `${i};Shopee,Kit de teste`), '"final;Shopee","Kit de teste, azul"'].join('\r\n');
  await page.getByLabel('Arquivo CSV', { exact: true }).setInputFiles({ name: 'ambiguo.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.getByLabel('Base do registro 14')).toHaveValue('a'.repeat(32));
  await expect(page.getByRole('alert')).toHaveCount(0);
  const text = selectedColumnsCsv([['pedido_plataforma', 'barcode', 'af_clean', 'nome'], ['00001', '0001234567890123456789', 'Kit de teste', 'ÉRICA']], [0, 1, 2, 3], ',');
  await page.getByLabel('Arquivo CSV', { exact: true }).setInputFiles({ name: 'excel.csv', mimeType: 'text/csv', buffer: Buffer.from(text, 'utf16le') });
  await expect(page.getByLabel('Rastreio do registro 2')).toHaveValue('0001234567890123456789');
  const reviewed = parseStaffPdfCsv((await download(page, 'Baixar CSV revisado')).bytes.toString('utf8'));
  expect(reviewed[1].slice(0, 4)).toEqual(['00001', '0001234567890123456789', 'Kit de teste', 'Érica']);
});

test('rascunho antigo recupera linhas ocultadas sem mudar a identidade da fonte e as revisões', async ({ page }) => {
  const owner = randomUUID(), sourceId = randomUUID();
  await page.goto('/__e2e/staff-pdf?resume&owner=' + owner); await area(page, 'Planilha e CSV', 'csv');
  const draft = { hasHeader: true, columns: { text: 3, template: 2, reference: 0, marketplace: -1 }, overrides: {}, codes: {}, added: [], source: {
    id: sourceId, name: 'antigo.csv', workbookId: randomUUID(), separator: ',', width: 4,
    rows: [['pedido_plataforma', 'barcode', 'af_clean', 'nome'], null, ['00002', '000124', 'KIT-Kit de teste-BR', 'NOME REVISTO']],
    manualRows: [{ index: 1, row: ['00001', '000123', 'Personalizado', 'ANA'] }],
  } };
  await page.evaluate(async ({ owner, draft }) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('gb-staff-pdf', 1);
      request.onsuccess = () => { const db = request.result, tx = db.transaction('workspace', 'readwrite'); tx.objectStore('workspace').put(draft, [owner, 'csv']); tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
      request.onerror = () => reject(request.error);
    });
  }, { owner, draft });
  await page.reload(); await area(page, 'Planilha e CSV', 'csv');
  await expect(page.getByLabel('Base do registro 3')).toHaveValue('a'.repeat(32));
  const reviewed = parseStaffPdfCsv((await download(page, 'Baixar CSV revisado')).bytes.toString('utf8'));
  expect(reviewed.slice(1).map(cells => cells.slice(0, 3))).toEqual([['00001', '000123', 'Personalizado'], ['00002', '000124', 'KIT-Kit de teste-BR']]);
  expect(reviewed[2][3]).toBe('Nome Revisto');
  const saved = await page.evaluate(async owner => new Promise<any>((resolve, reject) => { const request = indexedDB.open('gb-staff-pdf', 1); request.onsuccess = () => { const db = request.result, tx = db.transaction('workspace'); const value = tx.objectStore('workspace').get([owner, 'csv']); tx.oncomplete = () => { db.close(); resolve(value.result); }; tx.onerror = () => reject(tx.error); }; }), owner);
  expect(saved.source.id).toBe(sourceId); expect(saved.source.manualRows).toBeUndefined(); expect(saved.source.rows[1][0]).toBe('00001'); expect(saved.source.rows[2][3]).toBe('NOME REVISTO');
});

test('CSV reconhece rastreios sem depender da base e revisar o modelo não muda a classificação', async ({ page, request }) => {
  const scope = randomUUID(); await page.goto('/__e2e/manual-orders?legacy&scope=' + scope); await area(page, 'Planilha e CSV', 'csv');
  const sent: boolean[] = [];
  await page.route('**/manual-orders/worksheet', async route => { sent.push(...route.request().postDataJSON().orders.map((order: any) => order.matched)); await route.continue(); });
  const rows = [['pedido_plataforma', 'barcode', 'af_clean', 'nome', 'prazo_envio', 'origem'], ['001', '0001234567890001', 'Kit de teste', 'ANA', '2026-12-05', 'Shopee'], ['002', '0001234567890000', 'SEM BASE', 'BIA', '2026-12-06', 'Shopee']];
  await page.getByLabel('Arquivo CSV', { exact: true }).setInputFiles({ name: 'pedidos.csv', mimeType: 'text/csv', buffer: Buffer.from(selectedColumnsCsv(rows, [0, 1, 2, 3, 4, 5], ',')) });
  const lookup = async () => (await (await request.post('/__e2e/manual/' + scope + '/library/manual-orders/lookup', { data: { barcodes: ['0001234567890001', '0001234567890000'] } })).json()).orders;
  await expect.poll(async () => (await lookup())['0001234567890000'].inWorksheet).toBe(true);
  expect((await lookup())['0001234567890001'].inWorksheet).toBe(true);
  await expect(page.getByLabel('Base do registro 3')).toHaveValue('');
  expect(parseStaffPdfCsv((await download(page, 'Baixar CSV revisado')).bytes.toString('utf8'))).toHaveLength(3);
  await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cadernos com foto.*2 etiqueta/ })).toBeVisible();
  await page.getByRole('button', { name: /Cadernos com foto.*2 etiqueta/ }).click();
  await expect(page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' }).getByText(/Em revisão/)).toHaveCount(0);
  await area(page, 'Planilha e CSV', 'csv');
  await page.getByLabel('Base do registro 3').selectOption('a'.repeat(32));
  await page.getByLabel('Base do registro 3').selectOption('');
  expect((await lookup())['0001234567890000'].inWorksheet).toBe(true);
  expect(sent.length).toBeGreaterThan(0); expect(sent.every(Boolean)).toBe(true);
  await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cadernos com foto.*2 etiqueta/ })).toBeVisible();
});

test('falha ao atualizar etiquetas não bloqueia baixar a planilha e permite repetir a atualização', async ({ page, request }) => {
  const scope = randomUUID(); await page.goto('/__e2e/manual-orders?legacy&scope=' + scope); await area(page, 'Planilha e CSV', 'csv');
  let fail = true;
  await page.route('**/manual-orders/worksheet', async route => {
    if (fail) { fail = false; await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Falha simulada ao atualizar etiquetas.' }) }); }
    else await route.continue();
  });
  const automatic = row('001', 'Kit de teste'); automatic[2] = '0001234567890001';
  await page.getByLabel('Arquivo XLSX', { exact: true }).setInputFiles({ name: 'Pedidos.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook([automatic]) });
  expect(parseStaffPdfCsv((await download(page, 'Baixar CSV selecionado')).bytes.toString('utf8'))).toHaveLength(2);
  await expect(page.getByRole('alert')).toContainText('A planilha foi mantida');
  await page.getByRole('button', { name: 'Tentar atualizar etiquetas', exact: true }).click();
  await expect.poll(async () => (await (await request.post('/__e2e/manual/' + scope + '/library/manual-orders/lookup', { data: { barcodes: ['0001234567890001'] } })).json()).orders['0001234567890001'].inWorksheet).toBe(true);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('importação centralizada separa etiquetas por base e produz somente os prazos selecionados', async ({ page, request }) => {
  const scope = randomUUID(), root = '/__e2e/manual/' + scope;
  await page.goto('/__e2e/manual-orders?labels&scope=' + scope);
  for (const i of [1]) {
    const response = await request.post(root + '/library/label-categories/base-bindings/save', { data: { product: { sku: 'SKU' + i, description: ['Caderno 10', 'Caderno 2'][i], variation: '' }, baseId: 'a'.repeat(32), expectedVersion: 0 } });
    expect(response.ok(), await response.text()).toBeTruthy();
  }
  await expect(page.getByLabel('Arquivo XLSX', { exact: true })).toBeEnabled();
  await page.getByLabel('Arquivo XLSX', { exact: true }).setInputFiles({ name: 'Todos.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook([
    ['001', 'Kit de teste', '0001234567890000', 'ANA', '2026-12-23', '2', 'Shopee'],
    ['002', 'Kit de teste', '0001234567890001', 'BIA', '2026-12-24', '1', 'Shopee'],
    ['003', 'SEM BASE', '0001234567890002', 'MARIA', '2026-12-23', '1', 'Shopee'],
    ['004', 'Kit de teste', 'BR00000000005', 'EVA', '2026-12-23', '1', 'Shopee'],
  ]) });
  await page.getByRole('button', { name: 'Importar pedidos da planilha' }).click();
  await expect(page.getByText('4 pedidos importados.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Ir para Oficina de PDFs' }).click();
  await area(page, 'Fazer planilha', 'csv');
  await expect(page.getByText('3 pedidos disponíveis')).toBeVisible();
  const focusReads: string[] = [];
  const trackRead = (req: import('@playwright/test').Request) => { if (/worksheet-list|match-barcodes|base-bindings\/lookup/.test(req.url())) focusReads.push(req.url()); };
  page.on('request', trackRead);
  await page.evaluate(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); });
  await page.waitForTimeout(800);
  page.off('request', trackRead);
  expect(focusReads).toEqual([]);
  await expect(page.getByText('1 encaminhados para pedidos manuais · 1 aguardando etiqueta')).toBeVisible();
  await page.getByText('Motivos dos pedidos manuais', { exact: true }).click();
  await expect(page.getByText('Sem base e molde válidos · 1 pedido(s)', { exact: true })).toBeVisible();
  await page.getByText('Motivos dos pedidos manuais', { exact: true }).click();
  await page.getByRole('checkbox', { name: /23\/12\/2026/ }).check();
  await expect(page.getByRole('button', { name: 'Enviar 3 unidades à fila de fabricação' })).toBeEnabled();
  const report = await download(page, 'Baixar relatório PDF'); expect((await PDFDocument.load(report.bytes)).getPageCount()).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Enviar 3 unidades à fila de fabricação' }).click();
  await expect(page.getByRole('article')).toHaveCount(3);
  await page.getByRole('button', { name: 'Processar fila', exact: true }).click();
  await expect.poll(async () => (await (await request.get(root + '/inspect')).json()).items.filter((item: any) => item.status === 'ready').length, { timeout: 60000 }).toBe(3);
  await area(page, 'Fazer planilha', 'csv');
  await expect(page.getByText('1 pedidos disponíveis')).toBeVisible();
  await area(page, 'Pedidos manuais', 'manual');
  await expect(page.getByRole('button', { name: /^Adesivos/ })).toContainText('1 etiqueta(s)');
  await expect(page.getByRole('button', { name: /^2 Receitas/ })).toContainText('1 etiqueta(s)');
  await expect(page.getByRole('button', { name: /^Cadernos com foto/ })).toContainText('0 etiqueta(s)');
  await page.getByRole('button', { name: /^Adesivos/ }).click();
  const manual = page.getByRole('region', { name: 'Etiquetas de Adesivos' });
  await expect(manual.getByText('Postar até 23/12/2026')).toBeVisible();
  await manual.getByRole('button', { name: /Adesivo Floral/ }).click();
  await page.getByRole('dialog', { name: 'Prévia da etiqueta' }).getByRole('button', { name: 'Editar pedido' }).click();
  await expect(page.getByTestId('free-pdf-canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Adicionar à fila principal' }).click();
  await expect(page.getByRole('article')).toHaveCount(4);
  await page.getByRole('button', { name: 'Processar fila', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Pedido Feito', exact: true })).toBeVisible({ timeout: 60000 });
  const state = await (await request.get(root + '/inspect')).json();
  const manualItem = state.items.find((item: any) => item.manualLabel?.barcode === '0001234567890002');
  expect(manualItem.status).toBe('ready'); expect(manualItem.productionUnits).toHaveLength(1);
  await page.getByRole('button', { name: 'Voltar à fila', exact: true }).click();
  await area(page, 'Pedidos manuais', 'manual');
  await expect(page.getByRole('button', { name: /^Adesivos/ })).toContainText('0 etiqueta(s)');
  await page.getByLabel('Situação do pedido').selectOption('done');
  await expect(page.getByRole('button', { name: /^Adesivos/ })).toContainText('1 etiqueta(s)');
  await expect(page.getByRole('button', { name: /^Cadernos com foto/ })).toContainText('1 etiqueta(s)');
  await page.getByRole('button', { name: /^Cadernos com foto/ }).click();
  const done = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
  await expect(done.getByText('Caderno 10', { exact: true })).toBeVisible();
  await expect(done.getByText('Caderno 2', { exact: true })).toHaveCount(0);
  await expect(done.locator('ol li > button').getByText(/^Pedido Feito(?: · .+)?$/)).toHaveCount(1);
});

test('Fazer planilha exporta pedidos sem etiqueta por prazo e limpa pendências selecionadas', async ({ page }) => {
  const scope = randomUUID();
  await page.goto('/__e2e/manual-orders?labels&scope=' + scope);
  await expect(page.getByLabel('Arquivo XLSX', { exact: true })).toBeEnabled();
  await page.getByLabel('Arquivo XLSX', { exact: true }).setInputFiles({ name: 'Sem etiquetas.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook([
    ['001', 'Kit de teste', 'BR00000000011', 'ANA', '2026-12-23', '2', 'Shopee'],
    ['002', 'SEM BASE', 'BR00000000012', 'BIA', '2026-12-23', '1', 'Shopee'],
    ['003', 'Kit de teste', 'BR00000000013', 'EVA', '2026-12-24', '1', 'Shopee'],
  ]) });
  await expect(page.getByRole('button', { name: 'Baixar CSV selecionado' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Importar pedidos da planilha' }).click();
  await expect(page.getByText('3 pedidos importados.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Ir para Oficina de PDFs' }).click();
  await area(page, 'Fazer planilha', 'csv');
  await expect(page.getByText('2 pedidos disponíveis')).toBeVisible();
  await page.getByRole('checkbox', { name: /23\/12\/2026/ }).check();
  await expect(page.getByRole('button', { name: 'Enviar 2 unidades à fila de fabricação' })).toBeEnabled();
  const csv = parseStaffPdfCsv((await download(page, 'Baixar CSV')).bytes.toString('utf8'));
  expect(csv.slice(1).map(row => row[1]).sort()).toEqual(['BR00000000011', 'BR00000000011']);
  await page.getByText('Registros aguardando etiqueta ou revisão', { exact: false }).click();
  await page.getByRole('checkbox', { name: 'Selecionar pedido BR00000000012' }).check();
  await page.getByRole('button', { name: 'Excluir selecionados (1)', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar exclusão', exact: true }).click();
  await expect(page.getByText('1 pedido(s) removido(s) da planilha compartilhada.', { exact: true })).toBeVisible();
  await expect(page.getByText('0 encaminhados para pedidos manuais · 2 aguardando etiqueta')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Ir para Oficina de PDFs' }).click();
  await area(page, 'Fazer planilha', 'csv');
  await expect(page.getByText('0 encaminhados para pedidos manuais · 2 aguardando etiqueta')).toBeVisible();
  await page.getByRole('checkbox', { name: /23\/12\/2026/ }).check();
  const remaining = parseStaffPdfCsv((await download(page, 'Baixar CSV')).bytes.toString('utf8'));
  expect(remaining.slice(1).map(row => row[1])).toEqual(['BR00000000011','BR00000000011']);
});

test('Fazer planilha abre revisão somente dos prazos escolhidos sem reimportar as unidades compartilhadas', async ({ page, request }) => {
  const scope = randomUUID(), root = '/__e2e/manual/' + scope;
  await page.goto('/__e2e/manual-orders?labels&scope=' + scope);
  for (const i of [0, 1]) {
    const response = await request.post(root + '/library/label-categories/base-bindings/save', { data: { product: { sku: 'SKU' + i, description: ['Caderno 10', 'Caderno 2'][i], variation: '' }, baseId: 'a'.repeat(32), expectedVersion: 0 } });
    expect(response.ok(), await response.text()).toBeTruthy();
  }
  await expect(page.getByLabel('Arquivo XLSX', { exact: true })).toBeEnabled();
  await page.getByLabel('Arquivo XLSX', { exact: true }).setInputFiles({ name: 'Prazos.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook([
    ['001', 'Kit de teste', '0001234567890000', 'ANA', '2026-12-23', '2', 'Shopee'],
    ['002', 'Kit de teste', '0001234567890001', 'EVA', '2026-12-24', '1', 'Shopee'],
    ['003', 'SEM BASE', '0001234567890002', 'MARIA', '2026-12-23', '1', 'Shopee'],
  ]) });
  await page.getByRole('button', { name: 'Importar pedidos da planilha' }).click();
  await expect(page.getByText('3 pedidos importados.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Ir para Oficina de PDFs' }).click();
  await area(page, 'Fazer planilha', 'csv');
  await page.getByRole('checkbox', { name: /23\/12\/2026/ }).check();
  const synchronizations: string[] = [];
  page.on('request', req => { if (/\/production\/import|\/manual-orders\/worksheet$/.test(req.url())) synchronizations.push(req.url()); });
  await page.getByRole('button', { name: 'Enviar para revisão CSV', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Planilha dos pedidos importados' });
  await expect(review.getByTestId('import-review-order')).toHaveCount(2);
  await expect(review.getByText('0001234567890002', { exact: true })).toHaveCount(0);
  await expect(review.getByText('0001234567890001', { exact: true })).toHaveCount(0);
  const automatic = review.getByTestId('import-review-order').filter({ hasText: '0001234567890000' }).first();
  await automatic.getByRole('button', { name: 'Editar linha' }).click();
  await automatic.getByLabel('nome, linha 2', { exact: true }).fill('Ana Revisada');
  await automatic.getByRole('button', { name: 'Salvar linha' }).click();
  await expect(automatic.getByText('Ana Revisada', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Base do registro 2')).toHaveCount(0);
  await review.getByRole('button', { name: 'Fechar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Enviar todos os pedidos válidos à fila' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Visualizar planilha importada' }).click();
  await review.getByRole('button', { name: 'Enviar todos os pedidos válidos à fila' }).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.getByRole('article').filter({ hasText: 'Ana Revisada' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Processar fila', exact: true }).click();
  await expect.poll(async () => (await (await request.get(root + '/inspect')).json()).items.filter((item: any) => item.status === 'ready').length, { timeout: 60000 }).toBe(2);
  expect(synchronizations).toEqual([]);
  await area(page, 'Fazer planilha', 'csv');
  await expect(page.getByText('1 pedidos disponíveis')).toBeVisible();
  await page.getByRole('checkbox', { name: /24\/12\/2026/ }).check();
  await expect(page.getByRole('checkbox', { name: /23\/12\/2026/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Enviar para revisão CSV', exact: true }).click();
  await expect(page.getByRole('alertdialog', { name: 'Substituir revisão CSV?' })).toHaveCount(0);
  await expect(review.getByTestId('import-review-order')).toHaveCount(1);
  await expect(review.getByText('0001234567890001', { exact: true })).toBeVisible();
});

test('variação do XLSX e vínculo posterior atualizam a revisão existente sem duplicar filas', async ({ page, request }) => {
  const scope = randomUUID(), root = '/__e2e/manual/' + scope;
  const sku = '1738216223545132888';
  await page.goto('/__e2e/manual-orders?labels&scope=' + scope);
  await expect(page.getByLabel('Arquivo XLSX', { exact: true })).toBeEnabled();
  await page.getByLabel('Arquivo XLSX', { exact: true }).setInputFiles({ name: 'Variacoes.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook([
    ['001', sku, 'BR00000000011', 'ANA', '2026-12-23', '1', 'Shopee', 'Cristã 04'],
    ['002', sku, 'BR00000000012', 'EVA', '2026-12-23', '1', 'Shopee', 'Cristã 09'],
  ], [...headers, 'Variação']) });
  await page.getByText('Conferir colunas da planilha', { exact: true }).click();
  await expect(page.getByLabel('SKU', { exact: true })).toHaveValue('B');
  await expect(page.getByLabel('Variação (opcional)', { exact: true })).toHaveValue('H');
  await page.getByRole('button', { name: 'Importar pedidos da planilha' }).click();
  await expect(page.getByText('2 pedidos importados.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Ir para Oficina de PDFs' }).click();
  await area(page, 'Fazer planilha', 'csv');
  await expect(page.getByText('0 pedidos disponíveis')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enviar para revisão CSV', exact: true })).toBeDisabled();
  const review = page.getByRole('dialog', { name: 'Planilha dos pedidos importados' });
  const result = await request.post(root + '/library/label-categories/base-bindings/save', { data: { product: { sku, description: 'Devocional', variation: 'Cristã 04' }, baseId: 'a'.repeat(32), expectedVersion: 0 } });
  expect(result.ok(), await result.text()).toBeTruthy();
  await page.getByRole('button', { name: 'Atualizar oficina', exact: true }).click();
  await expect(page.getByText('1 pedidos disponíveis')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Atualizar pedidos', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Atualizar biblioteca', exact: true })).toHaveCount(0);
  await page.getByRole('checkbox', { name: /23\/12\/2026/ }).check();
  await page.getByRole('button', { name: 'Enviar para revisão CSV', exact: true }).click();
  const first = review.getByTestId('import-review-order').filter({ hasText: 'BR00000000011' });
  const second = review.getByTestId('import-review-order').filter({ hasText: 'BR00000000012' });
  await expect(first.getByText('Kit de teste.pdf · Kit de teste', { exact: true })).toBeVisible();
  await expect(second).toHaveCount(0);
  await expect(review.getByRole('button', { name: 'Enviar todos os pedidos válidos à fila' })).toBeEnabled();
  await review.getByRole('button', { name: 'Enviar todos os pedidos válidos à fila' }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
});
