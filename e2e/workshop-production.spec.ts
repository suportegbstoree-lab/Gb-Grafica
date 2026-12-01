import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { productionDay } from '../src/lib/workshopProduction';

const metric = (page: Page, name: string) => page.getByRole('article', { name, exact: true }).getByTestId('metric-value');
const code = 'BR123456789012A', other = 'BR123456789012B';
const today = () => productionDay();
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
  const imported = await page.request.post('/__e2e/production-api/' + store + '/import', { data: { orders: [{ barcode: code, reference: 'P1', dueDay: yesterday(), units: ['["modelo",0]'] }] } });
  expect(imported.ok()).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/__e2e/production?production-store=' + store);
  await expect(metric(page, 'Pedidos atrasados')).toHaveText('1');
  const row = page.getByRole('row').filter({ hasText: code });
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

test('painel vincula retroativamente etiquetas já enviadas sem reimportar a planilha nem alterar indicadores', async ({ page }) => {
  const store = randomUUID(), base = '/__e2e/production-api/' + store;
  await page.request.post(base + '/import', { data: { orders: [{ barcode: code, reference: 'Pedido antigo', dueDay: today(), units: ['["modelo",0]'] }] } });
  await page.goto('/__e2e/production?production-store=' + store);
  const row = page.getByRole('row').filter({ hasText: code });
  await expect(row).toContainText('Sem etiqueta ativa vinculada');
  await page.request.post(base + '/seed-label', { data: { barcode: code } });
  await page.getByRole('button', { name: 'Atualizar vínculos de etiquetas', exact: true }).click();
  await expect(row).toContainText('Etiqueta vinculada');
  await expect(page.getByRole('status').filter({ hasText: '1 de 1 pedido(s) com etiqueta ativa vinculada' })).toBeVisible();
  await expect(metric(page, 'Pedidos para hoje')).toHaveText('1');
  await expect(metric(page, 'Pedidos embalados')).toHaveText('0');
  await expect(metric(page, 'Pedidos impressos')).toHaveText('0');
});
