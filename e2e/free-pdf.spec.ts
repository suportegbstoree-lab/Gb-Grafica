import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { unzipSync, strFromU8 } from 'fflate';
async function open(page: Page) {
  await page.goto('/__e2e/free-pdf?owner=' + randomUUID()); await expect(page.getByTestId('free-pdf-canvas')).toBeVisible();
  const mobile = page.viewportSize()!.width < 768;
  if (mobile) await page.getByRole('button', { name: 'Configurar página e trabalho', exact: true }).click();
  await page.getByRole('button', { name: 'Novo em branco', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  if (mobile) await page.getByRole('button', { name: 'Voltar à página', exact: true }).click();
}
async function image(page: Page, name = 'foto.png') {
  const base64 = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 128; const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 128, 128); ctx.fillStyle = '#0000ff'; ctx.fillRect(128, 0, 128, 128); return canvas.toDataURL('image/png').split(',')[1]; });
  return { name, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
}
async function dimensions(page: Page, width: string, height: string) {
  await page.getByText('Página e fundo', { exact: true }).click(); await page.getByLabel('Largura da página (mm)', { exact: true }).fill(width); await page.getByLabel('Altura da página (mm)', { exact: true }).fill(height); await page.getByRole('button', { name: 'Aplicar tamanho', exact: true }).click();
}
async function projectBytes(page: Page) { const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Salvar projeto editável', exact: true }).click(); return readFile((await (await download).path())!); }

test('cria sem base ou molde, mantém formatação, salva rascunho e exporta PDF com dimensões físicas e duas páginas', async ({ page }) => {
  await open(page); await dimensions(page, '100', '150');
  await page.getByRole('button', { name: 'Adicionar texto', exact: true }).click();
  await page.getByLabel('Texto do elemento', { exact: true }).fill('Laura\nCaderneta de Saúde');
  await page.getByRole('button', { name: 'Negrito', exact: true }).click();
  await page.getByRole('button', { name: 'Efeitos', exact: true }).click(); await page.getByLabel('Contorno', { exact: true }).check(); await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Negrito', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.reload(); await expect(page.getByRole('button', { name: 'Adicionar texto', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Selecionar elemento Texto 1', exact: true }).click();
  await expect(page.getByLabel('Texto do elemento', { exact: true })).toHaveValue('Laura\nCaderneta de Saúde');
  await page.getByRole('button', { name: 'Opções da página e camadas', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Duplicar página', exact: true }).click();
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Baixar PDF', exact: true }).click();
  const file = await download; const output = test.info().outputPath('editor-livre.pdf'); await file.saveAs(output);
  const pdf = await PDFDocument.load(await readFile(output)); expect(pdf.getPageCount()).toBe(2);
  expect(pdf.getPage(0).getWidth()).toBeCloseTo(100 * 72 / 25.4, 3); expect(pdf.getPage(0).getHeight()).toBeCloseTo(150 * 72 / 25.4, 3);
  await page.getByRole('button', { name: 'Salvar PDF na equipe', exact: true }).click(); await expect(page.getByText(/PDF salvo na biblioteca da equipe/)).toBeVisible();
});

test('imagem é recortada sem perder original, restaura, redimensiona por arraste e suporta desfazer', async ({ page }) => {
  await open(page); await dimensions(page, '100', '150');
  await page.getByLabel('Adicionar imagens ao editor livre', { exact: true }).setInputFiles(await image(page));
  await expect(page.getByRole('button', { name: 'Recortar', exact: true })).toBeVisible();
  const width = Number(await page.getByLabel('Largura do elemento (mm)', { exact: true }).inputValue());
  await page.getByRole('button', { name: 'Recortar', exact: true }).click(); const modal = page.getByRole('dialog', { name: 'Recortar imagem' });
  await modal.getByLabel('Largura do recorte (%)', { exact: true }).fill('50'); await modal.getByLabel('Esquerda (%)', { exact: true }).fill('50'); await modal.getByRole('button', { name: 'Aplicar recorte', exact: true }).click();
  expect(Number(await page.getByLabel('Largura do elemento (mm)', { exact: true }).inputValue())).toBeCloseTo(Number(await page.getByLabel('Altura do elemento (mm)', { exact: true }).inputValue()), 1);
  const cropFile = await projectBytes(page), data = JSON.parse(strFromU8(unzipSync(cropFile)['project.json']));
  expect(data.pages[0].layers[0].crop).toEqual({ x: .5, y: 0, width: .5, height: 1 }); expect(data.assets[0].width).toBe(256); expect(data.assets[0].height).toBe(128);
  await page.getByRole('button', { name: 'Restaurar recorte', exact: true }).click();
  const height = Number(await page.getByLabel('Altura do elemento (mm)', { exact: true }).inputValue()); expect(width / height).toBeCloseTo(2, 1);
  const canvas = page.getByTestId('free-pdf-canvas'); await canvas.scrollIntoViewIfNeeded(); const rect = (await canvas.boundingBox())!;
  const x = Number(await page.getByLabel('Posição X (mm)', { exact: true }).inputValue()), y = Number(await page.getByLabel('Posição Y (mm)', { exact: true }).inputValue());
  await page.mouse.move(rect.x + (x + width) / 100 * rect.width, rect.y + (y + height) / 150 * rect.height); await page.mouse.down(); await page.mouse.move(rect.x + (x + width * .7) / 100 * rect.width, rect.y + (y + height * .7) / 150 * rect.height, { steps: 5 }); await page.mouse.up();
  expect(Number(await page.getByLabel('Largura do elemento (mm)', { exact: true }).inputValue())).toBeLessThan(width - 1);
  await page.getByRole('button', { name: 'Desfazer alteração', exact: true }).click(); expect(Number(await page.getByLabel('Largura do elemento (mm)', { exact: true }).inputValue())).toBeCloseTo(width, 1);
});

test('arrasta e cola imagens pelo teclado, preserva camadas ao salvar e reabrir projeto', async ({ page }) => {
  await open(page); const file = await image(page, 'arrastada.png');
  await page.getByRole('region', { name: 'Editor livre de PDF' }).evaluate((root, bytes) => { const transfer = new DataTransfer(); transfer.items.add(new File([new Uint8Array(bytes)], 'arrastada.png', { type: 'image/png' })); root.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer })); }, [...file.buffer]);
  await expect(page.getByRole('button', { name: 'Selecionar elemento arrastada.png', exact: true })).toBeVisible();
  await page.getByTestId('free-pdf-canvas').evaluate((canvas, bytes) => { const transfer = new DataTransfer(); transfer.items.add(new File([new Uint8Array(bytes)], 'colada.png', { type: 'image/png' })); canvas.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: transfer })); }, [...file.buffer]);
  await expect(page.getByRole('button', { name: 'Selecionar elemento colada.png', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Espelhar horizontal', exact: true }).click();
  const bytes = await projectBytes(page), json = JSON.parse(strFromU8(unzipSync(bytes)['project.json'])); expect(json.pages[0].layers).toHaveLength(2); expect(json.pages[0].layers[1].flipX).toBe(true);
  await page.getByRole('button', { name: 'Novo em branco', exact: true }).click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await page.getByLabel('Abrir projeto editável', { exact: true }).setInputFiles({ name: 'trabalho.gbpdf', mimeType: 'application/zip', buffer: bytes });
  await expect(page.getByRole('button', { name: 'Selecionar elemento colada.png', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Selecionar elemento colada.png', exact: true }).click(); await expect(page.getByRole('button', { name: 'Espelhar horizontal', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('base cadastrada e molde são opcionais e a substituição de trabalho pede confirmação', async ({ page }) => {
  await open(page); await page.getByRole('button', { name: 'Adicionar texto', exact: true }).click();
  await page.getByRole('button', { name: 'Usar base cadastrada', exact: true }).click();
  await page.getByRole('dialog', { name: 'Escolher base PDF' }).getByRole('button', { name: 'Kit de teste.pdf', exact: true }).click();
  await expect(page.getByRole('alertdialog', { name: 'Abrir outro trabalho?' })).toBeVisible();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await page.getByRole('button', { name: 'Aplicar molde pronto', exact: true }).click(); await page.getByRole('dialog', { name: 'Escolher molde pronto' }).getByRole('button', { name: 'Kit de teste', exact: true }).click();
  await expect(page.getByLabel('Texto do elemento', { exact: true })).toHaveValue(''); await page.getByLabel('Texto do elemento', { exact: true }).fill('Texto livre');
  await expect(page.getByRole('button', { name: 'Negrito', exact: true })).toBeEnabled();
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Baixar PDF', exact: true }).click(); const pdf = await PDFDocument.load(await readFile((await (await download).path())!)); expect(pdf.getPage(0).getWidth()).toBe(240); expect(pdf.getPage(0).getHeight()).toBe(240);
});

test('arquivo inválido mantém o projeto e a interface cabe no celular', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await open(page);
  await page.getByRole('button', { name: 'Adicionar elemento', exact: true }).click();
  await page.getByRole('button', { name: 'Adicionar texto', exact: true }).click(); await page.getByLabel('Texto do elemento', { exact: true }).fill('Preservar trabalho');
  await page.getByLabel('Adicionar imagens ao editor livre', { exact: true }).setInputFiles({ name: 'falso.png', mimeType: 'image/png', buffer: Buffer.from('<svg>errado</svg>') });
  await expect(page.getByRole('alert')).toContainText('Use imagens JPG, PNG ou WebP válidas'); await expect(page.getByLabel('Texto do elemento', { exact: true })).toHaveValue('Preservar trabalho');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('exportação preserva a imagem recortada e o texto na mesma posição do canvas', async ({ page }) => {
  await open(page); await dimensions(page, '100', '150');
  await page.getByLabel('Adicionar imagens ao editor livre', { exact: true }).setInputFiles(await image(page));
  await page.getByRole('button', { name: 'Recortar', exact: true }).click(); const crop = page.getByRole('dialog', { name: 'Recortar imagem' });
  await crop.getByLabel('Largura do recorte (%)', { exact: true }).fill('50'); await crop.getByLabel('Esquerda (%)', { exact: true }).fill('50'); await crop.getByRole('button', { name: 'Aplicar recorte', exact: true }).click();
  await page.getByRole('button', { name: 'Adicionar texto', exact: true }).click(); await page.getByLabel('Texto do elemento', { exact: true }).fill('Laura\nCaderneta de Saúde');
  await page.getByLabel('Posição Y (mm)', { exact: true }).fill('5');
  const project = JSON.parse(strFromU8(unzipSync(await projectBytes(page))['project.json']));
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Baixar PDF', exact: true }).click(); const pdfFile = await download;
  await pdfFile.saveAs(test.info().outputPath('recorte-final.pdf')); const bytes = await readFile((await pdfFile.path())!);
  const pixels = await page.evaluate(async ({ bytes, project }) => {
    const previewModule = '/src/services/pdfPreview.ts'; const { staffPdfPreviewPage } = await import(previewModule); const bitmap = await createImageBitmap(await staffPdfPreviewPage(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' })));
    const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height; const ctx = canvas.getContext('2d')!; ctx.drawImage(bitmap, 0, 0); bitmap.close();
    const picture = project.pages[0].layers.find(layer => layer.type === 'image').box;
    const sample = [...ctx.getImageData(Math.floor(picture.x + picture.width / 2), Math.floor(picture.y + picture.height / 2), 1, 1).data];
    const text = project.pages[0].layers.find(layer => layer.type === 'text').line.portrait;
    const data = ctx.getImageData(Math.floor(text.x), Math.floor(text.y), Math.floor(text.width), Math.floor(text.height)).data; let black = 0;
    for (let index = 0; index < data.length; index += 4) if (data[index] < 40 && data[index + 1] < 40 && data[index + 2] < 40) black++;
    return { sample, black };
  }, { bytes: [...bytes], project });
  expect(pixels.sample[0]).toBeLessThan(10); expect(pixels.sample[2]).toBeGreaterThan(245); expect(pixels.black).toBeGreaterThan(100);
  await page.getByTestId('free-pdf-canvas').scrollIntoViewIfNeeded(); await page.screenshot({ path: test.info().outputPath('editor-livre-desktop.png'), fullPage: true });
});

test('camadas, bloqueio e código de barras mantêm a edição e aceitam colar pelo botão', async ({ page }) => {
  await open(page); const file = await image(page);
  await page.evaluate(bytes => { Object.defineProperty(navigator.clipboard, 'read', { configurable: true, value: async () => [new ClipboardItem({ 'image/png': new Blob([new Uint8Array(bytes)], { type: 'image/png' }) })] }); }, [...file.buffer]);
  await page.getByRole('button', { name: 'Colar imagem', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Selecionar elemento Imagem colada', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Adicionar texto', exact: true }).click();
  await page.getByRole('button', { name: 'Bloquear Texto 1', exact: true }).click(); await expect(page.getByLabel('Texto do elemento', { exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Desbloquear Texto 1', exact: true }).click(); await expect(page.getByLabel('Texto do elemento', { exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Opções da página e camadas', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Mover camada', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Uma camada para trás', exact: true }).click();
  const before = JSON.parse(strFromU8(unzipSync(await projectBytes(page))['project.json'])); expect(before.pages[0].layers[0].type).toBe('text');
  await page.getByText('Código de barras', { exact: true }).click(); await page.getByLabel('Código de rastreio no editor livre', { exact: true }).fill('BR123456789012A'); await page.getByRole('button', { name: 'Adicionar código de barras', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Selecionar elemento Rastreio BR123456789012A · topo', exact: true })).toBeVisible();
  await page.getByLabel('Altura do código (mm)', { exact: true }).fill('15'); await page.getByRole('button', { name: 'Aplicar código de barras', exact: true }).click();
  const result = JSON.parse(strFromU8(unzipSync(await projectBytes(page))['project.json'])); expect(result.pages[0].layers.at(-1).size.heightMm).toBe(15);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('recorte por arraste seleciona a área correta da imagem inteira', async ({ page }) => {
  await open(page); await page.getByLabel('Adicionar imagens ao editor livre', { exact: true }).setInputFiles(await image(page));
  await page.getByRole('button', { name: 'Recortar', exact: true }).click();
  const crop = page.getByRole('dialog', { name: 'Recortar imagem' }), canvas = crop.getByTestId('free-pdf-crop'); await expect(canvas).toBeVisible(); const rect = (await canvas.boundingBox())!;
  await page.mouse.move(rect.x + rect.width * .25, rect.y + rect.height * .25); await page.mouse.down(); await page.mouse.move(rect.x + rect.width * .75, rect.y + rect.height * .75, { steps: 5 }); await page.mouse.up();
  await expect(crop.getByLabel('Esquerda (%)', { exact: true })).toHaveValue('25'); await expect(crop.getByLabel('Largura do recorte (%)', { exact: true })).toHaveValue('50');
  await crop.getByRole('button', { name: 'Aplicar recorte', exact: true }).click();
  const project = JSON.parse(strFromU8(unzipSync(await projectBytes(page))['project.json'])); expect(project.pages[0].layers[0].crop).toEqual({ x: .25, y: .25, width: .5, height: .5 });
});
