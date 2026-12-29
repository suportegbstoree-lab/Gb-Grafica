import { test, expect, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { randomUUID } from 'node:crypto';
async function start(page: Page, store: string, role = 'admin') {
  const seed = await (await page.request.post('/__e2e/checkout-api/' + store + '/seed')).json();
  await page.goto('/__e2e/checkout?store=' + store + '&role=' + role);
  await page.getByLabel('Estação de impressão', { exact: true }).selectOption(seed.stationId);
  await page.getByLabel('Impressora de etiquetas', { exact: true }).selectOption('Térmica USB');
  return seed;
}
async function scan(page: Page, code: string) { await page.getByLabel('Código de rastreio ou número do pedido').fill(code); await page.getByLabel('Código de rastreio ou número do pedido').press('Enter'); }
const scannerInput = (page: Page) => page.getByLabel('Código de rastreio ou número do pedido');
const packedStatus = (page: Page) => page.getByRole('region', { name: 'Fila de impressão' }).getByText(/Pedido embalado\. Confira/);
const state = async (page: Page, store: string) => (await page.request.post('/__e2e/checkout-api/' + store + '/state')).json();

for (const units of [1, 2]) test(`tentativa liberada com 0/${units} unidades permite confirmar e reenviar após expirar, sem nova importação`, async ({ page }) => {
  if (units === 1) await page.setViewportSize({ width: 390, height: 844 });
  const store = randomUUID();
  const seed = await (await page.request.post('/__e2e/checkout-api/' + store + '/seed', { data: { unconfirmedRetry: true, units } })).json();
  await start(page, store); await scan(page, seed.barcode);
  if (units === 1) await expect(page.getByRole('button', { name: /Conferir mais uma unidade:/ })).toHaveCount(0);
  else await expect(page.getByRole('button', { name: /Conferir mais uma unidade:/ })).toBeDisabled();
  if (units === 2) await page.getByLabel('Registro da conferência física').fill('Impressora e fila conferidas: nada impresso');
  const releaseButton = page.getByRole('button', { name: 'Não foi impressa', exact: true });
  await expect(releaseButton).toBeEnabled();
  const rect = await releaseButton.boundingBox(); expect(rect).not.toBeNull();
  expect(rect!.y).toBeGreaterThanOrEqual(0); expect(rect!.y + rect!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  if (units === 1) expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Não foi impressa', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  if (units === 1) await expect(page.getByRole('button', { name: 'Tentar imprimir novamente', exact: true })).toBeEnabled();
  else {
    await expect(page.getByRole('button', { name: /Conferir mais uma unidade:/ })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Tentar imprimir novamente', exact: true })).toBeDisabled();
  }
  await page.reload(); await page.request.post('/__e2e/checkout-api/' + store + '/expire-retry');
  if (units === 1) await page.getByRole('button', { name: 'Tentar imprimir novamente', exact: true }).click();
  else for (let n = 1; n <= units; n++) {
    await page.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
    if (n < units) expect((await state(page, store)).jobCount).toBe(1);
  }
  await expect(page.getByText('Aguardando o agente de impressão. Não envie outra cópia.')).toBeVisible();
  expect((await state(page, store)).jobCount).toBe(2);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: {} });
  await expect(packedStatus(page)).toBeVisible(); await expect(scannerInput(page)).toBeEnabled();
  expect((await state(page, store)).orders.filter(order => order.packedDay)).toHaveLength(1);
});

test('bipar duas unidades abre conferência flutuante, exige duas confirmações e imprime sem nova aba e atualiza outro painel ao vivo', async ({ page, context }) => {
  const store = randomUUID(), seed = await start(page, store), dashboard = await context.newPage();
  await dashboard.goto('/__e2e/checkout?dashboard&store=' + store);
  await scan(page, seed.barcode);
  await expect(page.getByRole('heading', { name: 'Pedido teste' })).toBeVisible();
  const floating = page.getByRole('dialog', { name: 'Conferência do pedido', exact: true });
  await expect(floating).toBeVisible();
  await page.keyboard.type(seed.barcode + '\n');
  await expect(page.getByText('0/2 unidades conferidas')).toBeVisible();
  await page.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  expect((await state(page, store)).jobCount).toBe(0);
  await page.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  await expect(page.getByText('Aguardando o agente de impressão. Não envie outra cópia.')).toBeVisible();
  await page.reload(); await expect(page.getByText('Aguardando o agente de impressão. Não envie outra cópia.')).toBeVisible();
  expect((await state(page, store)).jobCount).toBe(1);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: {} });
  await expect(page.getByText('Pedido embalado. Confira se a etiqueta saiu corretamente antes de colar na embalagem.')).toBeVisible();
  await expect(dashboard.getByRole('article', { name: 'Pedidos embalados', exact: true }).getByTestId('metric-value')).toHaveText('1');
  const completed = (await state(page, store)).orders[0]; expect(completed.shippedDay).toBe(completed.packedDay); expect(completed.productionComplete).toBe(true);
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
  await page.getByRole('button', { name: 'Ver pedido', exact: true }).click();
  await page.getByRole('button', { name: 'Reimprimir etiqueta' }).click();
  expect((await state(page, store)).jobCount).toBe(1);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(2);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: {} });
  await expect(packedStatus(page)).toBeVisible();
  expect((await state(page, store)).orders.filter(order => order.packedDay)).toHaveLength(1);
});

test('falha e impressão incerta não embalam automaticamente; responsável resolve após conferência física', async ({ page }) => {
  const store = randomUUID(), seed = await start(page, store);
  await scan(page, seed.barcode);
  for (const n of [1, 2]) await page.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(1);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: { outcome: 'failed' } });
  await page.getByRole('button', { name: 'Ver falha', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Tentar imprimir novamente' })).toBeVisible();
  expect((await state(page, store)).orders[0].packedDay).toBeNull();
  await page.getByRole('button', { name: 'Tentar imprimir novamente' }).click();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(2);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: { outcome: 'uncertain' } });
  await expect(page.getByText('Impressões que precisam de um responsável', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tentar imprimir novamente' })).toBeHidden();
  expect((await state(page, store)).orders[0].packedDay).toBeNull();
  await page.getByRole('button', { name: 'Conferir impressão pendente', exact: true }).click();
  await page.getByLabel('Registro da conferência física').fill('Conferi na impressora e a etiqueta saiu');
  await page.getByRole('button', { name: 'Etiqueta foi impressa', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(packedStatus(page)).toBeVisible();
});

test('operador não tem gestão nem bypass e a conferência cabe na tela do celular', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const store = randomUUID(), seed = await start(page, store, 'operator'); await scan(page, seed.barcode);
  await expect(page.getByText('Configurar checkout e estações', { exact: true })).toBeHidden();
  await expect(page.getByLabel('Pular conferência de itens')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  expect((await state(page, store)).jobCount).toBe(0);
});

test('etiqueta avulsa sem CSV embala no painel e fica no histórico compartilhado para reimpressão', async ({ page, context }) => {
  const store = randomUUID(), seed = await start(page, store), viewer = await context.newPage();
  await viewer.goto('/__e2e/checkout?store=' + store + '&role=operator');
  await viewer.getByRole('button', { name: 'Embalados', exact: true }).click();
  await scan(page, seed.labelOnlyBarcode);
  await expect(page.getByText('Etiqueta avulsa', { exact: true })).toBeVisible();
  await expect(page.getByText('0/2 unidades conferidas')).toBeVisible();
  for (const n of [1, 2]) await page.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(1);
  expect((await state(page, store)).orders.find(order => order.barcode === seed.labelOnlyBarcode).packedDay).toBeNull();
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: {} });
  await expect(viewer.getByRole('region', { name: 'Histórico de embalados' })).toContainText(seed.labelOnlyBarcode);
  await page.getByRole('button', { name: 'Embalados', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Embalados', exact: true }).click();
  const history = page.getByRole('region', { name: 'Histórico de embalados' });
  await expect(history).toContainText('Etiqueta avulsa');
  await history.getByRole('button', { name: 'Abrir para reimprimir' }).click();
  await expect(page.getByRole('button', { name: 'Conferência', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Reimprimir etiqueta', exact: true }).click();
  expect((await state(page, store)).jobCount).toBe(1);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(2);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: {} });
  const orders = (await state(page, store)).orders;
  expect(orders.filter(order => order.packedDay)).toHaveLength(1);
  await viewer.goto('/__e2e/checkout?dashboard&store=' + store);
  await expect(viewer.getByRole('article', { name: 'Pedidos embalados', exact: true }).getByTestId('metric-value')).toHaveText('1');
  await viewer.getByLabel('Mostrar', { exact: true }).selectOption('all'); await expect(viewer.getByRole('row').filter({ hasText: seed.labelOnlyBarcode })).toContainText('Produção concluída');
});
test('etiqueta antiga sem quantidade bloqueia impressão e edição, mas permite visualizar o PDF', async ({ page }) => {
  const store = randomUUID(), seed = await start(page, store);
  await scan(page, seed.legacyLabelBarcode);
  await expect(page.getByText(/A quantidade não foi lida com segurança/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Imprimir etiqueta', exact: true })).toBeDisabled();
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage([300, 400]).drawText('3 unidades - Caderno com foto', { x: 20, y: 300, size: 12, font });
  await page.route('https://storage.googleapis.com/test/**', route => route.fulfill({ contentType: 'application/pdf', body: Buffer.from(pdfBytes) }));
  const pdfBytes = await pdf.save();
  await page.getByRole('button', { name: 'Visualizar etiqueta aqui', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Etiqueta em conferência', exact: true });
  await expect(preview.getByAltText('Etiqueta do pedido em conferência')).toBeVisible();
  expect((await state(page, store)).jobCount).toBe(0);
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Conferência do pedido', exact: true })).toBeVisible();
  await expect(page.getByLabel(/Quantidade · Caderno personalizado/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Salvar quantidades para conferência' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Imprimir etiqueta' })).toBeDisabled();
  expect((await state(page, store)).jobCount).toBe(0);
});

test('conferência flutuante mantém ações no viewport com muitos itens e pode minimizar sem perder a conferência', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const store = randomUUID();
  await page.request.post('/__e2e/checkout-api/' + store + '/seed', { data: { units: 30 } });
  const seed = await start(page, store);
  await scan(page, seed.labelOnlyBarcode);
  const modal = page.getByRole('dialog', { name: 'Conferência do pedido', exact: true });
  await expect(modal).toBeVisible();
  await modal.focus(); await page.keyboard.press('Shift+Tab');
  await expect(modal.getByRole('button', { name: 'Cancelar conferência', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(modal.getByRole('button', { name: 'Minimizar conferência', exact: true })).toBeFocused();
  const insideViewport = async (locator: ReturnType<Page['getByRole']>) => {
    const rect = await locator.boundingBox(); expect(rect).not.toBeNull();
    expect(rect!.y).toBeGreaterThanOrEqual(0); expect(rect!.y + rect!.height).toBeLessThanOrEqual(700);
    expect(rect!.x).toBeGreaterThanOrEqual(0); expect(rect!.x + rect!.width).toBeLessThanOrEqual(390);
  };
  await insideViewport(modal.getByRole('button', { name: 'Imprimir etiqueta', exact: true }));
  await modal.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  await expect(modal).toContainText('1/30 unidades conferidas');
  await expect(modal.getByTestId('expected-quantity')).toHaveText('× 30');
  await modal.getByRole('button', { name: /Conferir mais uma unidade:/ }).scrollIntoViewIfNeeded();
  await insideViewport(modal.getByRole('button', { name: 'Cancelar conferência', exact: true }));
  await page.screenshot({ path: test.info().outputPath('conferencia-flutuante-mobile.png') });
  await modal.getByRole('button', { name: 'Minimizar', exact: true }).click();
  await expect(modal).toBeHidden();
  await page.getByRole('button', { name: 'Retomar conferência', exact: true }).click();
  await expect(modal).toBeVisible(); await expect(modal).toContainText('1/30 unidades conferidas');
  const snapshot = await state(page, store);
  expect(snapshot.sessions[0].status).toBe('checking'); expect(snapshot.sessions[0].confirmed).toHaveLength(1); expect(snapshot.jobCount).toBe(0);
  await modal.getByRole('button', { name: 'Cancelar conferência', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(modal).toBeHidden();
  await expect(page.getByLabel('Código de rastreio ou número do pedido')).toBeFocused();
});

test('agente sem recibo de envio não marca embalado mesmo retornando sucesso', async ({ page }) => {
  const store = randomUUID(), seed = await start(page, store); await scan(page, seed.barcode);
  for (const n of [1, 2]) await page.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(1);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: { outcome: 'accepted', withoutSpool: true } });
  await expect(page.getByText('Impressões que precisam de um responsável', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Conferir impressão pendente', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Conferência do pedido' })).toContainText('não confirmou o envio');
  expect((await state(page, store)).orders[0].packedDay).toBeNull();
  await expect(page.getByRole('button', { name: 'Tentar imprimir novamente', exact: true })).toBeHidden();
});

test('pendência antiga permite continuar bipando, imprimir outro pedido e depois resolver a etiqueta anterior', async ({ page }) => {
  const store = randomUUID(), seed = await start(page, store);
  await scan(page, seed.barcode);
  for (const n of [1, 2]) await page.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(1);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: { withoutSpool: true } });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Conferir impressão pendente', exact: true })).toBeVisible();
  const scanner = page.getByLabel('Código de rastreio ou número do pedido');
  await expect(scanner).toBeEnabled(); await expect(scanner).toBeFocused();
  await page.keyboard.type(seed.labelOnlyBarcode + '\n');
  await expect(page.getByRole('dialog', { name: 'Conferência do pedido' })).toContainText(seed.labelOnlyBarcode);
  for (const n of [1, 2]) await page.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(2);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: {} });
  await expect(packedStatus(page)).toBeVisible(); await expect(scannerInput(page)).toBeEnabled();
  let snapshot = await state(page, store);
  expect(snapshot.orders.find(order => order.barcode === seed.labelOnlyBarcode).packedDay).toBeTruthy();
  expect(snapshot.orders.find(order => order.barcode === seed.barcode).packedDay).toBeNull();
  await scan(page, seed.barcode);
  await expect(page.getByRole('button', { name: 'Tentar imprimir novamente', exact: true })).toBeHidden();
  expect((await state(page, store)).jobCount).toBe(2);
  await page.getByLabel('Registro da conferência física').fill('Conferi a impressora e a fila: não saiu');
  await page.getByRole('button', { name: 'Não foi impressa', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Tentar imprimir novamente', exact: true })).toBeEnabled();
  snapshot = await state(page, store); expect(snapshot.jobCount).toBe(2);
  expect(snapshot.orders.find(order => order.barcode === seed.barcode).packedDay).toBeNull();
});

test('conferência agrupa unidades, aceita quantidade absoluta e permite desfazer antes de imprimir', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const store = randomUUID(), seed = await start(page, store);
  await scan(page, seed.labelOnlyBarcode);
  const modal = page.getByRole('dialog', { name: 'Conferência do pedido' });
  await expect(modal.getByTestId('expected-quantity')).toHaveCount(1);
  await expect(modal.getByTestId('expected-quantity')).toHaveText('× 2');
  const quantity = modal.getByRole('textbox', { name: /Quantidade conferida:/ });
  await expect(quantity).toHaveValue('0');
  await quantity.fill('1'); await quantity.press('Enter');
  await expect(quantity).toHaveValue('1');
  await expect(modal).toContainText('1/2 unidades conferidas');
  await modal.getByRole('button', { name: /Retirar unidade conferida:/ }).click();
  await expect(quantity).toHaveValue('0');
  expect((await state(page, store)).jobCount).toBe(0);
  await quantity.fill('9'); await quantity.press('Enter');
  await expect(modal.getByText('Use de 0 a 2.')).toBeVisible();
  expect((await state(page, store)).sessions[0].confirmed).toHaveLength(0);
  await page.screenshot({ path: test.info().outputPath('conferencia-agrupada-desktop.png') });
  await modal.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  await expect(modal).toContainText('1/2 unidades conferidas');
  await modal.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(1);
});

test('etiqueta de uma única unidade imprime ao bipar sem confirmação manual', async ({ page }) => {
  const store = randomUUID();
  await page.request.post('/__e2e/checkout-api/' + store + '/seed', { data: { units: 1 } });
  const seed = await start(page, store, 'operator');
  await scan(page, seed.labelOnlyBarcode);
  await expect(page.getByText('Aguardando o agente de impressão. Não envie outra cópia.')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Conferência do pedido' })).toHaveCount(0);
  await expect(scannerInput(page)).toBeFocused();
  expect((await state(page, store)).jobCount).toBe(1);
  expect((await state(page, store)).sessions[0].confirmed).toHaveLength(0);
  await page.reload();
  await expect(page.getByText('Aguardando o agente de impressão. Não envie outra cópia.')).toBeVisible();
  expect((await state(page, store)).jobCount).toBe(1);
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: {} });
  await expect(packedStatus(page)).toBeVisible();
});

test('bipagem contínua enfileira dois pedidos sem aguardar o agente e nunca duplica o mesmo rastreio', async ({ page }) => {
  const store = randomUUID();
  await page.request.post('/__e2e/checkout-api/' + store + '/seed', { data: { units: 1 } });
  const seed = await start(page, store, 'operator');
  await scan(page, seed.labelOnlyBarcode);
  await expect(scannerInput(page)).toBeFocused();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(1);
  await scan(page, seed.labelOnlyBarcode);
  await expect(page.getByRole('alert').filter({ hasText: 'Etiqueta já bipada' })).toContainText('Impressão em andamento');
  await expect(scannerInput(page)).toBeFocused();
  expect((await state(page, store)).jobCount).toBe(1);
  await scan(page, seed.barcode);
  for (const n of [1, 2]) await page.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  await expect(scannerInput(page)).toBeFocused();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(2);
  await expect(page.getByRole('region', { name: 'Fila de impressão' }).getByText(/Aguardando o agente de impressão/)).toHaveCount(2);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Fila de impressão' }).getByText(/Aguardando o agente de impressão/)).toHaveCount(2);
  await expect(scannerInput(page)).toBeEnabled();
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: {} });
  await page.request.post('/__e2e/checkout-api/' + store + '/mock-agent', { data: {} });
  await expect(packedStatus(page)).toHaveCount(2);
  expect((await state(page, store)).orders.filter(order => order.packedDay)).toHaveLength(2);
  await scan(page, seed.labelOnlyBarcode);
  await expect(page.getByRole('alert').filter({ hasText: 'Etiqueta já bipada' })).toContainText('Pedido já embalado e enviado');
  await scan(page, seed.barcode);
  await expect(page.getByRole('alert').filter({ hasText: 'Etiqueta já bipada' })).toContainText('pedido composto');
  expect((await state(page, store)).jobCount).toBe(2);
});

for (const single of [false, true]) test(`nota do comprador permanece visível no checkout ${single ? 'automático' : 'com conferência'}`, async ({ page }) => {
  const store = randomUUID();
  await page.request.post('/__e2e/checkout-api/' + store + '/seed', { data: { buyerNote: 'Eva — entregar embrulhado', singleWorksheet: single } });
  const seed = await start(page, store);
  await scan(page, seed.barcode);
  if (!single) {
    const dialog = page.getByRole('dialog', { name: 'Conferência do pedido' });
    await expect(dialog.getByText('Notas do comprador', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Eva — entregar embrulhado', { exact: true })).toBeVisible();
    for (let n = 0; n < 2; n++) await dialog.getByRole('button', { name: /Conferir mais uma unidade:/ }).click();
  }
  const queue = page.getByRole('region', { name: 'Fila de impressão' });
  await expect(queue.getByText('Eva — entregar embrulhado', { exact: true })).toBeVisible();
  await expect(scannerInput(page)).toBeEnabled();
  await expect.poll(async () => (await state(page, store)).jobCount).toBe(1);
});
