import { expect, test, type Locator, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

async function library(page: Page) {
  await page.goto('/__e2e/staff-pdf');
  await expect(page.getByRole('heading', { name: 'Oficina de PDFs', exact: true })).toBeVisible();
  const mobile = page.getByRole('combobox', { name: 'Área de PDFs', exact: true });
  if (await mobile.isVisible()) await mobile.selectOption('library');
  else await page.getByRole('button', { name: 'Bases e moldes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Criar molde', exact: true })).toBeInViewport();
}
async function newMold(page: Page) {
  await library(page);
  await page.getByRole('button', { name: 'Criar molde', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Editor de molde PDF', exact: true });
  await editor.getByLabel('Base para associar e testar').selectOption('a'.repeat(32));
  return editor;
}
async function payload(name = 'Nova arte.pdf') {
  const pdf = await PDFDocument.create(); pdf.addPage([595, 842]); pdf.addPage([595, 842]);
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) };
}
async function scrollParents(node: Locator) {
  return node.evaluate(element => {
    const result: string[] = [];
    for (let current: HTMLElement | null = element as HTMLElement; current; current = current.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(current).overflowY) && current.scrollHeight > current.clientHeight + 1)
        result.push(current.hasAttribute('data-pdf-mold-settings') ? 'settings' : current.classList.contains('pdf-touch-viewport') ? 'canvas' : current.tagName);
    }
    return result;
  });
}
for (const size of [{ width: 800, height: 600 }, { width: 1024, height: 600 }, { width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  test(`molde ocupa a área útil sem rolagens aninhadas em ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size); const editor = await newMold(page);
    const canvas = editor.getByLabel('Prévia do PDF interno'), frame = editor.locator('.pdf-touch-viewport'), settings = editor.locator('[data-pdf-mold-settings]');
    await expect(canvas).toBeVisible(); await expect(editor.getByLabel('Base para associar e testar')).toBeInViewport();
    await expect(editor.getByRole('button', { name: 'Salvar molde', exact: true })).toBeInViewport();
    await expect.poll(() => canvas.evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThan(150);
    await expect.poll(() => scrollParents(canvas)).toEqual([]);
    expect(await scrollParents(settings)).toEqual(['settings']);
    const before = (await frame.boundingBox())!;
    expect(before.height).toBeGreaterThan(size.height * .4);
    await settings.evaluate(node => { node.scrollTop = node.scrollHeight; });
    const after = (await frame.boundingBox())!;
    expect(Math.abs(before.y - after.y)).toBeLessThan(1); expect(Math.abs(before.height - after.height)).toBeLessThan(1);
    const body = editor.locator('[data-editor-modal-body]');
    expect(await body.evaluate(node => getComputedStyle(node).overflowY)).toBe('hidden');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    const box = (await editor.boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(size.height + 1);
    await editor.getByRole('button', { name: 'Restaurar zoom para 100%' }).click();
    await expect.poll(() => scrollParents(canvas)).toEqual(['canvas']);
    await editor.getByRole('button', { name: 'Ajustar', exact: true }).click();
    await expect.poll(() => scrollParents(canvas)).toEqual([]);
    await page.screenshot({ path: test.info().outputPath('molde-' + size.width + '.png') });
  });
}

test('categorias usam seletor real e PDF enviado abre seu próprio molde sem uma segunda confirmação de envio', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 }); await library(page);
  await page.getByLabel('Selecionar base PDF', { exact: true }).setInputFiles(await payload());
  const category = page.getByRole('dialog', { name: 'Categoria do PDF', exact: true });
  const select = category.getByRole('combobox', { name: 'Categoria', exact: true });
  await expect(select.locator('option').filter({ hasText: 'Sem categoria' })).toHaveCount(1);
  const box = (await select.boundingBox())!;
  await select.click({ position: { x: box.width - 12, y: box.height / 2 } });
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await expect(select).toHaveValue('Sem categoria');
  await category.getByRole('button', { name: 'Enviar PDF', exact: true }).click();
  const upload = page.getByRole('dialog', { name: 'Importar bases PDF', exact: true });
  await expect(upload.getByText('Enviado', { exact: true })).toBeVisible();
  await upload.getByRole('button', { name: 'Criar molde desta base', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Editor de molde PDF', exact: true });
  await expect(editor.getByLabel('Base para associar e testar')).not.toHaveValue('');
  await expect(editor.getByLabel('Base para associar e testar').locator('option:checked')).toContainText('Nova arte.pdf');
  await expect(editor.getByLabel('Nome do molde')).toHaveValue('Nova arte_template__2p');
  await expect(editor.getByLabel('Prévia do PDF interno')).toBeVisible();
  await editor.getByRole('button', { name: 'Salvar molde', exact: true }).click(); await expect(editor).toBeHidden();
  await expect(page.getByRole('button', { name: 'Editar molde Nova arte_template__2p', exact: true })).toBeVisible();
});

test('enviar nova base de dentro do molde preserva o rascunho e associa o PDF concluído', async ({ page }) => {
  const editor = await newMold(page);
  await editor.getByLabel('Nome do molde').fill('Rascunho preservado'); await editor.getByLabel('Molde pos_x', { exact: true }).fill('321');
  const choosing = page.waitForEvent('filechooser'); await editor.getByRole('button', { name: 'Enviar nova base PDF', exact: true }).click();
  await (await choosing).setFiles(await payload('Outra base.pdf'));
  const category = page.getByRole('dialog', { name: 'Categoria do PDF', exact: true });
  await category.getByLabel('Categoria', { exact: true }).selectOption('Sem categoria');
  await category.getByRole('button', { name: 'Enviar PDF', exact: true }).click();
  const upload = page.getByRole('dialog', { name: 'Importar bases PDF', exact: true });
  await upload.getByRole('button', { name: 'Usar no molde atual', exact: true }).click();
  await expect(editor.getByLabel('Nome do molde')).toHaveValue('Rascunho preservado');
  await expect(editor.getByLabel('Molde pos_x', { exact: true })).toHaveValue('321');
  await expect(editor.getByLabel('Base para associar e testar').locator('option:checked')).toContainText('Outra base.pdf');
  await expect(editor.getByLabel('Prévia do PDF interno')).toBeVisible();
  await expect(editor.getByLabel('Base para associar e testar')).toBeFocused();
});

test('nova categoria é explícita e substituição de base existente continua exigindo escolha', async ({ page }) => {
  await library(page);
  await page.getByLabel('Selecionar base PDF', { exact: true }).setInputFiles(await payload('Kit de teste.pdf'));
  const category = page.getByRole('dialog', { name: 'Categoria do PDF', exact: true });
  await category.getByLabel('Categoria', { exact: true }).selectOption('__new_category__');
  await expect(category.getByLabel('Nome da nova categoria')).toBeVisible();
  await category.getByLabel('Categoria', { exact: true }).selectOption('Sem categoria');
  await category.getByRole('button', { name: 'Enviar PDF', exact: true }).click();
  const upload = page.getByRole('dialog', { name: 'Importar bases PDF', exact: true });
  await expect(upload.getByLabel('Substituir Kit de teste.pdf')).not.toBeChecked();
  await expect(upload.getByRole('button', { name: 'Enviar 0 PDF(s)', exact: true })).toBeDisabled();
  await expect(upload.getByText('Já existe. Marque para substituir.', { exact: true })).toBeVisible();
});

test('cancelar envio dentro do molde mantém foco e rolagem no editor aberto', async ({ page }) => {
  const editor = await newMold(page);
  const choosing = page.waitForEvent('filechooser'); await editor.getByRole('button', { name: 'Enviar nova base PDF', exact: true }).click();
  await (await choosing).setFiles(await payload());
  const category = page.getByRole('dialog', { name: 'Categoria do PDF', exact: true });
  await category.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(category).toBeHidden();
  await expect(editor.getByRole('button', { name: 'Enviar nova base PDF', exact: true })).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
  await page.keyboard.press('Tab'); expect(await editor.evaluate(node => node.contains(document.activeElement))).toBe(true);
  await editor.getByRole('button', { name: 'Voltar', exact: true }).click();
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
});

test('buscar base associa o PDF e mantém o teclado no editor ao escolher ou cancelar', async ({ page }) => {
  await library(page); await page.getByRole('button', { name: 'Criar molde', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Editor de molde PDF', exact: true });
  const search = editor.getByRole('button', { name: 'Buscar base', exact: true }); await search.click();
  const picker = page.getByRole('dialog', { name: 'Escolher base para o molde', exact: true });
  await picker.getByLabel('Filtrar por nome').fill('kit');
  await picker.getByRole('button', { name: 'Kit de teste.pdf · Sem categoria', exact: true }).click();
  await expect(editor.getByLabel('Base para associar e testar')).toHaveValue('a'.repeat(32));
  await expect(editor.getByLabel('Prévia do PDF interno')).toBeVisible();
  expect(await editor.evaluate(node => node.contains(document.activeElement))).toBe(true);
  await search.click(); await picker.getByRole('button', { name: 'Voltar', exact: true }).click();
  await expect(search).toBeFocused();
});

test('celular separa ajustes e prévia com salvar sempre disponível e apenas uma rolagem por painel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); const editor = await newMold(page);
  const settings = editor.locator('[data-pdf-mold-settings]');
  await expect(editor.getByRole('button', { name: 'Salvar molde', exact: true })).toBeInViewport();
  expect(await scrollParents(settings)).toEqual(['settings']);
  await editor.getByRole('tab', { name: 'Prévia', exact: true }).click();
  const canvas = editor.getByLabel('Prévia do PDF interno'); await expect(canvas).toBeVisible();
  await expect.poll(() => scrollParents(canvas)).toEqual([]);
  await expect(editor.getByRole('button', { name: 'Salvar molde', exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: test.info().outputPath('molde-mobile.png') });
});
