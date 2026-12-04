import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';

async function open(page: Page) {
  await page.goto('/__e2e/free-pdf?owner=' + randomUUID());
  const mobile = page.viewportSize()!.width < 768;
  if (mobile) await page.getByRole('button', { name: 'Configurar página e trabalho', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Novo em branco', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Novo em branco', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  if (mobile) await page.getByRole('button', { name: 'Voltar à página', exact: true }).click();
  await expect(page.getByTestId('free-pdf-canvas')).toBeVisible();
}
async function options(page: Page) {
  await page.getByRole('button', { name: 'Opções da página e camadas', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'Ações do editor livre', exact: true })).toBeVisible();
}
async function project(page: Page) {
  const pending = page.waitForEvent('download'); await page.getByRole('button', { name: 'Salvar projeto editável', exact: true }).click();
  return JSON.parse(strFromU8(unzipSync(await readFile((await (await pending).path())!))['project.json']));
}
async function addText(page: Page) {
  await options(page); await page.getByRole('menuitem', { name: 'Adicionar camada', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Texto', exact: true }).click();
  await expect(page.getByLabel('Texto do elemento', { exact: true })).toBeVisible();
}

test('botão direito reúne páginas, impede excluir a última e preserva confirmação e desfazer', async ({ page }) => {
  await open(page); const canvas = page.getByTestId('free-pdf-canvas');
  await canvas.click({ button: 'right', position: { x: 8, y: 8 } });
  await expect(page.getByRole('menuitem', { name: 'Excluir página', exact: true })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: 'Mover camada', exact: true })).toBeDisabled();
  await page.screenshot({ path: test.info().outputPath('menu-editor-desktop.png') });
  await page.getByRole('menuitem', { name: 'Adicionar página', exact: true }).click();
  const pages = page.getByLabel('Página do editor livre', { exact: true }); await expect(pages.locator('option')).toHaveCount(2);
  await options(page); await page.getByRole('menuitem', { name: 'Duplicar página', exact: true }).click(); await expect(pages.locator('option')).toHaveCount(3);
  await options(page); await page.getByRole('menuitem', { name: 'Excluir página', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Voltar', exact: true }).click(); await expect(pages.locator('option')).toHaveCount(3);
  await options(page); await page.getByRole('menuitem', { name: 'Excluir página', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click(); await expect(pages.locator('option')).toHaveCount(2);
  await page.getByRole('button', { name: 'Desfazer alteração', exact: true }).click(); await expect(pages.locator('option')).toHaveCount(3);
  for (const name of ['Adicionar página', 'Duplicar página', 'Excluir página', 'À frente', 'Atrás']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
});

test('clique direito seleciona a camada sob o mouse sem arrastar e respeita ordem e bloqueio', async ({ page }) => {
  await open(page); await addText(page);
  await page.getByLabel('Texto do elemento', { exact: true }).fill('Primeiro');
  await page.getByLabel('Posição X (mm)', { exact: true }).fill('5'); await page.getByLabel('Posição Y (mm)', { exact: true }).fill('5');
  await addText(page); await page.getByLabel('Texto do elemento', { exact: true }).fill('Segundo');
  await page.getByLabel('Posição X (mm)', { exact: true }).fill('5'); await page.getByLabel('Posição Y (mm)', { exact: true }).fill('5');
  const width = Number(await page.getByLabel('Largura do elemento (mm)', { exact: true }).inputValue()), height = Number(await page.getByLabel('Altura do elemento (mm)', { exact: true }).inputValue());
  await page.getByRole('button', { name: 'Selecionar elemento Texto 1', exact: true }).click();
  const canvas = page.getByTestId('free-pdf-canvas'); await canvas.scrollIntoViewIfNeeded(); const rect = (await canvas.boundingBox())!;
  await canvas.click({ button: 'right', position: { x: (5 + width / 2) / 210 * rect.width, y: (5 + height / 2) / 297 * rect.height } });
  await expect(page.getByLabel('Nome do elemento', { exact: true })).toHaveValue('Texto 2');
  await page.getByRole('menuitem', { name: 'Mover camada', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Uma camada para trás', exact: true }).click();
  let state = await project(page); expect(state.pages[0].layers.map(layer => layer.name)).toEqual(['Texto 2', 'Texto 1']);
  expect(Number(await page.getByLabel('Posição X (mm)', { exact: true }).inputValue())).toBe(5);
  const second = page.getByRole('button', { name: 'Selecionar elemento Texto 2', exact: true });
  await page.getByRole('button', { name: 'Bloquear Texto 2', exact: true }).click(); await second.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Mover camada', exact: true })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: 'Excluir camada', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Desbloquear Texto 2', exact: true }).click();
  await second.click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Duplicar camada', exact: true }).click();
  state = await project(page); expect(state.pages[0].layers).toHaveLength(3);
  await options(page); await page.getByRole('menuitem', { name: 'Excluir camada', exact: true }).click();
  state = await project(page); expect(state.pages[0].layers).toHaveLength(2);
});

test('submenu adiciona imagem pelo seletor e abre o campo para adicionar código de barras', async ({ page }) => {
  await open(page);
  const png = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 16; const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#df247c'; ctx.fillRect(0, 0, 16, 16); return canvas.toDataURL().split(',')[1]; });
  await options(page); await page.getByRole('menuitem', { name: 'Adicionar camada', exact: true }).click();
  const choosing = page.waitForEvent('filechooser'); await page.getByRole('menuitem', { name: 'Imagem', exact: true }).click();
  await (await choosing).setFiles({ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.getByRole('button', { name: 'Selecionar elemento foto.png', exact: true })).toBeVisible();
  await options(page); await page.getByRole('menuitem', { name: 'Adicionar camada', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Código de barras', exact: true }).click();
  const barcode = page.getByLabel('Código de rastreio no editor livre', { exact: true }); await expect(barcode).toBeFocused();
  await barcode.fill('BR123456789012A'); await page.getByRole('button', { name: 'Adicionar código de barras', exact: true }).click();
  const state = await project(page); expect(state.pages[0].layers.map(layer => layer.type)).toEqual(['image', 'barcode', 'barcode']);
});

test('menu cabe no celular, aceita teclado e preserva o menu nativo dos campos de texto', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await open(page);
  const canvas = page.getByTestId('free-pdf-canvas'); await canvas.scrollIntoViewIfNeeded(); await canvas.focus(); await canvas.press('Shift+F10');
  await expect(page.getByRole('menuitem', { name: 'Adicionar página', exact: true })).toBeFocused();
  await page.keyboard.press('End'); await expect(page.getByRole('menuitem', { name: 'Adicionar camada', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight'); await expect(page.getByRole('menuitem', { name: 'Texto', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowLeft'); await expect(page.getByRole('menuitem', { name: 'Adicionar camada', exact: true })).toBeFocused();
  await page.keyboard.press('Escape'); await expect(canvas).toBeFocused(); await expect(page.getByRole('menu')).toHaveCount(0);
  await canvas.evaluate(node => node.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: innerWidth - 2, clientY: innerHeight - 2 })));
  const menu = page.getByRole('menu'); await expect(menu).toBeVisible(); const rect = (await menu.boundingBox())!;
  expect(rect.x).toBeGreaterThanOrEqual(8); expect(rect.y).toBeGreaterThanOrEqual(8); expect(rect.x + rect.width).toBeLessThanOrEqual(382); expect(rect.y + rect.height).toBeLessThanOrEqual(836);
  await page.screenshot({ path: test.info().outputPath('menu-editor-mobile.png') });
  await page.getByRole('heading', { name: 'Editor livre', exact: true }).click(); await expect(menu).toHaveCount(0);
  await page.getByRole('button', { name: 'Configurar página e trabalho', exact: true }).click();
  const prevented = await page.getByLabel('Nome do trabalho', { exact: true }).evaluate(node => { const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }); node.dispatchEvent(event); return event.defaultPrevented; });
  expect(prevented).toBe(false); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
