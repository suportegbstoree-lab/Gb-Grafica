import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { PDFDocument } from 'pdf-lib';

async function open(page: Page, scope = randomUUID()) {
  await page.goto('/__e2e/manual-orders?legacy&scope=' + scope);
  if (page.viewportSize()!.width < 768) await page.getByLabel('Área de PDFs').selectOption('manual');
  else await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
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
  await expect(page.getByRole('button', { name: page.viewportSize()!.width < 768 ? 'Adicionar elemento' : 'Adicionar texto', exact: true })).toBeEnabled();
}
async function project(page: Page) {
  const event = page.waitForEvent('download'); await page.getByRole('button', { name: 'Salvar projeto editável', exact: true }).click();
  const bytes = await readFile((await (await event).path())!); return unzipSync(bytes);
}

test('categorias recolhem, filtram, ordenam por quantidade e nome; etiquetas abrem somente prévia no canvas', async ({ page }) => {
  await open(page);
  const categories = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: /^Categorias/ }) });
  const names = () => categories.getByRole('button', { name: /etiqueta\(s\)$/ }).allTextContents();
  await expect(categories.getByRole('button', { name: /^Pedidos (não )?Feitos/i })).toHaveCount(0);
  await expect(categories.getByLabel('Filtrar categorias')).toHaveCount(0);
  await expect(categories.getByLabel('Incluir arquivos encerrados')).toHaveCount(0);
  expect((await names()).map(name => name.split('etiqueta')[0])).toEqual(['2 Receitas1 ', 'Adesivos1 ', 'Cadernos com foto2 ']);
  await page.getByLabel('Ordenar categorias').selectOption('count-desc'); expect((await names())[0]).toContain('Cadernos com foto');
  await page.getByLabel('Ordenar categorias').selectOption('count-asc'); expect((await names()).at(-1)).toContain('Cadernos com foto');
  await page.getByLabel('Ordenar categorias').selectOption('name-desc'); expect((await names())[0]).toContain('Cadernos com foto');
  await expect(categories.getByRole('button', { name: /etiqueta\(s\)$/ })).toHaveCount(3);
  await page.getByRole('button', { name: /Cadernos com foto.*[12] etiqueta/ }).click();
  const labels = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
  await expect(labels.locator('ol li > button > span:first-child')).toHaveText(['Caderno 2', 'Caderno 10']);
  await labels.getByLabel('Buscar etiquetas').fill('SKU1'); await expect(labels.locator('ol li > button')).toHaveCount(1);
  await labels.locator('ol li > button').click(); const preview = page.getByRole('dialog', { name: 'Prévia da etiqueta' });
  await expect(preview.locator('canvas')).toBeVisible(); await expect(page.getByTestId('free-pdf-canvas')).toHaveCount(0);
  await preview.getByRole('button', { name: 'Voltar às etiquetas', exact: true }).click();
  await categories.locator('summary').click(); await expect(page.getByLabel('Ordenar categorias')).toBeHidden();
});

for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
  test(`categorias filtram status e prazo; pedidos feitos têm borda verde em ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.clock.setFixedTime(new Date('2026-12-04T15:00:00Z'));
    let completed = false;
    await page.route('**/manual-orders/lookup', async route => {
      const response = await route.fetch(), result = await response.json();
      for (const code of ['0001234567890001', '0001234567890002']) {
        result.orders[code] = { ...result.orders[code], done: completed, completedAt: Date.parse('2026-12-22T10:00:00-03:00') };
      }
      result.orders['0001234567890003'] = { ...result.orders['0001234567890003'], inWorksheet: true, route: completed ? 'finished' : 'automatic',
        manualPending: false, done: completed, dueDay: '2026-12-06' };
      await route.fulfill({ response, json: result });
    });
    await open(page);
    const sort = page.getByLabel('Situação do pedido');
    const cadernos = page.getByRole('button', { name: /^Cadernos com foto/ });
    const adesivos = page.getByRole('button', { name: /^Adesivos/ });
    const receitas = page.getByRole('button', { name: /^2 Receitas/ });
    await expect(receitas).toContainText('0 etiqueta(s)');
    await cadernos.click();
    const category = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
    await expect(category.locator('ol li > button > span:first-child')).toHaveText(['Caderno 2', 'Caderno 10']);
    await expect(adesivos).toContainText('1 etiqueta(s)');
    completed = true;
    await page.evaluate(() => window.dispatchEvent(new Event('gb:manual-orders-updated')));
    await expect(cadernos).toContainText('1 etiqueta(s)');
    await expect(adesivos).toContainText('0 etiqueta(s)');
    await expect(category.locator('ol li > button > span:first-child')).toHaveText(['Caderno 10']);
    await sort.selectOption('done');
    await expect(receitas).toContainText('1 etiqueta(s)');
    await expect(cadernos).toContainText('1 etiqueta(s)');
    await expect(adesivos).toContainText('1 etiqueta(s)');
    await expect(category.locator('ol li > button > span:first-child')).toHaveText(['Caderno 2']);
    await expect(category.locator('ol li > button')).toHaveCSS('border-top-color', 'oklch(0.765 0.177 163.223)');
    await adesivos.click();
    await expect(page.getByRole('region', { name: 'Etiquetas de Adesivos' }).locator('ol li > button')).toContainText('Pedido Feito');
    const date = page.getByRole('button', { name: /^Data de envio/ });
    await date.click();
    const picker = page.getByRole('region', { name: 'Selecionar prazo de envio' });
    await expect(picker).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await picker.screenshot({ path: test.info().outputPath('prazo-' + viewport.width + '.png') });
    await picker.getByRole('button', { name: 'Amanhã', exact: true }).click();
    await expect(date).toContainText('05/12/2026');
    await expect(adesivos).toContainText('0 etiqueta(s)');
    await cadernos.click();
    await expect(category.locator('ol li > button > span:first-child')).toHaveText(['Caderno 2']);
    await expect(date).toContainText('05/12/2026');
    await page.getByLabel('Arquivo de etiquetas').selectOption({ index: 1 });
    await expect(category.locator('ol li > button')).toHaveCount(1);
    await sort.selectOption('todo');
    await expect(cadernos).toContainText('0 etiqueta(s)');
    await expect(category.locator('ol li > button')).toHaveCount(0);
    await date.click(); await picker.getByRole('button', { name: 'Limpar', exact: true }).click();
    await expect(category.locator('ol li > button > span:first-child')).toHaveText(['Caderno 10']);
    await expect(category.locator('ol li > button')).not.toHaveClass(/border-emerald/);
    await page.getByLabel('Ordenar categorias').selectOption('name-desc');
    await expect(category.locator('ol li > button > span:first-child')).toHaveText(['Caderno 10']);
    await date.click(); await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(date).toBeFocused();
  });
}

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
  await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  let state = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json(); expect(state.items).toHaveLength(0); expect(state.documents).toHaveLength(0);
  await page.getByRole('article').getByRole('button', { name: 'Visualizar arte' }).click();
  await expect(page.getByRole('dialog', { name: 'Arte do pedido manual' }).locator('canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Voltar à fila', exact: true }).click();
  await page.getByRole('article').getByRole('button', { name: 'Editar item da fila' }).click();
  await page.getByRole('button', { name: 'Selecionar elemento Texto 1', exact: true }).click();
  await expect(page.getByLabel('Texto do elemento', { exact: true })).toHaveValue('Laura');
  await page.getByLabel('Texto do elemento', { exact: true }).fill('Laura revisada');
  await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click(); await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Cadernos com foto/ })).toContainText('2 etiqueta(s)');
  await page.getByRole('button', { name: /^Cadernos com foto/ }).click();
  const queued = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' }).getByRole('button', { name: /^Caderno 2 / });
  await expect(queued).toContainText('Em revisão');
  await expect(queued).toHaveCSS('border-top-color', 'oklch(0.828 0.189 84.429)');
  await edit(page, 'Caderno 10');
  await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  // Automatic CSV and manual artwork share the same queue, batch plan and archive.
  await page.getByRole('button', { name: 'Planilha e CSV', exact: true }).click();
  await page.getByLabel('Arquivo CSV', { exact: true }).setInputFiles({ name: 'pedidos.csv', mimeType: 'text/csv', buffer: Buffer.from('pedido_plataforma,modelo,texto,barcode\n003,Kit de teste,Ana,BR2684621549924') });
  await page.getByRole('button', { name: 'Enviar todos os pedidos válidos à fila' }).click();
  await page.getByRole('button', { name: 'Revisar fila principal' }).click();
  await expect(page.getByRole('article')).toHaveCount(3);
  const saved = page.waitForEvent('download'); await page.getByRole('button', { name: 'Salvar fila em JSON' }).click();
  const queueFile = (await (await saved).path())!;
  const queueData = JSON.parse(await readFile(queueFile, 'utf8'));
  expect(queueData.items.filter(item => item.kind === 'manual')).toHaveLength(2);
  expect(queueData.items[0].manual.project).toBeTruthy(); expect(queueData.items[0].manual.pdf).toBeTruthy();
  await page.getByRole('button', { name: 'Excluir fila atual' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir fila', exact: true }).click();
  // A damaged manual payload must not leave a partially imported queue.
  const corrupt = structuredClone(queueData); corrupt.items[1].manual.manifest.sha256 = '0'.repeat(64);
  await page.getByLabel('Carregar fila JSON').setInputFiles({ name: 'corrompida.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(corrupt)) });
  await expect(page.getByRole('alert')).toContainText('incompleto ou foi alterado'); await expect(page.getByRole('article')).toHaveCount(0);
  await page.getByLabel('Carregar fila JSON').setInputFiles(queueFile); await expect(page.getByRole('article')).toHaveCount(3);
  await page.reload(); await expect(page.getByRole('article')).toHaveCount(3);
  await page.getByRole('textbox', { name: 'Nome do lote (opcional)' }).fill('Personalizados');
  await page.getByRole('button', { name: 'Processar fila', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Pedido Feito', exact: true })).toBeVisible({ timeout: 60000 });
  await page.getByRole('dialog', { name: 'Pedido Feito' }).screenshot({ path: test.info().outputPath('pedido-feito-modal.png') });
  await page.getByRole('button', { name: 'Voltar à fila', exact: true }).click();
  state = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json(); expect(state.items).toHaveLength(3); expect(state.documents).toHaveLength(2); expect(new Set(state.items.map(item => item.batchId)).size).toBe(1);
  expect(state.items.every(item => item.status === 'ready')).toBe(true);
  await page.getByText(/^Lotes anteriores/).click(); await page.locator('summary').filter({ hasText: /^Personalizados ·/ }).click();
  const zipped = page.waitForEvent('download'); await page.getByRole('button', { name: 'Baixar ZIP completo', exact: true }).click(); const zip = unzipSync(await readFile((await (await zipped).path())!));
  expect(Object.keys(zip)).toHaveLength(4); expect(Object.keys(zip)[1]).toMatch(/^Caderno 2 /); expect(Object.keys(zip)[2]).toMatch(/^Caderno 10 /);
  expect((await PDFDocument.load(zip['Lote completo.pdf'])).getPageCount()).toBe(5);
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Baixar PDF unido', exact: true }).click();
  const combined = await download; await combined.saveAs(test.info().outputPath('pedidos-manuais-unido.pdf')); expect((await PDFDocument.load(await readFile((await combined.path())!))).getPageCount()).toBe(5);
  await page.reload(); await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Cadernos com foto/ })).toContainText('0 etiqueta(s)');
  await page.getByLabel('Situação do pedido').selectOption('done');
  await expect(page.getByRole('button', { name: /Cadernos com foto.*2 etiqueta/ })).toBeEnabled();
  await page.getByRole('button', { name: /Cadernos com foto.*2 etiqueta/ }).click();
  await expect(page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' }).locator('ol').getByText(/Pedido Feito/)).toHaveCount(2);

});

test('etiqueta excluída durante a edição impede envio ao lote e tela de categorias cabe no celular', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 }); const scope = await open(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('pedidos-manuais-mobile.png'), fullPage: true });
  await edit(page, 'Caderno 2');
  const response = await request.post('/__e2e/manual/' + scope + '/library/label-categories/archive/exclude', { data: { id: 'a'.repeat(64), revision: 'b'.repeat(32), numbers: [2] } }); expect(response.ok()).toBe(true);
  await page.getByRole('button', { name: 'Salvar e exportar', exact: true }).click();
  await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click();
  await page.getByRole('button', { name: 'Processar fila', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('A etiqueta foi excluída');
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


test('etiquetas filtram e ordenam pelo prazo de postagem sem usar data de importação', async ({ page, request }) => {
  const scope = await open(page);
  await page.getByRole('button', { name: /Cadernos com foto.*[12] etiqueta/ }).click();
  const labels = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
  const titles = () => labels.locator('ol li > button > span:first-child').allTextContents();
  const sort = labels.getByLabel('Ordenar etiquetas'); await expect(sort).toBeEnabled();
  await sort.selectOption('deadline-asc'); expect(await titles()).toEqual(['Caderno 10', 'Caderno 2']);
  await expect(labels.getByRole('button', { name: /^Caderno 10 / })).toContainText('Postar até 02/12/2026');
  await sort.selectOption('deadline-desc'); expect(await titles()).toEqual(['Caderno 2', 'Caderno 10']);
  const date = page.getByRole('button', { name: /^Data de envio/ });
  await date.click();
  const picker = page.getByRole('region', { name: 'Selecionar prazo de envio' });
  await picker.getByLabel('Data inicial').fill('2026-12-02');
  await picker.getByRole('button', { name: '05/12/2026', exact: true }).click();
  await picker.getByRole('button', { name: 'Aplicar', exact: true }).click();
  await expect(date).toContainText('02/12/2026 – 05/12/2026');
  await expect(labels.locator('ol li > button')).toHaveCount(2);
  await date.click();
  await picker.getByRole('button', { name: '02/12/2026', exact: true }).click();
  await picker.getByRole('button', { name: 'Aplicar', exact: true }).click();
  await expect(labels.locator('ol li > button > span:first-child')).toHaveText(['Caderno 10']);
  await labels.getByLabel('Buscar etiquetas').fill('SKU1'); await expect(labels.getByText('Nenhuma etiqueta encontrada nesta categoria.')).toBeVisible();
  await labels.getByLabel('Buscar etiquetas').fill(''); await date.click(); await picker.getByRole('button', { name: 'Limpar', exact: true }).click();
  const result = await request.post('/__e2e/manual/' + scope + '/seed-manual-metadata', { data: { barcode: '0001234567890001', dueDay: null } }); expect(result.ok()).toBe(true);
  await page.getByRole('button', { name: 'Atualizar pedidos manuais' }).click(); await expect(sort).toBeEnabled();
  await expect(labels.getByRole('button', { name: /^Caderno 2 / })).toContainText('Prazo de postagem não identificado');
  for (const value of ['deadline-asc', 'deadline-desc']) { await sort.selectOption(value); expect(await titles()).toEqual(['Caderno 10', 'Caderno 2']); }
  await page.screenshot({ path: test.info().outputPath('prazos-etiquetas.png'), fullPage: true });
});

test('falha na correspondência avisa e não libera classificação sem verificar a planilha', async ({ page }) => {
  await page.route('**/manual-orders/lookup', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Consulta indisponível' }) }));
  await page.goto('/__e2e/manual-orders?legacy&scope=' + randomUUID()); await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Consulta indisponível');
  await expect(page.getByRole('button', { name: /Cadernos com foto/ })).toBeDisabled();
});

test('manual conserva origem informada e retoma recibo perdido sem duplicar PDF nem lote', async ({ page, request }) => {
  test.setTimeout(60000);
  const scope = await open(page);
  const routed = await request.post('/__e2e/manual/' + scope + '/seed-manual-metadata', { data: { barcode: '0001234567890001', dueDay: '2026-12-05', marketplace: 'shopee' } }); expect(routed.ok()).toBe(true);
  await page.getByRole('button', { name: 'Atualizar pedidos manuais' }).click();
  await edit(page, 'Caderno 2'); await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click();
  await expect(page.getByRole('article')).toContainText('Origem · Shopee');
  let interrupted = false;
  await page.route('**/manual-items', async route => {
    if (interrupted) return route.continue();
    interrupted = true; const response = await route.fetch(); expect(response.ok()).toBe(true); await route.abort('failed');
  });
  await page.getByRole('button', { name: 'Processar fila', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Continuar lote', exact: true })).toBeEnabled();
  const first = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json(); expect(first.items).toHaveLength(1); expect(first.documents).toHaveLength(1); expect(first.items[0].job.marketplace).toBe('shopee');
  await page.reload(); await expect(page.getByRole('article')).toContainText('Origem · Shopee');
  await page.getByRole('button', { name: 'Continuar lote', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Pedido Feito', exact: true })).toBeVisible();
  const after = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json();
  expect(after.documents).toEqual(first.documents); expect(after.items).toEqual(first.items);
});

test('ações Pedido Feito e Pedido Embalado atualizam filtros independentes e não geram arquivo', async ({ page, request }) => {
  const scope = await open(page);
  await page.getByRole('button', { name: /^Cadernos com foto/ }).click();
  const category = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
  const first = category.locator('li').filter({ hasText: 'Caderno 2' });
  await first.getByRole('checkbox').check();
  await category.getByRole('button', { name: 'Pedido Feito', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(first).toHaveCount(0);
  await page.getByLabel('Situação do pedido').selectOption('done');
  await expect(first).toContainText('Pedido Feito');
  await first.getByRole('checkbox').check();
  await category.getByRole('button', { name: 'Pedido Embalado', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await page.getByLabel('Situação do pedido').selectOption('packed');
  await expect(first).toContainText('Pedido Embalado');
  await expect(first.getByRole('button', { name: 'Pedido Embalado', exact: true })).toHaveCount(0);
  const state = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json();
  expect(state.documents).toHaveLength(0); expect(state.items).toHaveLength(0);
});

test('pedidos exclusivamente manuais geram e baixam o mesmo consolidado PDF e ZIP da fila', async ({ page, request }) => {
  test.setTimeout(90000);
  const scope = await open(page);
  await edit(page, 'Caderno 2');
  await expect(page.getByRole('button', { name: 'Salvar PDF na equipe', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Baixar PDF', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('button', { name: 'Pedidos manuais', exact: true }).click();
  await edit(page, 'Caderno 10');
  await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  await page.getByRole('textbox', { name: 'Nome do lote (opcional)' }).fill('Apenas manuais');
  await page.getByRole('button', { name: 'Processar fila', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Pedido Feito', exact: true });
  await expect(modal).toContainText('2 pedido(s) manual(is)', { timeout: 60000 });
  await expect(modal).toContainText('Apenas manuais');
  const downloadPdf = page.waitForEvent('download');
  await modal.getByRole('button', { name: 'Baixar PDF unido', exact: true }).click();
  const pdf = await PDFDocument.load(await readFile((await (await downloadPdf).path())!));
  expect(pdf.getPageCount()).toBe(4);
  const downloadZip = page.waitForEvent('download');
  await modal.getByRole('button', { name: 'Baixar ZIP completo', exact: true }).click();
  const zip = unzipSync(await readFile((await (await downloadZip).path())!));
  expect(Object.keys(zip)).toHaveLength(3);
  expect((await PDFDocument.load(zip['Lote completo.pdf'])).getPageCount()).toBe(4);
  const state = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json();
  expect(state.items).toHaveLength(2); expect(state.documents).toHaveLength(2);
  expect(new Set(state.items.map(item => item.batchId)).size).toBe(1);
  expect(state.items.every(item => item.status === 'ready')).toBe(true);
});

test('falha ao consolidar é informada e o lote manual pode ser recuperado sem PDFs duplicados', async ({ page, request }) => {
  test.setTimeout(90000);
  const scope = await open(page); await edit(page, 'Caderno 2');
  await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click();
  await page.getByRole('textbox', { name: 'Nome do lote (opcional)' }).fill('Recuperar manual');
  const pattern = '**/library/batches/*/archive';
  await page.route(pattern, route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Consolidado indisponível' }) }));
  await page.getByRole('button', { name: 'Processar fila', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('consolidação pendente', { timeout: 60000 });
  await expect(page.getByRole('dialog', { name: 'Pedido Feito', exact: true })).toHaveCount(0);
  const before = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json();
  expect(before.items).toHaveLength(1);
  await page.unroute(pattern);
  await page.getByText(/^Lotes anteriores/).click();
  await page.locator('summary').filter({ hasText: /^Recuperar manual ·/ }).click();
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar PDF unido', exact: true }).click();
  expect((await PDFDocument.load(await readFile((await (await event).path())!))).getPageCount()).toBe(2);
  const after = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json();
  expect(after.items).toEqual(before.items); expect(after.documents).toEqual(before.documents);
});

test('pedido composto abre quatro páginas, protege o mínimo e gera o PDF consolidado completo', async ({ page, request }) => {
  test.setTimeout(90000);
  const scope = await open(page);
  expect((await request.post('/__e2e/manual/' + scope + '/seed-label-products', { data: { number: 2, quantities: [1, 1] } })).ok()).toBe(true);
  await page.getByRole('button', { name: 'Atualizar pedidos manuais' }).click();
  await page.getByRole('button', { name: /^Cadernos com foto/ }).click();
  const label = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' }).getByRole('button', { name: /^Caderno 2 / });
  await expect(label).toContainText('Pedido Composto: 2 Pedidos');
  await label.click();
  const preview = page.getByRole('dialog', { name: 'Prévia da etiqueta' });
  await expect(preview).toContainText('Pedido Composto: 2 Pedidos');
  await preview.getByRole('button', { name: 'Editar pedido', exact: true }).click();
  const pages = page.getByLabel('Página do editor livre');
  const stations = page.getByLabel('Pedido do editor livre');
  await expect(stations.locator('option')).toHaveCount(2);
  await expect(pages.locator('option')).toHaveText(['1 · Capa', '2 · Contracapa']);
  await page.getByRole('button', { name: 'Opções da página e camadas' }).click();
  await expect(page.getByRole('menuitem', { name: 'Excluir página' })).toBeDisabled();
  await page.keyboard.press('Escape');
  const short = await PDFDocument.create(); short.addPage([595, 842]);
  await page.getByLabel('Abrir PDF no editor livre').setInputFiles({ name: 'incompleto.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await short.save()) });
  await expect(page.getByRole('alert')).toContainText('mínimo 2 páginas');
  await expect(pages.locator('option')).toHaveCount(2);
  await stations.selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Adicionar texto', exact: true }).click();
  await page.getByLabel('Texto do elemento', { exact: true }).fill('Segunda unidade');
  await stations.selectOption({ index: 0 });
  await expect(page.getByRole('button', { name: 'Selecionar elemento Texto 1', exact: true })).toHaveCount(0);
  await stations.selectOption({ index: 1 });
  await expect(page.getByLabel('Texto do elemento', { exact: true })).toHaveValue('Segunda unidade');
  await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click();
  await expect(page.getByRole('article')).toContainText('Pedido Composto: 2 Pedidos');
  await page.getByRole('article').getByRole('button', { name: 'Editar item da fila' }).click();
  await expect(pages.locator('option')).toHaveCount(2);
  await stations.selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Selecionar elemento Texto 1', exact: true }).click();
  await expect(page.getByLabel('Texto do elemento', { exact: true })).toHaveValue('Segunda unidade');
  await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('button', { name: 'Processar fila', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Pedido Feito', exact: true });
  await expect(modal).toBeVisible({ timeout: 60000 });
  const event = page.waitForEvent('download');
  await modal.getByRole('button', { name: 'Baixar PDF unido', exact: true }).click();
  const downloaded = await PDFDocument.load(await readFile((await (await event).path())!));
  expect(downloaded.getPageCount()).toBe(4);
  const state = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json();
  expect(state.items).toHaveLength(1); expect(state.items[0].manualPageCount).toBe(4);
});

test('quantidade de uma única linha é respeitada e rascunho antigo ganha páginas sem perder arte', async ({ page, request }) => {
  test.setTimeout(90000);
  const scope = await open(page);
  await edit(page, 'Caderno 2');
  await page.getByRole('button', { name: 'Adicionar texto', exact: true }).click();
  await page.getByLabel('Texto do elemento', { exact: true }).fill('Arte existente');
  await page.getByRole('button', { name: 'Voltar às categorias' }).click();
  expect((await request.post('/__e2e/manual/' + scope + '/seed-label-products', { data: { number: 2, quantities: [3] } })).ok()).toBe(true);
  await page.getByRole('button', { name: 'Atualizar pedidos manuais' }).click();
  await edit(page, 'Caderno 2');
  await expect(page.getByLabel('Pedido do editor livre').locator('option')).toHaveCount(3);
  await expect(page.getByLabel('Página do editor livre').locator('option')).toHaveCount(2);
  await expect(page.getByText('Rascunho recuperado:', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Selecionar elemento Texto 1', exact: true }).click();
  await expect(page.getByLabel('Texto do elemento', { exact: true })).toHaveValue('Arte existente');
  const data = JSON.parse(strFromU8((await project(page))['project.json']));
  expect(data.pages).toHaveLength(6);
  expect(data.pages.every(page => page.layers.filter(layer => layer.type === 'barcode' && layer.locked).length === 2)).toBe(true);
});

test('fila JSON antiga com PDF curto é bloqueada antes de criar lote e permite corrigir a arte', async ({ page, request }) => {
  test.setTimeout(90000);
  const scope = await open(page);
  await edit(page, 'Caderno 2');
  await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Salvar fila em JSON' }).click();
  const saved = JSON.parse(await readFile((await (await event).path())!, 'utf8'));
  delete saved.items[0].manual.manifest.manualLabel.unitCount;
  await page.getByRole('button', { name: 'Excluir fila atual' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir fila', exact: true }).click();
  expect((await request.post('/__e2e/manual/' + scope + '/seed-label-products', { data: { number: 2, quantities: [2] } })).ok()).toBe(true);
  await page.getByLabel('Carregar fila JSON').setInputFiles({ name: 'legado.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)) });
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('button', { name: 'Processar fila', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('mínimo 4 páginas');
  const state = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json();
  expect(state.items).toHaveLength(0); expect(state.documents).toHaveLength(0);
  await page.getByRole('article').getByRole('button', { name: 'Editar item da fila' }).click();
  await expect(page.getByLabel('Pedido do editor livre').locator('option')).toHaveCount(2);
  await expect(page.getByLabel('Página do editor livre').locator('option')).toHaveCount(2);
  await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click();
  await expect(page.getByRole('article')).toContainText('Pedido Composto: 2 Pedidos');
});

test('seleção da categoria abre estações independentes por etiqueta e unidade e adiciona uma fila única', async ({ page, request }) => {
  test.setTimeout(90000);
  const scope = await open(page);
  expect((await request.post('/__e2e/manual/' + scope + '/seed-label-products', { data: { number: 2, quantities: [2] } })).ok()).toBe(true);
  await page.getByRole('button', { name: 'Atualizar pedidos manuais' }).click();
  await page.getByRole('button', { name: /^Cadernos com foto/ }).click();
  const category = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
  await category.getByRole('checkbox', { name: /Selecionar todas as etiquetas/ }).check();
  await expect(category.getByRole('checkbox', { checked: true })).toHaveCount(3);
  await expect(category.locator('ol').getByRole('button', { name: 'Pedido Feito', exact: true })).toHaveCount(0);
  await category.getByRole('button', { name: 'Editar selecionados' }).click();
  const orders = page.getByLabel('Pedido do editor livre');
  const pages = page.getByLabel('Página do editor livre');
  await expect(orders.locator('option')).toHaveCount(3);
  await expect(orders.locator('option').nth(0)).toContainText('0001234567890001');
  await expect(orders.locator('option').nth(1)).toContainText('0001234567890001');
  await expect(orders.locator('option').nth(2)).toContainText('0001234567890000');
  await expect(pages.locator('option')).toHaveText(['1 · Capa', '2 · Contracapa']);
  await pages.selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Adicionar texto', exact: true }).click();
  await page.getByLabel('Texto do elemento', { exact: true }).fill('Unidade 1 / contracapa');
  await orders.selectOption({ index: 2 });
  await expect(page.getByRole('button', { name: /Selecionar elemento Rastreio 0001234567890000/ })).toHaveCount(2);
  await expect(page.getByRole('button', { name: /Selecionar elemento Rastreio 0001234567890001/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Adicionar texto', exact: true }).click();
  await page.getByLabel('Texto do elemento', { exact: true }).fill('Outro rastreio');
  await orders.selectOption({ index: 0 });
  await expect(pages.locator('option:checked')).toHaveText('2 · Contracapa');
  await expect(page.getByLabel('Texto do elemento', { exact: true })).toHaveValue('Unidade 1 / contracapa');
  await page.getByRole('button', { name: 'Adicionar à fila principal', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.getByRole('article').filter({ hasText: '0001234567890001' })).toContainText('4 páginas');
  await expect(page.getByRole('article').filter({ hasText: '0001234567890000' })).toContainText('2 páginas');
  await page.getByRole('button', { name: 'Processar fila', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Pedido Feito', exact: true })).toBeVisible({ timeout: 60000 });
  const state = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json();
  expect(state.items).toHaveLength(2); expect(new Set(state.items.map(item => item.batchId)).size).toBe(1);
  expect(state.items.map(item => item.manualPageCount).sort()).toEqual([2, 4]);
});

test('imprimir seleção envia uma etiqueta por rastreio e só conclui com recibo do agente', async ({ page, request }) => {
  test.setTimeout(90000);
  const scope = await open(page);
  const root = '/__e2e/manual/' + scope;
  expect((await request.post(root + '/seed-label-products', { data: { number: 2, quantities: [2] } })).ok()).toBe(true);
  await page.getByRole('button', { name: 'Atualizar pedidos manuais' }).click();
  await page.getByRole('button', { name: /^Cadernos com foto/ }).click();
  const category = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
  await category.getByRole('checkbox', { name: /Selecionar todas as etiquetas/ }).check();
  await category.getByRole('button', { name: 'Imprimir etiquetas selecionadas' }).click();
  const dialog = page.getByRole('dialog', { name: 'Imprimir etiquetas selecionadas' });
  await dialog.getByLabel('Estação de impressão').selectOption({ label: 'Embalagem teste' });
  await dialog.getByLabel('Impressora de etiquetas').selectOption({ label: 'Térmica teste' });
  const print = dialog.getByRole('button', { name: 'Imprimir 2 etiqueta(s)' });
  await expect(print).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /Conferi todos os itens/ }).check();
  await print.click();
  await expect(dialog).toHaveCount(0);
  let state = await (await request.get(root + '/print-state')).json();
  expect(state.jobs).toHaveLength(2);
  expect(state.jobs.map(job => job.itemCount).sort()).toEqual([1, 2]);
  expect(state.orders.every(order => !order.packedDay && !order.shippedDay)).toBe(true);
  expect((await request.post(root + '/finish-print', { data: { outcome: 'accepted' } })).ok()).toBe(true);
  expect((await request.post(root + '/finish-print', { data: { outcome: 'failed' } })).ok()).toBe(true);
  state = await (await request.get(root + '/print-state')).json();
  expect(state.orders.filter(order => order.packedDay && order.shippedDay)).toHaveLength(1);
  await expect(page.getByRole('region', { name: 'Impressões de etiquetas' })).toContainText('Pedido embalado e enviado');
  await expect(page.getByRole('region', { name: 'Impressões de etiquetas' })).toContainText('Falha de impressão');
  await page.getByLabel('Situação do pedido').selectOption('packed');
  await expect(category.locator('ol li')).toHaveCount(1);
  const before = state.orders.find(order => order.packedDay);
  await category.getByRole('checkbox', { name: /Selecionar todas as etiquetas/ }).check();
  await expect(category.getByRole('button', { name: 'Editar selecionados' })).toBeDisabled();
  await expect(category.getByRole('button', { name: 'Pedido Embalado', exact: true })).toBeDisabled();
  await category.getByRole('button', { name: 'Imprimir etiquetas selecionadas' }).click();
  await expect(dialog.getByText(/reimpressão\(ões\) de pedido/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Imprimir 1 etiqueta(s)' })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /Confirmo a reimpressão/ }).check();
  await dialog.getByRole('button', { name: 'Imprimir 1 etiqueta(s)' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Impressões de etiquetas' })).toContainText('Aguardando impressão');
  state = await (await request.get(root + '/print-state')).json();
  expect(state.jobs).toHaveLength(3);
  expect(state.jobs.filter(job => job.reprint)).toHaveLength(1);
  expect((await request.post(root + '/finish-print', { data: { outcome: 'accepted' } })).ok()).toBe(true);
  state = await (await request.get(root + '/print-state')).json();
  const after = state.orders.find(order => order.barcode === before.barcode);
  expect(after.packedDay).toEqual(before.packedDay);
  expect(after.shippedDay).toEqual(before.shippedDay);
  expect(after.producedAt).toEqual(before.producedAt);
  await expect(page.getByRole('region', { name: 'Impressões de etiquetas' })).not.toContainText('Aguardando impressão');
});

test('ações de seleção marcam toda a categoria sem gerar documentos', async ({ page, request }) => {
  const scope = await open(page);
  await page.getByRole('button', { name: /^Cadernos com foto/ }).click();
  const category = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
  await category.getByRole('checkbox', { name: /Selecionar todas as etiquetas/ }).check();
  await category.getByRole('button', { name: 'Pedido Feito', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(category.locator('ol li')).toHaveCount(0);
  await page.getByLabel('Situação do pedido').selectOption('done');
  await expect(category.locator('ol li')).toHaveCount(2);
  await category.getByRole('checkbox', { name: /Selecionar todas as etiquetas/ }).check();
  await category.getByRole('button', { name: 'Pedido Embalado', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await page.getByLabel('Situação do pedido').selectOption('packed');
  await expect(category.locator('ol li')).toHaveCount(2);
  const state = await (await request.get('/__e2e/manual/' + scope + '/inspect')).json();
  expect(state.documents).toHaveLength(0); expect(state.items).toHaveLength(0);
});

test('observação desaparece com recibo real do checkout, sem recarregar e sem perder outras observações', async ({ page, request }) => {
  const scope = randomUUID(), root = '/__e2e/manual/' + scope, barcode = '0001234567890000';
  await page.goto('/__e2e/manual-orders?legacy&scope=' + scope);
  await page.getByRole('button', { name: 'Planilha e CSV', exact: true }).click();
  await page.getByLabel('Arquivo CSV').setInputFiles({
    name: 'pedidos.csv', mimeType: 'text/csv',
    buffer: Buffer.from('pedido_plataforma,barcode,modelo,nome,prazo_de_postagem\nOBS1,' + barcode + ',Kit de teste,Ana,29/12/2026\nOBS2,0001234567890001,Kit de teste,Maria,29/12/2026'),
  });
  await page.getByRole('button', { name: 'Visualizar planilha importada' }).click();
  const table = page.getByRole('dialog', { name: 'Planilha dos pedidos importados' });
  for (const reference of ['OBS1', 'OBS2']) {
    await table.getByTestId('import-review-order').filter({ hasText: reference }).getByRole('button', { name: 'Adicionar observação' }).click();
    await table.getByLabel('Observação do pedido').fill('Aguardar conferência');
    await table.getByRole('button', { name: 'Salvar observação' }).click();
  }
  await table.getByRole('button', { name: 'Fechar', exact: true }).click();
  await page.getByRole('button', { name: 'Pedidos em Observação', exact: true }).click();
  const rows = page.getByRole('row').filter({ has: page.getByRole('rowheader') });
  await expect(rows).toHaveCount(2);
  const station = (await (await request.get(root + '/print-stations')).json())[0];
  const scan = await request.post(root + '/library/checkout/scan', { data: { code: barcode, stationId: station.id, printer: 'Térmica teste', requestId: randomUUID() } });
  expect(scan.ok()).toBe(true);
  const session = await scan.json();
  const queued = await request.post(root + '/library/checkout/print', { data: { id: session.id, requestId: randomUUID(), label: session.labels[0] } });
  expect(queued.ok()).toBe(true);
  await expect(rows).toHaveCount(2); // Await receipt, not merely queued.
  expect((await request.post(root + '/finish-print', { data: { outcome: 'accepted' } })).ok()).toBe(true);
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole('rowheader')).toHaveText('OBS2');
  await page.reload();
  await page.getByRole('button', { name: 'Pedidos em Observação', exact: true }).click();
  await expect(page.getByRole('rowheader')).toHaveText('OBS2');
});

test('observações do mesmo rastreio abrem uma edição composta e geram um item de fila', async ({page, request}) => {
  test.setTimeout(90000);
  const scope = randomUUID(), root = '/__e2e/manual/' + scope, barcode = '0001234567890000';
  expect((await request.post(root + '/seed-label-products', {data:{number:1,quantities:[2]}})).ok()).toBe(true);
  await page.goto('/__e2e/manual-orders?legacy&scope=' + scope);
  await page.getByRole('button', {name:'Planilha e CSV', exact:true}).click();
  await page.getByLabel('Arquivo CSV').setInputFiles({name:'composto.csv',mimeType:'text/csv',
    buffer:Buffer.from('pedido_plataforma,barcode,modelo,nome,prazo_de_postagem\nOBS1,'+barcode+',Kit de teste,Ana,29/12/2026\nOBS1,'+barcode+',Kit de teste,Maria,29/12/2026')});
  await page.getByRole('button',{name:'Visualizar planilha importada'}).click();
  const table = page.getByRole('dialog',{name:'Planilha dos pedidos importados'});
  for(const name of ['Ana','Maria']){
    await table.getByTestId('import-review-order').filter({has:page.getByRole('cell',{name,exact:true})}).getByRole('button',{name:'Adicionar observação'}).click();
    await table.getByLabel('Observação do pedido').fill('Frase extra '+name);
    await table.getByRole('button',{name:'Salvar observação'}).click();
  }
  await table.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.getByRole('button',{name:'Pedidos em Observação',exact:true}).click();
  const send=page.getByRole('button',{name:'Mandar para edição livre'});
  await expect(send).toHaveCount(1);
  await expect(page.getByText('2 unidades em observação')).toBeVisible();
  await send.click();
  await expect(page.getByLabel('Pedido do editor livre').locator('option')).toHaveCount(2);
  await expect(page.getByText('Frase extra Ana',{exact:true})).toBeVisible();
  await expect(page.getByText('Frase extra Maria',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Adicionar à fila principal',exact:true}).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('article')).toContainText('4 páginas');
  await page.getByRole('button',{name:'Pedidos em Observação',exact:true}).click();
  await expect(page.getByText('Nenhum pedido em observação.')).toBeVisible();
});

test('limpar CSV remove somente os dados de produção da importação e mantém a etiqueta original', async ({page, request}) => {
  const scope=randomUUID(), root='/__e2e/manual/'+scope, barcode='0001234567890000';
  await page.goto('/__e2e/manual-orders?legacy&scope='+scope);
  await page.getByRole('button',{name:'Planilha e CSV',exact:true}).click();
  await page.getByLabel('Arquivo CSV').setInputFiles({name:'limpar.csv',mimeType:'text/csv',
    buffer:Buffer.from('pedido_plataforma,barcode,modelo,nome,prazo_de_postagem\nLIMPAR,'+barcode+',Kit de teste,Ana,29/12/2026')});
  await expect(page.getByText('1 pedido(s) sincronizado(s) com o painel de produção.')).toBeVisible();
  await page.getByRole('button',{name:'Limpar importação CSV'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'Limpar importação',exact:true}).click();
  await expect(page.getByRole('button',{name:'Visualizar planilha importada'})).toHaveCount(0);
  await expect.poll(async()=>{const state=await(await request.get(root+'/print-state')).json();return state.orders.find((order:any)=>order.barcode===barcode)?.imported;}).toBe(false);
  const status=await(await request.post(root+'/library/manual-orders/lookup',{data:{barcodes:[barcode]}})).json();
  expect(status.orders[barcode].inWorksheet).toBe(false);
  await page.reload();
  await page.getByRole('button',{name:'Planilha e CSV',exact:true}).click();
  await expect(page.getByRole('button',{name:'Visualizar planilha importada'})).toHaveCount(0);
});


test('pedidos feitos permitem seleção mista de primeira impressão e reimpressão com confirmação explícita', async ({ page, request }) => {
  const scope = await open(page), root = '/__e2e/manual/' + scope;
  expect((await request.post(root + '/seed-label-products', { data: { number: 2, quantities: [2] } })).ok()).toBe(true);
  await page.getByRole('button', { name: 'Atualizar pedidos manuais' }).click();
  await page.getByRole('button', { name: /^Cadernos com foto/ }).click();
  const category = page.getByRole('region', { name: 'Etiquetas de Cadernos com foto' });
  await category.getByRole('checkbox', { name: /Selecionar todas as etiquetas/ }).check();
  await category.getByRole('button', { name: 'Pedido Feito', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(category.locator('ol li')).toHaveCount(0);
  await page.getByLabel('Situação do pedido').selectOption('done');
  await expect(category.locator('ol li')).toHaveCount(2);
  await category.locator('ol li').getByRole('checkbox').first().check();
  await category.getByRole('button', { name: 'Pedido Embalado', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(category.locator('ol li').filter({ hasText: 'Pedido Embalado ·' })).toHaveCount(1);
  await category.getByRole('checkbox', { name: /Selecionar todas as etiquetas/ }).check();
  await expect(category.getByRole('button', { name: 'Editar selecionados' })).toBeDisabled();
  await expect(category.getByRole('button', { name: 'Imprimir etiquetas selecionadas' })).toBeEnabled();
  await category.getByRole('button', { name: 'Imprimir etiquetas selecionadas' }).click();
  const dialog = page.getByRole('dialog', { name: 'Imprimir etiquetas selecionadas' });
  await expect(dialog.getByText(/1 nova\(s\) impressão/)).toBeVisible();
  await expect(dialog.getByText(/1 reimpressão/)).toBeVisible();
  await dialog.getByLabel('Estação de impressão').selectOption({ label: 'Embalagem teste' });
  await dialog.getByLabel('Impressora de etiquetas').selectOption({ label: 'Térmica teste' });
  await dialog.getByRole('checkbox', { name: /Confirmo a reimpressão/ }).check();
  await dialog.getByRole('button', { name: 'Imprimir 2 etiqueta(s)' }).click();
  await expect(dialog).toHaveCount(0);
  let state = await (await request.get(root + '/print-state')).json();
  expect(state.jobs).toHaveLength(2);
  expect(state.jobs.map(job => job.reprint).sort()).toEqual([false, true]);
  expect(state.jobs.map(job => job.itemCount).sort()).toEqual([1, 2]);
  const before = state.orders.find(order => order.packedDay);
  for (let index = 0; index < 2; index++) expect((await request.post(root + '/finish-print', { data: { outcome: 'accepted' } })).ok()).toBe(true);
  state = await (await request.get(root + '/print-state')).json();
  expect(state.orders.filter(order => order.packedDay)).toHaveLength(2);
  expect(state.orders.find(order => order.barcode === before.barcode).producedAt).toEqual(before.producedAt);
});
