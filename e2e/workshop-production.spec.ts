import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { productionDay } from '../src/lib/workshopProduction';

const metric = (page: Page, name: string) => page.getByRole('article', { name, exact: true }).getByTestId('metric-value');
const code = 'BR123456789012A', other = 'BR123456789012B';
const today = () => productionDay();
async function seedLabels(page: Page, store: string, codes = [code, other]) {
  for (const barcode of codes) expect((await page.request.post('/__e2e/production-api/' + store + '/seed-label', { data: { barcode } })).ok()).toBeTruthy();
}
const yesterday = () => new Date(Date.parse(today() + 'T00:00Z') - 86400000).toISOString().slice(0, 10);
async function importCsv(page: Page, store: string, content: string) {
  await page.goto('/__e2e/staff-pdf?batches&production-store=' + store);
  await page.getByRole('button', { name: 'Planilha e CSV', exact: true }).click();
  await page.getByLabel('Arquivo CSV', { exact: true }).setInputFiles({ name: 'producao.csv', mimeType: 'text/csv', buffer: Buffer.from(content) });
}
async function generate(page: Page, count: number) {
  await page.getByRole('button', { name: 'Enviar todos os pedidos válidos à fila', exact: true }).click();
  await page.getByRole('button', { name: 'Revisar fila principal', exact: true }).click();
  await page.getByRole('button', { name: 'Processar fila', exact: true }).click();
  await expect(page.getByRole('article').filter({ hasText: 'Concluído' })).toHaveCount(count, { timeout: 60000 });
}
async function confirm(page: Page) {
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar registro', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
}
test('planilha, consolidados e registros manuais atualizam duas telas sem recarregar e sem contar quantidades como pedidos', async ({ page, context }) => {
  test.setTimeout(90000);
  const store = randomUUID(), viewer = await context.newPage(), packer = await context.newPage();
  await viewer.goto('/__e2e/production?production-role=view&production-store=' + store);
  await packer.goto('/__e2e/production?production-role=pack&production-store=' + store);
  await expect(metric(viewer, 'Pedidos para hoje')).toHaveText('0');
  await seedLabels(page, store);
  const csv = `pedido_plataforma,af_clean,nome,barcode,prazo_envio,quantidade_itens\nP1,Kit de teste_template,Ana,${code},${yesterday()},2\nP2,Kit de teste_template,Bia,${other},${today()},1`;
  await importCsv(page, store, csv);
  await expect(page.getByRole('region', { name: 'Sincronização da produção' })).toContainText('2 pedido(s) sincronizado(s)');
  for (const panel of [viewer, packer]) {
    await expect(metric(panel, 'Pedidos para hoje')).toHaveText('1');
    await expect(metric(panel, 'Designs a fazer')).toHaveText('1');
    await expect(metric(panel, 'Pedidos atrasados')).toHaveText('1');
  }
  await generate(page, 3);
  for (const panel of [viewer, packer]) {
    await expect(metric(panel, 'Designs feitos')).toHaveText('2');
    await expect(metric(panel, 'Pedidos impressos')).toHaveText('2');
    await expect(metric(panel, 'Designs a fazer')).toHaveText('0');
    await expect(metric(panel, 'Pedidos atrasados')).toHaveText('1');
  }
  const row = packer.getByRole('row').filter({ hasText: code });
  await row.getByRole('button', { name: 'Marcar embalado', exact: true }).click(); await confirm(packer);
  await expect(metric(viewer, 'Pedidos embalados')).toHaveText('1');
  await row.getByRole('button', { name: 'Marcar enviado', exact: true }).click(); await confirm(packer);
  await expect(metric(viewer, 'Pedidos atrasados')).toHaveText('0');
  await expect(metric(viewer, 'Pedidos enviados na semana')).toHaveText('1');
  await expect(metric(viewer, 'Pedidos enviados no mês')).toHaveText('1');
  await viewer.reload();
  await expect(metric(viewer, 'Pedidos impressos')).toHaveText('2');
  await expect(metric(viewer, 'Pedidos enviados no mês')).toHaveText('1');
  await page.getByRole('button', { name: 'Planilha e CSV', exact: true }).click();
  await page.getByLabel('Arquivo CSV', { exact: true }).setInputFiles({ name: 'reimportado.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.getByRole('region', { name: 'Sincronização da produção' })).toContainText('2 pedido(s) sincronizado(s)');
  await expect(metric(viewer, 'Pedidos impressos')).toHaveText('2');
  await expect(metric(viewer, 'Pedidos para hoje')).toHaveText('1');
  await expect(viewer.getByRole('button', { name: 'Marcar enviado', exact: true })).toHaveCount(0);
  await viewer.close(); await packer.close();
});
test('falha na sincronização não bloqueia a geração e a nova tentativa recupera a conclusão já registrada', async ({ page, context }) => {
  test.setTimeout(60000);
  const store = randomUUID(), viewer = await context.newPage();
  await viewer.goto('/__e2e/production?production-role=view&production-store=' + store);
  await page.route('**/__e2e/production-api/*/import', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Sincronização indisponível"}' }));
  await importCsv(page, store, `pedido_plataforma,af_clean,nome,barcode,prazo_envio\nP1,Kit de teste_template,Ana,${code},${today()}`);
  await expect(page.getByRole('region', { name: 'Sincronização da produção' })).toContainText('A geração de PDFs continua disponível');
  await generate(page, 1);
  await expect(metric(viewer, 'Pedidos impressos')).toHaveText('0');
  await page.unroute('**/__e2e/production-api/*/import');
  await page.getByRole('button', { name: 'Planilha e CSV', exact: true }).click();
  await page.getByRole('button', { name: 'Tentar sincronizar produção', exact: true }).click();
  await expect(metric(viewer, 'Pedidos impressos')).toHaveText('1');
  await expect(metric(viewer, 'Designs a fazer')).toHaveText('0');
  await viewer.close();
});
test('registros manuais podem ser desfeitos e a apresentação mantém os indicadores legíveis no celular', async ({ page }) => {
  const store = randomUUID();
  await seedLabels(page, store, [code]);
  const imported = await page.request.post('/__e2e/production-api/' + store + '/import', { data: { orders: [{ barcode: code, reference: 'P1', dueDay: yesterday(), units: ['["modelo",0]'] }] } });
  expect(imported.ok()).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/__e2e/production?production-store=' + store);
  await expect(metric(page, 'Pedidos atrasados')).toHaveText('1');
  const row = page.getByRole('row').filter({ hasText: code });
  const selectPage = page.getByRole('checkbox', { name: 'Selecionar pedidos desta página', exact: true });
  await selectPage.check(); await expect(row.getByRole('checkbox')).toBeChecked();
  await selectPage.uncheck(); await expect(row.getByRole('checkbox')).not.toBeChecked();
  await row.getByRole('button', { name: 'Marcar enviado', exact: true }).click(); await confirm(page);
  await expect(metric(page, 'Pedidos enviados no mês')).toHaveText('1');
  await page.getByLabel('Mostrar', { exact: true }).selectOption('all');
  await row.getByRole('button', { name: 'Desfazer registro', exact: true }).click(); await confirm(page);
  await expect(metric(page, 'Pedidos enviados no mês')).toHaveText('0');
  await expect(metric(page, 'Pedidos atrasados')).toHaveText('1');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Modo apresentação', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sair da apresentação', exact: true })).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(metric(page, 'Pedidos para hoje')).toBeVisible();
});

test('o painel abre no submenu Gerar PDF e a oficina continua acessível', async ({ page }) => {
  await page.goto('/admin/production?production-store=' + randomUUID());
  await expect(page.getByRole('heading', { name: 'Painel de produção', exact: true })).toBeVisible();
  await expect(metric(page, 'Pedidos para hoje')).toHaveText('0');
  const nav = page.getByRole('navigation', { name: 'Seções administrativas', exact: true });
  const link = nav.getByRole('button', { name: 'Painel de produção', exact: true });
  if (!(await link.isVisible())) await nav.getByRole('button', { name: 'Gerar PDF', exact: true }).click();
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('aria-current', 'page');
});

test('painel exclui pedidos sem etiqueta ativa e inclui pedidos após vínculo tardio', async ({ page }) => {
  const store = randomUUID(), base = '/__e2e/production-api/' + store;
  await page.request.post(base + '/import', { data: { orders: [{ barcode: code, reference: 'Pedido antigo', dueDay: today(), units: ['["modelo",0]'] }] } });
  await page.goto('/__e2e/production?production-store=' + store);
  const row = page.getByRole('row').filter({ hasText: code });
  await expect(row).toHaveCount(0);
  await expect(metric(page, 'Pedidos para hoje')).toHaveText('0');
  await page.request.post(base + '/seed-label', { data: { barcode: code } });
  await page.getByRole('button', { name: 'Atualizar vínculos de etiquetas', exact: true }).click();
  await expect(row).toContainText('Etiqueta vinculada');
  await expect(page.getByRole('status').filter({ hasText: '1 de 1 pedido(s) com etiqueta ativa vinculada' })).toBeVisible();
  await expect(metric(page, 'Pedidos para hoje')).toHaveText('1');
  await expect(metric(page, 'Pedidos embalados')).toHaveText('0');
  await expect(metric(page, 'Pedidos impressos')).toHaveText('0');
});

test('designs manuais atualizam entre telas e a apresentação ocupa toda a tela', async ({ page, context }) => {
  const store = randomUUID(), base = '/__e2e/production-api/' + store, otherPanel = await context.newPage();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/__e2e/production?production-store=' + store);
  await otherPanel.goto('/__e2e/production?production-role=view&production-store=' + store);
  await expect(metric(page, 'Designs manuais a fazer')).toHaveText('0');
  const seed = (data: object) => page.request.post(base + '/seed-manual', { data });
  expect((await seed({ barcode: code, dueDay: yesterday(), number: 1 })).ok()).toBe(true);
  for (const panel of [page, otherPanel]) { await expect(metric(panel, 'Designs manuais a fazer')).toHaveText('1'); await expect(metric(panel, 'Designs manuais atrasados')).toHaveText('1'); }
  await seed({ barcode: code, dueDay: yesterday(), number: 2 }); // Same shipping label reimported.
  await expect(metric(otherPanel, 'Designs manuais a fazer')).toHaveText('1');
  await seed({ barcode: code, dueDay: yesterday(), done: true, number: 1 });
  for (const panel of [page, otherPanel]) { await expect(metric(panel, 'Designs manuais a fazer')).toHaveText('0'); await expect(metric(panel, 'Designs manuais feitos hoje')).toHaveText('1'); await expect(metric(panel, 'Designs manuais atrasados')).toHaveText('0'); }
  await page.getByRole('button', { name: 'Modo apresentação', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Painel de produção', exact: true });
  const layout = await panel.evaluate(node => { const r = node.getBoundingClientRect(), last = node.querySelector('.production-summary')!.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, bottom: last.bottom, viewport: innerHeight, scroll: node.scrollHeight, client: node.clientHeight }; });
  expect(layout.x).toBe(0); expect(layout.y).toBe(0); expect(layout.width).toBe(1920); expect(layout.height).toBe(1080);
  expect(layout.bottom).toBeGreaterThan(1000); expect(layout.scroll).toBeLessThanOrEqual(layout.client + 1);
  await page.screenshot({ path: test.info().outputPath('producao-apresentacao.png') });
  await page.getByRole('button', { name: 'Sair da apresentação', exact: true }).click();
  await expect(page.getByRole('table')).toBeVisible(); await otherPanel.close();
});


for (const [day, previous, width] of [['2026-12-04', '2026-12-03', 1920], ['2024-01-01', '2023-12-31', 390]] as const) {
  test(`enviados ontem muda à meia-noite e acompanha registros em duas telas em ${day}`, async ({ page, context }) => {
    const store = randomUUID(), base = '/__e2e/production-api/' + store;
    await page.clock.setFixedTime(new Date(previous + 'T23:59:59.999-03:00'));
    await seedLabels(page, store);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1080 });
    expect((await page.request.post(base + '/import', { data: { orders: [code, other].map((barcode, index) => ({ barcode, reference: 'Envio ' + index, dueDay: previous, units: ['["modelo",0]'] })) } })).ok()).toBe(true);
    await page.goto('/__e2e/production?production-store=' + store);
    await page.getByLabel('Mostrar', { exact: true }).selectOption('all');
    const row = page.getByRole('row').filter({ hasText: code });
    await row.getByRole('button', { name: 'Marcar enviado', exact: true }).click(); await confirm(page);
    await expect(metric(page, 'Pedidos enviados ontem')).toHaveText('0');
    await page.clock.setFixedTime(new Date(day + 'T00:00:00-03:00'));
    await expect(metric(page, 'Pedidos enviados ontem')).toHaveText('1');
    await expect(page.getByRole('article', { name: 'Pedidos enviados ontem', exact: true })).toContainText(previous.split('-').reverse().join('/'));
    const viewer = await context.newPage(); await viewer.clock.setFixedTime(new Date(day + 'T00:00:00-03:00'));
    await viewer.goto('/__e2e/production?production-role=view&production-store=' + store);
    await expect(metric(viewer, 'Pedidos enviados ontem')).toHaveText('1');
    await page.getByRole('row').filter({ hasText: other }).getByRole('button', { name: 'Marcar enviado', exact: true }).click(); await confirm(page);
    await expect(metric(viewer, 'Pedidos enviados ontem')).toHaveText('1'); // Today's shipment is not yesterday's.
    await row.getByRole('button', { name: 'Desfazer registro', exact: true }).click(); await confirm(page);
    for (const panel of [page, viewer]) await expect(metric(panel, 'Pedidos enviados ontem')).toHaveText('0');
    await page.getByLabel('Data do registro', { exact: true }).fill(previous);
    await row.getByRole('button', { name: 'Marcar enviado', exact: true }).click(); await confirm(page);
    for (const panel of [page, viewer]) await expect(metric(panel, 'Pedidos enviados ontem')).toHaveText('1');
    if (day === '2024-01-01') {
      await expect(metric(page, 'Pedidos enviados na semana')).toHaveText('1');
      await expect(metric(page, 'Pedidos enviados no mês')).toHaveText('1');
    }
    await page.getByRole('button', { name: 'Modo apresentação', exact: true }).click();
    await expect(metric(page, 'Pedidos enviados ontem')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: test.info().outputPath('producao-enviados-ontem.png'), fullPage: true });
    await viewer.close();
  });
}

test('detalha os pedidos dos cartões fora da apresentação, incluindo rastreios manuais', async ({ page }) => {
  const store = randomUUID(), base = '/__e2e/production-api/' + store;
  await seedLabels(page, store);
  await page.request.post(base + '/import', { data: { orders: [
    { barcode: code, reference: 'P-HOJE', dueDay: today(), units: ['["modelo",0]'] },
    { barcode: other, reference: 'P-ATRASADO', dueDay: yesterday(), units: ['["modelo",0]'] }
  ] } });
  await page.request.post(base + '/seed-manual', { data: { barcode: '0123456789012345', dueDay: yesterday() } });
  await page.goto('/__e2e/production?production-store=' + store);
  await expect(metric(page, 'Pedidos para hoje')).toHaveText('1');
  await page.getByRole('button', { name: 'Ver pedidos: Pedidos para hoje', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Pedidos para hoje', exact: true });
  await expect(modal).toContainText('P-HOJE'); await expect(modal).toContainText(code); await expect(modal).not.toContainText(other);
  await modal.getByLabel('Buscar pedido ou rastreio').fill('inexistente');
  await expect(modal).toContainText('Nenhum pedido neste filtro.');
  await page.keyboard.press('Escape'); await expect(modal).toBeHidden();
  await expect(metric(page, 'Pedidos a ser embalados hoje')).toHaveText('1');
  await page.getByRole('button', { name: 'Ver pedidos: Pedidos a ser embalados hoje', exact: true }).click();
  const packing = page.getByRole('dialog', { name: 'Pedidos a ser embalados hoje', exact: true });
  await expect(packing).toContainText('P-HOJE'); await expect(packing).not.toContainText(other);
  await packing.getByRole('button', { name: 'Fechar', exact: true }).click();
  await page.getByRole('button', { name: 'Ver pedidos: Designs manuais atrasados', exact: true }).click();
  const manual = page.getByRole('dialog', { name: 'Designs manuais atrasados' });
  await expect(manual).toContainText('0123456789012345');
  await manual.getByRole('button', { name: 'Fechar', exact: true }).click();
  await page.getByRole('button', { name: 'Modo apresentação', exact: true }).click();
  await expect(page.getByRole('button', { name: /Ver pedidos:/ })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sair da apresentação', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Ver pedidos: Pedidos para hoje', exact: true })).toBeVisible();
});
