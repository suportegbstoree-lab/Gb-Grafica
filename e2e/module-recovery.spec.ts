import { test, expect } from '@playwright/test';

test('falha no módulo inicial exibe recuperação e recarregar conserva carrinho e rascunhos', async ({ page }) => {
  const pattern = '**/src/e2e/E2EHarness.tsx*';
  await page.route(pattern, route => route.fulfill({ status: 200, contentType: 'text/html', headers: { 'cache-control': 'no-store' }, body: '<!doctype html><html>Resposta incorreta</html>' }));
  await page.goto('/__e2e/admin');
  const notice = page.getByRole('alert'); await expect(notice).toContainText('Não foi possível carregar');
  await expect(notice).toContainText('Ctrl + Shift + R');
  await page.evaluate(async () => {
    localStorage.setItem('recovery-cart-check', 'carrinho preservado');
    await new Promise<void>((resolve, reject) => {
      const opening = indexedDB.open('gb-staff-pdf', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('workspace');
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const db = opening.result, tx = db.transaction('workspace', 'readwrite');
        tx.objectStore('workspace').put({ text: 'Arte preservada' }, ['recovery-fixture', 'draft']);
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error);
      };
    });
  });
  await page.unroute(pattern); await notice.getByRole('button', { name: 'Recarregar página', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Seções administrativas' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('recovery-cart-check'))).toBe('carrinho preservado');
  const draft = await page.evaluate(() => new Promise<unknown>((resolve, reject) => {
    const opening = indexedDB.open('gb-staff-pdf', 1);
    opening.onsuccess = () => { const db = opening.result, tx = db.transaction('workspace'), get = tx.objectStore('workspace').get(['recovery-fixture', 'draft']); get.onsuccess = () => resolve(get.result); tx.oncomplete = () => db.close(); };
    opening.onerror = () => reject(opening.error);
  }));
  expect(draft).toEqual({ text: 'Arte preservada' });
});

test('falha de importação durante o uso avisa sem recarregar, duplicar aviso ou apagar o formulário', async ({ page }) => {
  await page.goto('/__e2e/free-pdf');
  const name = page.getByLabel('Nome do trabalho', { exact: true }); await expect(name).toBeEnabled(); await name.fill('Pedido em andamento');
  await page.evaluate(() => { window.dispatchEvent(new Event('vite:preloadError')); window.dispatchEvent(new Event('vite:preloadError')); });
  const notice = page.locator('#gb-module-load-error'); await expect(notice).toHaveCount(1); await expect(notice).toBeVisible();
  await expect(name).toHaveValue('Pedido em andamento');
  await notice.getByRole('button', { name: 'Continuar nesta página', exact: true }).click();
  await expect(notice).toHaveCount(0); await expect(name).toHaveValue('Pedido em andamento');
});
