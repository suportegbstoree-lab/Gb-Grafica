import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { PDFDocument } from 'pdf-lib';

async function open(page: Page, scope = randomUUID()) {
  await page.goto('/__e2e/manual-orders?scope=' + scope);
  await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cadernos com foto.*[12] etiqueta/ })).toBeEnabled();
  return scope;
}
async function edit(page: Page, title: string) {
  await page.getByRole('button', { name: /Cadernos com foto.*[12] etiqueta/ }).click();
  await page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' }).getByRole('button', { name: new RegExp('^' + title + ' ') }).click();
  const preview = page.getByRole('dialog', { name: 'Prévia da etiqueta' });
  await expect(preview.locator('canvas')).toBeVisible();
  await preview.getByRole('button', { name: 'Editar pedido', exact: true }).click();
  await expect(page.getByTestId('free-pdf-canvas')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Adicionar texto', exact: true })).toBeEnabled();
}
async function project(page: Page) {
  const event = page.waitForEvent('download'); await page.getByRole('button', { name: 'Salvar projeto editável', exact: true }).click();
  const bytes = await readFile((await (await event).path())!); return unzipSync(bytes);
}

test('categorias recolhem, filtram, ordenam por quantidade e nome; etiquetas abrem somente prévia no canvas', async ({ page }) => {
  await open(page);
  const categories = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: /^Categorias/ }) });
  const names = () => categories.getByRole('button').allTextContents();
  expect((await names()).map(name => name.split('etiqueta')[0])).toEqual(['2 Receitas1 ', 'Adesivos1 ', 'Cadernos com foto2 ']);
  await page.getByLabel('Ordenar categorias').selectOption('count-desc'); expect((await names())[0]).toContain('Cadernos com foto');
  await page.getByLabel('Ordenar categorias').selectOption('count-asc'); expect((await names()).at(-1)).toContain('Cadernos com foto');
  await page.getByLabel('Ordenar categorias').selectOption('name-desc'); expect((await names())[0]).toContain('Cadernos com foto');
  await page.getByLabel('Filtrar categorias').fill('caderno'); await expect(categories.getByRole('button')).toHaveCount(1);
  await page.getByRole('button', { name: /Cadernos com foto.*[12] etiqueta/ }).click();
  const labels = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
  expect((await labels.getByRole('button').allTextContents()).map(text => text.slice(0, 10))).toEqual(['Caderno 20', 'Caderno 10']);
  await labels.getByLabel('Buscar etiquetas').fill('SKU1'); await expect(labels.getByRole('button')).toHaveCount(1);
  await labels.getByRole('button').click(); const preview = page.getByRole('dialog', { name: 'Prévia da etiqueta' });
  await expect(preview.locator('canvas')).toBeVisible(); await expect(page.getByTestId('free-pdf-canvas')).toHaveCount(0);
  await preview.getByRole('button', { name: 'Voltar às etiquetas', exact: true }).click();
  await categories.locator('summary').click(); await expect(page.getByLabel('Filtrar categorias')).toBeHidden();
});

test('etiqueta inicia molde de duas páginas com rastreio, guarda rascunho e envia vários pedidos ao mesmo lote sem duplicação', async ({ page, request }) => {
  test.setTimeout(90000);
  const scope = await open(page); await edit(page, 'Caderno 2');
  await expect(page.getByLabel('Código de rastreio no editor livre', { exact: true })).toHaveValue('0001234567890001');
  let files = await project(page), data = JSON.parse(strFromU8(files['project.json']));
  expect(data.pages).toHaveLength(2); expect(data.sources).toHaveLength(1);
  expect(Buffer.from(files[data.sources[0].file])).toEqual(await readFile('src/assets/free-pdf-default.pdf'));
  for (const sheet of data.pages) { expect(sheet.width).toBe(595.5); expect(sheet.height).toBeCloseTo(842.25, 3); expect(sheet.layers.at(-1).value).toBe('0001234567890001'); const codes = sheet.layers.filter(layer => layer.type === 'barcode'); expect(codes).toHaveLength(2); expect(codes[0].box.y).toBeCloseTo(210, 5); expect(codes[1].box.y + codes[1].box.height).toBeCloseTo(sheet.height * 300 / 72 - 210, 5); expect(codes[0].box.x).toBeCloseTo(codes[1].box.x, 5); }
  await page.getByRole('button', { name: 'Adicionar texto', exact: true }).click(); await page.getByLabel('Texto do elemento', { exact: true }).fill('Laura');
  await page.getByRole('button', { name: 'Voltar às categorias', exact: true }).click(); await edit(page, 'Caderno 2');
  await expect(page.getByLabel('Código de rastreio no editor livre', { exact: true })).toHaveValue('0001234567890001');
  await page.getByRole('button', { name: 'Selecionar elemento Texto 1', exact: true }).click(); await expect(page.getByLabel('Texto do elemento', { exact: true })).toHaveValue('Laura');
  files = await project(page); data = JSON.parse(strFromU8(files['project.json'])); expect(data.pages[0].layers.at(-1).type).toBe('barcode');
  await page.getByTestId('free-pdf-canvas').scrollIntoViewIfNeeded(); await page.screenshot({ path: test.info().outputPath('pedido-manual-desktop.png'), fullPage: true });
  const send = page.getByRole('button', { name: 'Enviar ao lote de fabricação', exact: true });
  await send.click(); await expect(page.getByRole('status').filter({ hasText: /Pedido enviado ao lote/ })).toBeVisible({ timeout: 60000 });
  await expect(page.getByRole('dialog', { name: 'Pedido Feito', exact: true })).toBeVisible();
  await page.getByRole('dialog', { name: 'Pedido Feito', exact: true }).screenshot({ path: test.info().outputPath('pedido-feito-modal.png') });
  await page.getByRole('dialog', { name: 'Pedido Feito', exact: true }).getByRole('button', { name: 'Continuar em A fazer', exact: true }).click();
  let state = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json(); expect(state.items).toHaveLength(1); expect(state.documents).toHaveLength(1); expect(state.documents[0].label.barcode).toBe('0001234567890001');
  await edit(page, 'Caderno 10');
  await expect(page.getByLabel('Código de rastreio no editor livre', { exact: true })).toHaveValue('0001234567890000');
  await page.getByRole('button', { name: 'Enviar ao lote de fabricação', exact: true }).click(); await expect(page.getByRole('status').filter({ hasText: /Pedido enviado ao lote/ })).toBeVisible({ timeout: 60000 });
  await page.getByRole('dialog', { name: 'Pedido Feito', exact: true }).getByRole('button', { name: 'Ver Feitos', exact: true }).click();
  state = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json(); expect(state.items).toHaveLength(2); expect(new Set(state.items.map(item => item.batchId)).size).toBe(1);
  await page.getByText(/^Lotes anteriores/).click(); await page.locator('summary').filter({ hasText: /^Personalizados ·/ }).click();
  const zipped = page.waitForEvent('download'); await page.getByRole('button', { name: 'Baixar ZIP completo', exact: true }).click(); const zip = unzipSync(await readFile((await (await zipped).path())!));
  expect(Object.keys(zip)).toHaveLength(3); expect(Object.keys(zip)[1]).toMatch(/^Caderno 2 /); expect(Object.keys(zip)[2]).toMatch(/^Caderno 10 /);
  expect((await PDFDocument.load(zip['Lote completo.pdf'])).getPageCount()).toBe(4);
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Baixar PDF unido', exact: true }).click();
  const combined = await download; await combined.saveAs(test.info().outputPath('pedidos-manuais-unido.pdf')); expect((await PDFDocument.load(await readFile((await combined.path())!))).getPageCount()).toBe(4);
  await page.reload(); await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await page.getByRole('tab', { name: /^Feitos/ }).click();
  await expect(page.getByRole('button', { name: /Cadernos com foto.*2 etiqueta/ })).toBeEnabled();
  await page.getByRole('button', { name: /Cadernos com foto.*2 etiqueta/ }).click();
  await expect(page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' }).getByText(/Pedido Feito/)).toHaveCount(2);

});

test('etiqueta excluída durante a edição impede envio ao lote e tela de categorias cabe no celular', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 }); const scope = await open(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('pedidos-manuais-mobile.png'), fullPage: true });
  await edit(page, 'Caderno 2');
  const response = await request.post('/__e2e/manual/' + scope + '/library/label-categories/archive/exclude', { data: { id: 'a'.repeat(64), revision: 'b'.repeat(32), numbers: [2] } }); expect(response.ok()).toBe(true);
  await page.getByRole('button', { name: 'Enviar ao lote de fabricação', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('A etiqueta foi excluída');
  const state = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json(); expect(state.items).toHaveLength(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('novos trabalhos livres começam com o molde fornecido e permitem remover o fundo sem alterar dimensões', async ({ page }) => {
  await page.goto('/__e2e/free-pdf?owner=' + randomUUID()); await expect(page.getByTestId('free-pdf-canvas')).toBeVisible();
  await expect(page.getByLabel('Código de rastreio no editor livre', { exact: true })).toHaveValue('');
  const files = await project(page), data = JSON.parse(strFromU8(files['project.json'])); expect(data.pages).toHaveLength(2); expect(data.pages.every(page => page.sourceId)).toBe(true);
  await page.getByText('Página e fundo', { exact: true }).click(); await page.getByRole('button', { name: 'Remover base desta página', exact: true }).click();
  const next = JSON.parse(strFromU8((await project(page))['project.json'])); expect(next.pages[0].sourceId).toBeUndefined(); expect(next.pages[1].sourceId).toBeTruthy(); expect(next.pages[0].width).toBe(595.5);
});


test('etiquetas filtram e ordenam pelo prazo do XLSX sem usar data de importação', async ({ page, request }) => {
  const scope = await open(page);
  await page.getByRole('button', { name: /Cadernos com foto.*[12] etiqueta/ }).click();
  const labels = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
  const titles = () => labels.locator('ol button > span:first-child').allTextContents();
  const sort = labels.getByLabel('Ordenar etiquetas'); await expect(sort).toBeEnabled();
  await sort.selectOption('deadline-asc'); expect(await titles()).toEqual(['Caderno 10', 'Caderno 2']);
  await expect(labels.getByRole('button', { name: /^Caderno 10 / })).toContainText('Postar até 02/12/2026');
  await sort.selectOption('deadline-desc'); expect(await titles()).toEqual(['Caderno 2', 'Caderno 10']);
  await labels.getByLabel('Prazo de postagem', { exact: true }).fill('2026-12-02'); expect(await titles()).toEqual(['Caderno 10']);
  await labels.getByLabel('Buscar etiquetas').fill('SKU1'); await expect(labels.getByText('Nenhuma etiqueta encontrada nesta categoria.')).toBeVisible();
  await labels.getByLabel('Buscar etiquetas').fill(''); await labels.getByRole('button', { name: 'Limpar filtro de prazo' }).click();
  const result = await request.post('/__e2e/manual/' + scope + '/library/manual-orders/worksheet', { data: { sourceId: '11111111-1111-4111-8111-111111111111', orders: [{ barcode: '0001234567890001', matched: false, dueDay: null }] } }); expect(result.ok()).toBe(true);
  await page.getByRole('button', { name: 'Atualizar pedidos manuais' }).click(); await expect(sort).toBeEnabled();
  await expect(labels.getByRole('button', { name: /^Caderno 2 / })).toContainText('Prazo de postagem não identificado');
  for (const value of ['deadline-asc', 'deadline-desc']) { await sort.selectOption(value); expect(await titles()).toEqual(['Caderno 10', 'Caderno 2']); }
  await page.screenshot({ path: test.info().outputPath('prazos-etiquetas.png'), fullPage: true });
});

test('falha na correspondência avisa e não libera classificação sem verificar a planilha', async ({ page }) => {
  await page.route('**/manual-orders/lookup', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Consulta indisponível' }) }));
  await page.goto('/__e2e/manual-orders?scope=' + randomUUID()); await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Consulta indisponível');
  await expect(page.getByRole('button', { name: /Cadernos com foto/ })).toBeDisabled();
});
