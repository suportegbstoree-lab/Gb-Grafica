import { test, expect } from '@playwright/test';

test('editor livre organiza configuração à esquerda e mantém camadas à direita em tela ampla', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 }); await page.goto('/admin/free-pdf?pdf-queue');
  const editor = page.getByRole('region', { name: 'Editor livre de PDF', exact: true });
  const settings = editor.getByRole('complementary', { name: 'Configuração do trabalho' }), inspector = editor.getByRole('complementary', { name: 'Elementos e ajustes' });
  await expect(editor.getByTestId('free-pdf-canvas')).toBeVisible();
  await expect(settings.getByLabel('Nome do trabalho')).toBeVisible();
  await settings.getByRole('button', { name: 'Adicionar texto', exact: true }).click(); await inspector.getByLabel('Texto do elemento', { exact: true }).fill('Personalizado');
  const a = (await settings.boundingBox())!, b = (await editor.getByRole('region', { name: 'Canvas do editor livre' }).boundingBox())!, c = (await inspector.boundingBox())!;
  expect(a.x + a.width).toBeLessThanOrEqual(b.x); expect(b.x + b.width).toBeLessThanOrEqual(c.x); expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  await editor.getByTestId('free-pdf-canvas').scrollIntoViewIfNeeded(); await expect(editor.getByTestId('free-pdf-canvas')).toBeVisible(); await expect(editor.getByText('Preparando página e fontes…', { exact: true })).toHaveCount(0); await page.screenshot({ path: test.info().outputPath('editor-livre-colunas.png') });
});

test('funcionários preservam larguras iguais e ações por ícone em contas com e sem exclusão', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.goto('/__e2e/admin');
  await page.getByRole('button', { name: 'Funcionários', exact: true }).click();
  await page.getByLabel('Nome do funcionário', { exact: true }).fill('Ana');
  await page.getByLabel('E-mail cadastrado', { exact: true }).fill('designer@example.com');
  await page.getByLabel('Função', { exact: true }).selectOption('designer');
  await page.getByRole('button', { name: 'Aplicar função', exact: true }).click();
  const rows = page.getByRole('article', { name: /^Funcionário / }); await expect(rows).toHaveCount(2);
  const measurements = await rows.evaluateAll(nodes => nodes.map(node => ({ name: node.querySelector('input')!.getBoundingClientRect().width, role: node.querySelector('select')!.getBoundingClientRect().width, inputHeight: node.querySelector('input')!.getBoundingClientRect().height, selectHeight: node.querySelector('select')!.getBoundingClientRect().height })));
  expect(measurements[0].name).toBe(measurements[1].name); expect(measurements[0].role).toBe(measurements[1].role);
  expect(measurements.every(item => item.inputHeight === 40 && item.selectHeight === 40)).toBe(true);
  const save = page.getByRole('button', { name: 'Salvar nome de admin@example.com', exact: true });
  await expect(save).toHaveAttribute('title', 'Salvar nome de admin@example.com'); expect((await save.textContent())!.trim()).toBe('');
  await page.screenshot({ path: test.info().outputPath('funcionarios-padrao.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('tipos de variação usam o mesmo padrão de ações da biblioteca e conservam editar/excluir', async ({ page }) => {
  await page.goto('/__e2e/admin'); await page.getByRole('button', { name: 'Tipos de variação', exact: true }).click();
  const name = 'Padrão UI ' + Date.now(); await page.getByLabel('Nome do tipo', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Cadastrar tipo', exact: true }).click();
  const edit = page.getByRole('button', { name: 'Editar tipo ' + name, exact: true }), remove = page.getByRole('button', { name: 'Excluir tipo ' + name, exact: true });
  await expect(edit).toBeVisible(); await expect(edit).toHaveAttribute('title', 'Editar tipo ' + name);
  for (const button of [edit, remove]) { expect((await button.textContent())!.trim()).toBe(''); const box = (await button.boundingBox())!; expect(box.width).toBe(32); expect(box.height).toBe(32); }
  await edit.click(); await expect(page.getByLabel('Editar nome do tipo')).toHaveValue(name);
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click(); await remove.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir tipo', exact: true }).click(); await expect(edit).toHaveCount(0);
});
