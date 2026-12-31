import { test, expect, type Page } from '@playwright/test';

const email = 'eduardo@example.test';
const code = 'fixture-activation-code';
const password = 'SenhaTeste123!';
const link = '/ativar-conta#mode=resetPassword&oobCode=' + code;

// The real Firebase browser SDK is used. Intercept the Identity Toolkit
// request before it leaves the browser; never reset a real Firebase account.
async function intercept(page: Page, options: { invalid?: boolean; wrongAction?: boolean; expireOnConfirm?: boolean; failVerification?: () => boolean } = {}) {
  const calls: Array<{ oobCode: string; newPassword?: string }> = [];
  let consumed = false;
  await page.route(url => url.hostname === 'identitytoolkit.googleapis.com', async route => {
    if (!route.request().url().includes('/accounts:resetPassword?')) return route.abort();
    const request = route.request().postDataJSON();
    calls.push(request);
    const respond = (message: string) => route.fulfill({ status: 400, json: { error: { code: 400, message } } });
    if (request.oobCode !== code || options.invalid || consumed || (options.expireOnConfirm && request.newPassword)) return respond('EXPIRED_OOB_CODE');
    if (options.failVerification?.()) return route.abort('internetdisconnected');
    if (request.newPassword) {
      expect(request.newPassword).toEqual(password);
      consumed = true;
    }
    return route.fulfill({ status: 200, json: { email, requestType: options.wrongAction ? 'VERIFY_EMAIL' : 'PASSWORD_RESET' } });
  });
  return calls;
}

test('branded activation validates the actual Firebase action, enforces password policy and confirms once', async ({ page }) => {
  const calls = await intercept(page);
  await page.goto(link + '&apiKey=ignored&continueUrl=https://evil.example.test');
  await expect(page.getByRole('heading', { name: 'Defina sua senha' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'GB Gráfica' })).toBeVisible();
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  expect(calls.every(call => !call.newPassword)).toBe(true);
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex, nofollow');
  const submit = page.getByRole('button', { name: 'Definir senha', exact: true });
  await page.getByLabel('Nova senha', { exact: true }).fill('fraca');
  await expect(submit).toBeDisabled();
  await page.getByLabel('Nova senha', { exact: true }).fill(password);
  await page.getByLabel('Confirmar senha', { exact: true }).fill('SenhaTeste124!');
  await expect(submit).toBeDisabled();
  await expect(page.getByText('As senhas não coincidem.')).toBeVisible();
  await page.getByLabel('Confirmar senha', { exact: true }).fill(password);
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByRole('heading', { name: 'Senha definida com sucesso' })).toBeVisible();
  expect(calls.filter(call => call.newPassword)).toHaveLength(1);
  expect(calls.every(call => call.oobCode === code)).toBe(true);
  await expect(page).toHaveURL(/\/ativar-conta$/);
  await expect(page.getByRole('link', { name: 'Entrar na loja' })).toHaveAttribute('href', '/minha-conta');
  await expect(page.getByLabel('Nova senha', { exact: true })).toHaveCount(0);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Link inválido ou expirado' })).toBeVisible();
});

test('expired, missing and wrong-operation links show branded recovery, never a password form', async ({ page }) => {
  const calls = await intercept(page, { wrongAction: true });
  await page.goto('/ativar-conta');
  await expect(page.getByRole('heading', { name: 'Link inválido ou expirado' })).toBeVisible();
  expect(calls).toHaveLength(0);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Link inválido ou expirado' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ir para minha conta' })).toHaveAttribute('href', '/minha-conta');
  await expect(page.getByLabel('Nova senha')).toHaveCount(0);
  expect(calls.every(call => !call.newPassword)).toBe(true);
});

test('activation handles code expiring between verification and submit, with mobile dark theme', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await intercept(page, { expireOnConfirm: true });
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Defina sua senha' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-store-theme', 'dark');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByLabel('Nova senha', { exact: true }).fill(password);
  await page.getByLabel('Confirmar senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Definir senha', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Link inválido ou expirado' })).toBeVisible();
  await expect(page.getByLabel('Nova senha')).toHaveCount(0);
});

test('network failure can be retried without burning the invitation', async ({ page }) => {
  let offline = true;
  await intercept(page, { failVerification: () => offline });
  await page.goto(link);
  const retry = page.getByRole('button', { name: 'Tentar novamente' });
  await expect(retry).toBeVisible();
  offline = false;
  await retry.click();
  await expect(page.getByRole('heading', { name: 'Defina sua senha' })).toBeVisible();
});
