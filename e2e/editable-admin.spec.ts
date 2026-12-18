import { expect, test } from '@playwright/test';

async function addAdministrator(page: import('@playwright/test').Page) {
  await page.goto('/__e2e/admin');
  await page.getByRole('button', { name: 'Funcionários', exact: true }).click();
  await page.getByLabel('Nome do funcionário', { exact: true }).fill('Administrador da equipe');
  await page.getByLabel('E-mail cadastrado', { exact: true }).fill('designer@example.com');
  await page.getByLabel('Função', { exact: true }).selectOption('administrator');
  await page.getByRole('button', { name: 'Aplicar função', exact: true }).click();
  const editable = page.getByLabel('Função de designer@example.com', { exact: true });
  await expect(editable).toHaveValue('administrator');
  return editable;
}

test('both administrators share the same label and options while only the new administrator can change roles', async ({ page }) => {
  const editable = await addAdministrator(page);
  const protectedRole = page.getByLabel('Função de admin@example.com', { exact: true });
  await expect(editable).toBeEnabled(); await expect(protectedRole).toBeDisabled();
  for (const select of [editable, protectedRole]) expect(await select.locator('option:checked').textContent()).toBe('Administrador');
  await expect(page.getByLabel('Função', { exact: true }).locator('option').filter({ hasText: /^Administrador$/ })).toHaveCount(1);
  await expect(page.getByText(/Administrador (alterável|protegido)/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Excluir funcionário admin@example.com', exact: true })).toHaveCount(0);
  await editable.selectOption('designer');
  await expect(editable).toHaveValue('designer'); await expect(protectedRole).toHaveValue('administrator');
});

test('another administrator can remove the new administrator using the existing employee dialog', async ({ page }) => {
  const editable = await addAdministrator(page);
  await page.getByRole('button', { name: 'Excluir funcionário designer@example.com', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir funcionário', exact: true }).click();
  await expect(editable).toHaveCount(0);
  await expect(page.getByLabel('Função de admin@example.com', { exact: true })).toBeDisabled();
});
