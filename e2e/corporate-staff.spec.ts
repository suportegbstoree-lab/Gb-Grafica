import { test, expect } from '@playwright/test';

test('administrator creates an independent corporate mailbox and sees pending activation', async ({ page }) => {
  await page.goto('/__e2e/admin?corporate-email');
  await page.getByRole('button', { name: 'Funcionários', exact: true }).click();
  await page.getByRole('button', { name: 'Criar e-mail corporativo', exact: true }).click();
  await page.getByRole('button', { name: 'Testar conexão com Purelymail' }).click();
  await expect(page.getByText('Purelymail conectado. 2 caixa(s) encontrada(s) em @gblgrafica.com.br.')).toBeVisible();
  await page.getByLabel('Nome do funcionário (sobrenome opcional)', { exact: true }).fill('Funcionária Teste');
  await page.getByLabel('Nome do e-mail corporativo').fill('funcionaria');
  await page.getByLabel('Cargo do novo funcionário').selectOption('designer');
  const create = page.getByRole('button', { name: 'Criar e-mail e conta' });
  await expect(create).toBeDisabled();
  await page.getByRole('button', { name: 'Gerar senha', exact: true }).click();
  await expect(page.getByLabel('Senha da caixa de e-mail')).toHaveValue(/^Aa1![A-Za-z0-9+/]{16}$/);
  await create.click();
  await expect(page.getByText('Funcionária Teste · funcionaria@gblgrafica.com.br')).toBeVisible();
  await expect(page.getByText('Aguardando ativação · Designer')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Acessar Purelymail' })).toHaveAttribute('href', 'https://purelymail.com/user/login');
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

test('corporate removal schedules a 30-day deletion and can be cancelled', async ({ page }) => {
  await page.goto('/__e2e/admin?corporate-email');
  await page.getByRole('button', { name: 'Funcionários', exact: true }).click();
  const search = page.getByLabel('Pesquisar funcionários');
  await search.fill('equipe teste');
  await expect(page.getByRole('article', { name: 'Funcionário equipe@gblgrafica.com.br' })).toBeVisible();
  await search.fill('nao-existe');
  await expect(page.getByText('Nenhum funcionário encontrado.')).toBeVisible();
  await search.fill('EQUIPE@GBLGRAFICA.COM.BR');
  await page.getByRole('button', { name: 'Excluir funcionário equipe@gblgrafica.com.br' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('após 30 dias');
  await dialog.getByRole('button', { name: 'Excluir funcionário', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Exclusões programadas · 1' })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Funcionário equipe@gblgrafica.com.br' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancelar exclusão', exact: true })).toBeHidden();
  await page.getByRole('heading', { name: 'Exclusões programadas · 1' }).click();
  await page.getByRole('button', { name: 'Cancelar exclusão', exact: true }).click();
  await expect(dialog).toContainText('Nenhum cargo será restaurado automaticamente');
  await dialog.getByRole('button', { name: 'Cancelar exclusão', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Exclusões programadas/ })).toHaveCount(0);
  await expect(page.getByText('Exclusão cancelada. Atribua um cargo pelo e-mail cadastrado.')).toBeVisible();
});

test('corporate mailbox accepts a single name and a valid manually entered password', async ({ page }) => {
  await page.goto('/__e2e/admin?corporate-email');
  await page.getByRole('button', { name: 'Funcionários', exact: true }).click();
  await page.getByRole('button', { name: 'Criar e-mail corporativo', exact: true }).click();
  await page.getByLabel('Nome do funcionário (sobrenome opcional)', { exact: true }).fill('Eduardo');
  await page.getByLabel('Nome do e-mail corporativo').fill('eduardo');
  const password = page.getByLabel('Senha da caixa de e-mail');
  const create = page.getByRole('button', { name: 'Criar e-mail e conta' });
  await password.fill('123');
  await expect(create).toBeDisabled();
  await password.fill('SenhaManual1#Teste');
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page.getByText('Eduardo · eduardo@gblgrafica.com.br')).toBeVisible();
  await expect(password).toHaveValue('SenhaManual1#Teste');
  await expect(page.getByRole('link', { name: 'Acessar Purelymail' })).toHaveAttribute('target', '_blank');
});
