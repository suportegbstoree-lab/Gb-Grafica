import { test, expect } from '@playwright/test';

test('administrator creates an independent corporate mailbox and sees pending activation', async ({ page }) => {
  await page.goto('/__e2e/admin?corporate-email');
  await page.getByRole('button', { name: 'Funcionários', exact: true }).click();
  await page.getByRole('button', { name: 'Criar e-mail corporativo', exact: true }).click();
  await page.getByLabel('Nome completo', { exact: true }).fill('Funcionária Teste');
  await page.getByLabel('Nome do e-mail corporativo').fill('funcionaria');
  await page.getByLabel('Cargo do novo funcionário').selectOption('designer');
  const create = page.getByRole('button', { name: 'Criar e-mail e conta' });
  await expect(create).toBeDisabled();
  await page.getByRole('button', { name: 'Gerar senha', exact: true }).click();
  await expect(page.getByLabel('Senha da caixa de e-mail')).toHaveValue(/^Aa1![a-f0-9]{48}$/);
  await create.click();
  await expect(page.getByText('Funcionária Teste · funcionaria@gblgrafica.com.br')).toBeVisible();
  await expect(page.getByText('Aguardando ativação · Designer')).toBeVisible();
  await expect(page.getByLabel('Função de funcionaria@gblgrafica.com.br')).toHaveCount(0);
  await page.getByRole('button', { name: 'Concluir e limpar senha' }).click();
  await expect(page.getByLabel('Senha da caixa de e-mail')).toHaveValue('');
  await page.getByRole('button', { name: 'Reenviar convite' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Convite aceito para envio.' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancelar convite', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('serão preservadas');
  await dialog.getByRole('button', { name: 'Cancelar convite', exact: true }).click();
  await expect(page.getByText('Funcionária Teste · funcionaria@gblgrafica.com.br')).toHaveCount(0);
  await expect(page.getByLabel('E-mail cadastrado')).toBeVisible();
});

test('corporate creation form fits a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/__e2e/admin?corporate-email');
  const navigate = page.getByRole('button', { name: 'Funcionários', exact: true });
  if (!await navigate.isVisible()) await page.getByRole('button', { name: /abrir menu/i }).click();
  await navigate.click();
  const button = page.getByRole('button', { name: 'Criar e-mail corporativo', exact: true });
  await button.click();
  await expect(page.getByLabel('Nome do e-mail corporativo')).toBeVisible();
  const box = await page.getByRole('button', { name: 'Criar e-mail e conta' }).boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
});
