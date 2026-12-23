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
  await modal.getByLabel('Confirmar senha').fill('SenhaTeste124');
  await modal.getByRole('button', { name: 'Cadastrar' }).tap();
  await expect(modal.getByRole('alert')).toContainText('As senhas não coincidem');
  await modal.getByLabel('Confirmar senha').fill('SenhaTeste123');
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
