import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
async function start(page: Page, store: string, role = 'admin') {
  const seed = await (await page.request.post('/__e2e/checkout-api/' + store + '/seed')).json();
  await page.goto('/__e2e/checkout?store=' + store + '&role=' + role);
  await page.getByLabel('Estação de impressão', { exact: true }).selectOption(seed.stationId);
  await page.getByLabel('Impressora de etiquetas', { exact: true }).selectOption('Térmica USB');
  return seed;
}
async function scan(page: Page, code: string) { await page.getByLabel('Código de rastreio ou número do pedido').fill(code); await page.getByLabel('Código de rastreio ou número do pedido').press('Enter'); }
const state = async (page: Page, store: string) => (await page.request.post('/__e2e/checkout-api/' + store + '/state')).json();

test('bipar duas unidades exige duas confirmações, imprime sem popups e atualiza outro painel ao vivo', async ({ page, context }) => {
  const store = randomUUID(), seed = await start(page, store), dashboard = await context.newPage();
  await dashboard.goto('/__e2e/checkout?dashboard&store=' + store);
  await scan(page, seed.barcode);
  await expect(page.getByRole('heading', { name: 'Pedido teste' })).toBeVisible();
  await scan(page, seed.barcode); await expect(page.getByText('0/2 unidades conferidas')).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar unidade 1', exact: true }).click();
  expect((await state(page, store)).jobCount).toBe(0);
  await page.getByRole('button', { name: 'Confirmar unidade 2', exact: true }).click();
  await expect(page.getByText('Aguardando o agente de impressão. Não envie outra cópia.')).toBeVisible();
  await page.reload(); await expect(page.getByText('Aguardando o agente de impressão. Não envie outra cópia.')).toBeVisible();
  expect((await state(page, store)).jobCount).toBe(1);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: {} });
  await expect(page.getByText('Pedido embalado. Confira se a etiqueta saiu corretamente antes de colar na embalagem.')).toBeVisible();
  await expect(dashboard.getByRole('article', { name: 'Pedidos embalados', exact: true }).getByTestId('metric-value')).toHaveText('1');
  expect((await state(page, store)).orders[0].shippedDay).toBeNull();
  expect(context.pages()).toHaveLength(2);
});

test('pular conferência requer senha e liberação exposta; reimprimir é explícito e preserva o contador', async ({ page }) => {
  const store = randomUUID(), seed = await start(page, store);
  await page.getByText('Configurar checkout e estações', { exact: true }).click();
  await page.getByLabel('Senha para pular conferência', { exact: true }).fill('segredo-123');
  await page.getByRole('button', { name: 'Salvar senha', exact: true }).click();
  await page.getByLabel('Pular conferência de itens').click();
  const modal = page.getByRole('dialog', { name: 'Autorizar pular conferência' });
  await modal.getByLabel('Senha de autorização').fill('errada'); await modal.getByRole('button', { name: 'Autorizar por 15 minutos' }).click();
  await expect(modal.getByRole('alert')).toHaveText('Senha de conferência incorreta.');
  await modal.getByLabel('Senha de autorização').fill('segredo-123'); await modal.getByRole('button', { name: 'Autorizar por 15 minutos' }).click();
  await expect(modal).toBeHidden(); await expect(page.getByText(/Liberado por 15 min/)).toBeVisible();
  await scan(page, seed.barcode);
  await expect(page.getByText('Aguardando o agente de impressão. Não envie outra cópia.')).toBeVisible();
  expect((await state(page, store)).sessions[0].confirmed).toHaveLength(0);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: {} });
  await page.getByRole('button', { name: 'Reimprimir etiqueta' }).click();
  expect((await state(page, store)).jobCount).toBe(1);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(2);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: {} });
  await expect(page.getByRole('button', { name: 'Próximo pedido' })).toBeVisible();
  expect((await state(page, store)).orders.filter(order => order.packedDay)).toHaveLength(1);
});

test('falha e impressão incerta não embalam automaticamente; responsável resolve após conferência física', async ({ page }) => {
  const store = randomUUID(), seed = await start(page, store);
  await scan(page, seed.barcode);
  for (const n of [1, 2]) await page.getByRole('button', { name: 'Confirmar unidade ' + n, exact: true }).click();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(1);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: { outcome: 'failed' } });
  await expect(page.getByRole('button', { name: 'Tentar imprimir novamente' })).toBeVisible();
  expect((await state(page, store)).orders[0].packedDay).toBeNull();
  await page.getByRole('button', { name: 'Tentar imprimir novamente' }).click();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(2);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: { outcome: 'uncertain' } });
  await expect(page.getByText('Impressões que precisam de um responsável', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tentar imprimir novamente' })).toBeHidden();
  expect((await state(page, store)).orders[0].packedDay).toBeNull();
  await page.getByLabel('Registro da conferência física').fill('Conferi na impressora e a etiqueta saiu');
  await page.getByRole('button', { name: 'Etiqueta foi impressa', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Próximo pedido' })).toBeVisible();
});

test('operador não tem gestão nem bypass e a conferência cabe na tela do celular', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const store = randomUUID(), seed = await start(page, store, 'operator'); await scan(page, seed.barcode);
  await expect(page.getByText('Configurar checkout e estações', { exact: true })).toBeHidden();
  await expect(page.getByLabel('Pular conferência de itens')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Confirmar unidade 1', exact: true }).click();
  expect((await state(page, store)).jobCount).toBe(0);
});
