import { expect, test } from '@playwright/test';

const sections = [
  ['products', 'Gerenciar Produtos'], ['categories', 'Categorias e Navegação'],
  ['orders', 'Pedidos Recebidos'], ['shipment-labels', 'Etiquetas de postagem'],
  ['promotions', 'Gerenciar Promoções'], ['coupons', 'Cupons de desconto'],
  ['variation-types', 'Tipos de variação'], ['bundles', 'Pacotes de produtos'],
  ['branding', 'Identidade Visual'], ['fonts', 'Fontes da personalização'],
  ['config', 'Configurações do Site'], ['staff', 'Funcionários e permissões'],
  ['email', 'E-mails e campanhas'], ['operations', 'Operações'],
  ['documents', 'Gerar PDFs'], ['imported-labels', 'Etiquetas importadas'],
  ['production', 'Painel de produção'], ['checkout-orders', 'Checkout de pedidos'],
] as const;

for (const width of [1440, 390]) {
  test(`todas as áreas do admin mantêm título legível e cabem na tela de ${width}px`, async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width, height: 960 });
    const errors: string[] = []; page.on('pageerror', error => {
      // Rapid document navigation can close Vite's development reload socket before it opens.
      if (error.message !== 'WebSocket closed without opened.') errors.push(error.stack || error.message);
    });
    for (const [route, title] of sections) {
      await page.goto('/admin/' + route + '?pdf-queue');
      const main = page.locator('#admin-main');
      await expect(main.getByRole('heading', { level: 2 }).filter({ hasText: title }).first()).toBeVisible();
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), route).toBeLessThanOrEqual(width);
      expect.soft(await main.evaluate(node => node.scrollWidth <= node.clientWidth + 1), route).toBe(true);
      const text = await main.innerText();
      expect(text, route).not.toMatch(/Firebase Storage|Storage do projeto|Coordenadas do programa original|3 envios simultâneos/);
      if (['imported-labels', 'products', 'config', 'staff'].includes(route)) await page.screenshot({ path: test.info().outputPath(route + '-' + width + '.png') });
    }
    expect(errors).toEqual([]);
  });
}

test('menu organizado nomeia a classificação e a ajuda opcional abre pelo teclado', async ({ page }) => {
  await page.goto('/__e2e/admin');
  await page.getByRole('button', { name: 'Usar menu organizado', exact: true }).click();
  const nav = page.getByRole('navigation', { name: 'Seções administrativas' });
  await nav.getByRole('button', { name: 'Gerar PDF', exact: true }).click();
  await nav.getByRole('button', { name: 'Importar e classificar etiquetas', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/imported-labels/);
  await expect(page.getByRole('heading', { name: 'Etiquetas importadas', exact: true })).toBeVisible();
  await page.goto('/admin/staff');
  const summary = page.getByText('Sobre os avisos por e-mail', { exact: true });
  const help = page.locator('details').filter({ has: summary });
  await expect(help).not.toHaveAttribute('open');
  await summary.focus(); await page.keyboard.press('Enter');
  await expect(help).toHaveAttribute('open', '');
  await expect(help).toContainText('Você pode atualizar os acessos normalmente.');
});
