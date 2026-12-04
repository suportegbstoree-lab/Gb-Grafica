import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { PDFDocument } from 'pdf-lib';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const sheet = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
async function exportedProject(page: Page) {
  await page.getByRole('button', { name: 'Salvar e exportar', exact: true }).click();
  const download = page.waitForEvent('download'); await sheet(page, 'Salvar e exportar').getByRole('button', { name: 'Salvar projeto editável', exact: true }).click();
  const bytes = await readFile((await (await download).path())!);
  await sheet(page, 'Salvar e exportar').getByRole('button', { name: 'Voltar à página', exact: true }).click();
  return JSON.parse(strFromU8(unzipSync(bytes)['project.json']));
}
async function pinch(page: Page, selector: string) {
  const canvas = page.locator(selector); await canvas.scrollIntoViewIfNeeded(); const box = (await canvas.boundingBox())!;
  const mid = { x: box.x + box.width / 2, y: Math.max(180, Math.min(600, box.y + box.height / 2)) };
  const cdp = await page.context().newCDPSession(page);
  const points = (d: number) => [{ x: mid.x - d, y: mid.y, id: 1 }, { x: mid.x + d, y: mid.y, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(35) });
  for (const d of [40, 45, 55, 65, 75]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(d) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await cdp.detach();
}

test('editor livre no celular edita e salva por painéis; pinça amplia sem alterar a arte', async ({ page }) => {
  await page.goto('/__e2e/free-pdf?owner=' + randomUUID()); await expect(page.getByTestId('free-pdf-canvas')).toBeVisible();
  const canvas = (await page.getByTestId('free-pdf-canvas').boundingBox())!; expect(canvas.y).toBeLessThan(400);
  await expect(page.getByLabel('Nome do trabalho', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Adicionar elemento', exact: true }).click();
  await sheet(page, 'Adicionar elemento').getByRole('button', { name: 'Adicionar texto', exact: true }).click();
  await sheet(page, 'Editar elemento').getByLabel('Texto do elemento', { exact: true }).fill('Ana no celular');
  await page.setViewportSize({ width: 390, height: 480 });
  const editing = sheet(page, 'Editar elemento'); expect((await editing.boundingBox())!.y + (await editing.boundingBox())!.height).toBeLessThanOrEqual(481);
  await expect(editing.getByRole('button', { name: 'Voltar à página', exact: true })).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await sheet(page, 'Editar elemento').getByRole('button', { name: 'Negrito', exact: true }).click();
  await editing.screenshot({ path: test.info().outputPath('painel-elemento-celular.png') });
  await sheet(page, 'Editar elemento').getByRole('button', { name: 'Voltar à página', exact: true }).click();
  const before = await exportedProject(page);
  const zoom = page.getByLabel('Zoom do editor livre', { exact: true }), initial = Number((await zoom.textContent())!.replace('%', ''));
  await pinch(page, '[data-testid=free-pdf-canvas]'); await expect.poll(async () => Number((await zoom.textContent())!.replace('%', ''))).toBeGreaterThan(initial);
  expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);
  expect(await exportedProject(page)).toEqual(before);
  await page.getByRole('button', { name: 'Ver camadas', exact: true }).click();
  await sheet(page, 'Camadas do trabalho').getByRole('button', { name: 'Selecionar elemento Texto 1', exact: true }).click();
  await expect(sheet(page, 'Editar elemento').getByLabel('Texto do elemento', { exact: true })).toHaveValue('Ana no celular');
  await sheet(page, 'Editar elemento').getByRole('button', { name: 'Voltar à página', exact: true }).click();
  await page.setViewportSize({ width: 844, height: 390 }); await expect(page.getByRole('button', { name: 'Adicionar elemento', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(844);
  expect((await page.locator('.free-pdf-stage').boundingBox())!.width).toBeGreaterThan(780);
  await page.setViewportSize({ width: 320, height: 740 }); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByTestId('free-pdf-canvas').scrollIntoViewIfNeeded(); await page.screenshot({ path: test.info().outputPath('editor-livre-celular.png') });
});

test('edição simples alterna pedido/prévia/fila e preserva o pedido ao recarregar', async ({ page }) => {
  await page.goto('/__e2e/staff-pdf?batches&resume');
  await page.getByLabel('Base PDF da equipe').selectOption('a'.repeat(32));
  await page.getByLabel('Texto principal', { exact: true }).fill('Bia');
  await page.getByRole('tab', { name: 'Prévia', exact: true }).click();
  await expect(page.getByLabel('Prévia do PDF interno', { exact: true })).toBeVisible();
  const zoom = page.getByRole('meter', { name: 'Zoom atual' }), initial = Number(await zoom.getAttribute('aria-valuenow'));
  await pinch(page, 'canvas[aria-label="Prévia do PDF interno"]'); await expect.poll(async () => Number(await zoom.getAttribute('aria-valuenow'))).toBeGreaterThan(initial);
  await page.getByRole('button', { name: 'Adicionar à fila', exact: true }).click();
  await expect(page.getByRole('tab', { name: /^Fila/ })).toHaveAttribute('aria-selected', 'true'); await expect(page.getByRole('article')).toContainText('Bia');
  const saved = page.waitForEvent('download'); await page.getByRole('button', { name: 'Salvar fila em JSON' }).click();
  const data = JSON.parse(await readFile((await (await saved).path())!, 'utf8')); expect(data.items[0].job.lines[0].text).toBe('Bia');
  await page.reload(); await page.getByRole('tab', { name: /^Fila/ }).click(); await expect(page.getByRole('article')).toContainText('Bia');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('molde usa ajustes e prévia com salvamento acessível no celular', async ({ page }) => {
  await page.goto('/__e2e/staff-pdf'); await page.getByLabel('Área de PDFs').selectOption('library');
  await page.getByText('Sem categoria', { exact: true }).click(); await page.getByRole('button', { name: 'Editar Kit de teste.pdf', exact: true }).click();
  const dialog = sheet(page, 'Editor de molde PDF'); await expect(dialog.getByLabel('Nome do molde')).toBeVisible();
  await dialog.getByLabel('Molde pos_x', { exact: true }).fill('-1');
  await dialog.getByRole('tab', { name: 'Prévia', exact: true }).click(); await expect(dialog.getByLabel('Prévia do PDF interno')).toBeVisible();
  await dialog.getByRole('button', { name: 'Salvar molde', exact: true }).click(); await expect(dialog.getByRole('alert')).toContainText('Geometria inválida');
  await dialog.getByRole('tab', { name: 'Ajustes', exact: true }).click(); await dialog.getByLabel('Molde pos_x', { exact: true }).fill('200');
  await dialog.getByRole('tab', { name: 'Prévia', exact: true }).click();
  await dialog.getByRole('button', { name: 'Salvar molde', exact: true }).click(); await expect(dialog).toHaveCount(0);
});

test('menu recolhido libera o conteúdo e abre seções sem deixar campos pequenos', async ({ page }) => {
  await page.goto('/__e2e/admin'); await expect(page.getByRole('button', { name: 'Abrir menu', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Seções administrativas' })).toBeHidden();
  await page.getByRole('button', { name: 'Abrir menu', exact: true }).click(); await page.getByRole('button', { name: 'Funcionários', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Abrir menu', exact: true })).toBeVisible();
  const name = page.getByLabel('Nome do funcionário', { exact: true }); await expect(name).toBeVisible();
  expect(await name.evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(16);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByRole('button', { name: 'Abrir menu', exact: true }).click(); await page.getByRole('button', { name: 'Usar menu organizado', exact: true }).click();
  await page.getByRole('button', { name: 'Produtos', exact: true }).click(); await page.getByRole('button', { name: 'Tipos de variação', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tipos de variação', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});


test('foto no celular aceita recorte por toque e exporta o trabalho com a imagem original preservada', async ({ page }) => {
  await page.goto('/__e2e/free-pdf?owner=' + randomUUID()); await expect(page.getByTestId('free-pdf-canvas')).toBeVisible();
  const data = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 256; const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 256, 256); ctx.fillStyle = '#0000ff'; ctx.fillRect(256, 0, 256, 256); return canvas.toDataURL().split(',')[1]; });
  await page.getByRole('button', { name: 'Adicionar elemento', exact: true }).click();
  const choosing = page.waitForEvent('filechooser'); await sheet(page, 'Adicionar elemento').getByRole('button', { name: 'Adicionar imagem', exact: true }).click();
  await (await choosing).setFiles({ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') });
  await sheet(page, 'Editar elemento').getByRole('button', { name: 'Recortar', exact: true }).click();
  const crop = sheet(page, 'Recortar imagem'), area = crop.getByTestId('free-pdf-crop'); await expect(area).toBeVisible();
  const box = (await area.boundingBox())!, cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width * .05, y: box.y + box.height * .1, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + box.width * .7, y: box.y + box.height * .9, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await cdp.detach();
  expect(Number(await crop.getByLabel('Largura do recorte (%)', { exact: true }).inputValue())).toBeCloseTo(65, 0);
  await crop.getByRole('button', { name: 'Aplicar recorte', exact: true }).click();
  await sheet(page, 'Editar elemento').getByRole('button', { name: 'Voltar à página', exact: true }).click();
  const project = await exportedProject(page), picture = project.pages[0].layers.find(layer => layer.type === 'image');
  expect(picture.crop.width).toBeCloseTo(.65, 2); expect(project.assets[0].width).toBe(512); expect(project.assets[0].height).toBe(256);
  await page.getByRole('button', { name: 'Salvar e exportar', exact: true }).click();
  const download = page.waitForEvent('download'); await sheet(page, 'Salvar e exportar').getByRole('button', { name: 'Baixar PDF', exact: true }).click();
  const bytes = await readFile((await (await download).path())!); expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
});
