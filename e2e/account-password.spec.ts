import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('mobile email login validates errors and preserves the account entry', async ({ page }) => {
  await page.goto('/__e2e/store?guest');
  await page.locator('.store-mobile-account summary').tap();
  await page.locator('.store-mobile-account').getByRole('button', { name: 'Entrar', exact: true }).tap();
  const modal = page.getByRole('dialog', { name: 'Entrar na sua conta' });
  await expect(modal).toBeInViewport();
  await modal.getByLabel('E-mail', { exact: true }).fill('cliente@example.com');
  await modal.getByLabel('Senha', { exact: true }).fill('errada');
  await modal.getByRole('button', { name: 'Entrar', exact: true }).tap();
  await expect(modal.getByRole('alert')).toContainText('E-mail ou senha inválidos');
  await modal.getByLabel('Senha', { exact: true }).fill('SenhaTeste123');
  await modal.getByRole('button', { name: 'Entrar', exact: true }).tap();
  await expect(modal).toHaveCount(0);
  await expect(page.getByTestId('e2e-email-action')).toHaveText('login:cliente@example.com');
  await page.locator('.store-mobile-account summary').tap();
  await expect(page.getByRole('link', { name: 'Minha conta', exact: true }).first()).toBeVisible();
});

test('registration checks password confirmation and reset provides non-enumerating feedback', async ({ page }) => {
  await page.goto('/__e2e/store?guest');
  await page.locator('.store-mobile-account summary').tap();
  await page.locator('.store-mobile-account').getByRole('button', { name: 'Entrar', exact: true }).tap();
  const modal = page.getByRole('dialog', { name: 'Entrar na sua conta' });
  await modal.getByRole('button', { name: 'Esqueci minha senha' }).tap();
  await modal.getByLabel('E-mail', { exact: true }).fill('cliente@example.com');
  await modal.getByRole('button', { name: 'Enviar link de recuperação' }).tap();
  await expect(modal.getByRole('status')).toContainText('Se houver uma conta');
  await expect(page.getByTestId('e2e-email-action')).toHaveText('reset:cliente@example.com');
  await modal.getByRole('button', { name: 'Voltar ao login' }).tap();
  await modal.getByRole('button', { name: 'Criar conta' }).tap();
  await modal.getByLabel('Senha', { exact: true }).fill('SenhaTeste123');
  await expect(modal.getByText('4 de 5 atendidos')).toBeVisible();
  await expect(modal.getByRole('button', { name: 'Cadastrar' })).toBeDisabled();
  await modal.getByLabel('Senha', { exact: true }).fill('SenhaTeste123!');
  await expect(modal.getByText('5 de 5 atendidos')).toBeVisible();
  await modal.getByRole('button', { name: 'Mostrar senha' }).first().tap();
  await expect(modal.getByLabel('Senha', { exact: true })).toHaveAttribute('type', 'text');
  await modal.getByLabel('Confirmar senha').fill('SenhaTeste124!');
  await expect(modal.getByText('As senhas não coincidem')).toBeVisible();
  await expect(modal.getByRole('button', { name: 'Cadastrar' })).toBeDisabled();
  await modal.getByLabel('Confirmar senha').fill('SenhaTeste123!');
  await modal.getByRole('button', { name: 'Cadastrar' }).tap();
  await expect(page.getByTestId('e2e-email-action')).toHaveText('register:cliente@example.com');
});

test('team login accepts email without offering self-assignment or registration', async ({ page }) => {
  await page.goto('/__e2e/team/admin?guest&permissions=branding.manage');
  await expect(page.getByRole('button', { name: 'Criar conta' })).toHaveCount(0);
  await page.getByLabel('E-mail', { exact: true }).fill('cliente@example.com');
  await page.getByLabel('Senha', { exact: true }).fill('SenhaTeste123');
  await page.getByRole('button', { name: 'Entrar', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Identidade Visual', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Abrir menu' }).tap();
  await expect(page.getByRole('navigation', { name: 'Seções administrativas' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pedidos', exact: true })).toHaveCount(0);
});


test('verified password account completes full name before accessing profile', async ({ page }) => {
  await page.goto('/__e2e/store?complete-name');
  await expect(page.getByRole('heading', { name: 'Complete seu cadastro' })).toBeVisible();
  await page.getByLabel('Nome completo').fill('Ana');
  await expect(page.getByRole('button', { name: 'Concluir cadastro' })).toBeDisabled();
  await page.getByLabel('Nome completo').fill('Ana Silva');
  await page.getByRole('button', { name: 'Concluir cadastro' }).tap();
  await expect(page).toHaveURL(/minha-conta/);
  await expect(page.getByLabel('Nome completo', { exact: true }).first()).toHaveValue('Ana Silva');
});

test('account settings validate credentials, new password and account deletion confirmation', async ({ page }) => {
  await page.goto('/minha-conta?account-settings');
  const security = page.getByRole('region', { name: 'Segurança e acesso' });
  await expect(security).toBeVisible();
  await security.getByRole('button', { name: 'Alterar e-mail' }).tap();
  await security.getByLabel('Novo e-mail').fill('novo@example.com');
  await security.getByLabel('Senha atual', { exact: true }).fill('errada');
  await security.getByRole('button', { name: 'Enviar confirmação' }).tap();
  await expect(security.getByRole('alert')).toContainText('E-mail ou senha inválidos');
  await security.getByLabel('Senha atual', { exact: true }).fill('SenhaTeste123');
  await security.getByRole('button', { name: 'Enviar confirmação' }).tap();
  await expect(security.getByRole('status')).toContainText('Seu e-mail atual permanece válido');
  await expect(page.getByTestId('e2e-account-action')).toHaveText('email:novo@example.com');
  await security.getByRole('button', { name: 'Alterar senha' }).tap();
  await security.getByLabel('Nova senha', { exact: true }).fill('NovaSenha123!');
  await security.getByLabel('Confirmar nova senha').fill('NovaSenha123!');
  await security.getByLabel('Senha atual', { exact: true }).fill('SenhaTeste123');
  await security.getByRole('button', { name: 'Salvar senha' }).tap();
  await expect(security.getByRole('status')).toHaveText('Senha atualizada com sucesso.');
  await security.getByRole('button', { name: 'Excluir conta' }).tap();
  await security.getByLabel('Senha atual', { exact: true }).fill('SenhaTeste123');
  await expect(security.getByRole('button', { name: 'Excluir definitivamente' })).toBeDisabled();
  await security.getByLabel('Digite EXCLUIR para confirmar').fill('EXCLUIR');
  await security.getByRole('button', { name: 'Excluir definitivamente' }).tap();
  await expect(page.getByTestId('e2e-account-action')).toHaveText('deleted');
  await expect(security).toHaveCount(0);
});

test('team accounts cannot delete themselves through customer profile', async ({ page }) => {
  await page.goto('/minha-conta');
  await expect(page.getByRole('region', { name: 'Segurança e acesso' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Excluir conta' })).toHaveCount(0);
});
