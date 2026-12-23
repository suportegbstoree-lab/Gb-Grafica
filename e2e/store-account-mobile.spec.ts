import { expect, test, type Page } from '@playwright/test';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
const menu = (page: Page) => page.locator('.store-mobile-account');
async function account(page: Page, guest = false) {
  await page.goto('/__e2e/store' + (guest ? '?guest' : ''));
  await menu(page).locator('summary').tap(); await menu(page).locator('summary').focus();
  await expect(menu(page)).toHaveAttribute('open', '');
}
// Reproduce touch browsers that blur the summary without focusing the tapped action.
async function blurBeforeTap(page: Page) {
  await page.evaluate(() => document.addEventListener('pointerdown', event => {
    if ((event.target as Element).closest('.store-mobile-account-panel :is(a,button)')) (document.activeElement as HTMLElement)?.blur();
  }, { capture: true }));
}

test('Minha conta recebe o toque mesmo quando o navegador remove o foco antes do clique', async ({ page }) => {
  await account(page); await blurBeforeTap(page);
  await menu(page).getByRole('link', { name: 'Minha conta', exact: true }).tap();
  await expect(page).toHaveURL(/\/minha-conta$/);
  await expect(page.getByRole('heading', { name: 'Minha conta', exact: true })).toBeInViewport();
});

test('Entrar aciona o provedor durante o gesto do usuário mesmo com blur sem próximo foco', async ({ page }) => {
  await account(page, true); await blurBeforeTap(page);
  await menu(page).getByRole('button', { name: 'Entrar', exact: true }).tap();
  await page.getByRole('button', { name: 'Entrar com Google', exact: true }).tap();
  await expect(page.getByTestId('e2e-signin-attempts')).toHaveText('1');
  await expect(page.getByTestId('e2e-signin-activated')).toHaveText('true');
  await menu(page).locator('summary').tap();
  await expect(menu(page).getByRole('link', { name: 'Minha conta', exact: true })).toBeVisible();
});

test('menu fecha por toque fora, Escape e navegação por teclado, sem perder as ações internas', async ({ page }) => {
  await account(page); await page.locator('.store-header').tap({ position: { x: 8, y: 8 } });
  await expect(menu(page)).not.toHaveAttribute('open', '');
  await menu(page).locator('summary').tap(); await menu(page).locator('summary').focus(); await page.keyboard.press('Escape');
  await expect(menu(page)).not.toHaveAttribute('open', ''); await expect(menu(page).locator('summary')).toBeFocused();
  await menu(page).locator('summary').tap(); await menu(page).getByRole('link', { name: 'Minha conta', exact: true }).focus();
  await expect(menu(page)).toHaveAttribute('open', '');
  await page.getByRole('button', { name: 'Abrir carrinho', exact: true }).focus(); await expect(menu(page)).not.toHaveAttribute('open', '');
});

test('uma falha do provedor mostra aviso e permite repetir o login', async ({ page }) => {
  await page.goto('/__e2e/store?guest&login-error=auth%2Fpopup-blocked');
  await menu(page).locator('summary').tap(); await blurBeforeTap(page);
  await menu(page).getByRole('button', { name: 'Entrar', exact: true }).tap();
  await page.getByRole('button', { name: 'Entrar com Google', exact: true }).tap();
  await expect(page.getByRole('alert')).toContainText('O navegador bloqueou o login');
  await expect(page.getByRole('button', { name: 'Entrar com Google', exact: true })).toBeEnabled();
});
