import test from 'node:test';
import assert from 'node:assert/strict';
import { productionDay, productionPeriod, productionMetrics, readProductionCsv, type ProductionOrder } from './workshopProduction';
const cols = { reference: 0, template: 1, marketplace: 2, deadline: 3 };
const code = 'BR123456789012A';
test('quantidades expandidas usam unidades distintas e reimportar mantém a identidade sem dados pessoais', () => {
  const rows = [0, 1].map(index => ({ index, row: ['P1', 'Modelo A', 'Shopee', '30/11/2026', code, 'Nome privado'] }));
  const a = readProductionCsv(rows, cols, row => row[4]);
  const b = readProductionCsv(rows, cols, row => row[4]);
  assert.deepEqual(a, b);
  assert.equal(a.orders.length, 1);
  assert.equal(a.orders[0].units.length, 2);
  assert.notEqual(a.units[0].unitKey, a.units[1].unitKey);
  assert.equal(JSON.stringify(a).includes('Nome privado'), false);
  assert.equal(a.orders[0].dueDay, '2026-11-30');
  const afterDelete = readProductionCsv(rows.slice(1), cols, row => row[4], a.units);
  assert.deepEqual(afterDelete.units[1], a.units[1]);
  // Filling a formerly blank tracking cell must not reuse the unit already assigned to another row.
  const late = readProductionCsv(rows, cols, row => row[4], { 1: a.units[0] });
  assert.notEqual(late.units[0].unitKey, late.units[1].unitKey);
  const repaired = readProductionCsv(rows, cols, row => row[4], { 0: a.units[0], 1: a.units[0] });
  assert.notEqual(repaired.units[0].unitKey, repaired.units[1].unitKey);
});
test('prazos inválidos ou conflitantes não são inventados, e rastreios vazios não viram pedidos', () => {
  const result = readProductionCsv([
    { index: 0, row: ['P', 'A', 'TikTok', '31/11/2026', code] },
    { index: 1, row: ['P', 'A', 'TikTok', '30/11/2026', code] },
    { index: 2, row: ['P', 'A', 'TikTok', '30/11/2026', ''] },
  ], cols, row => row[4]);
  assert.equal(result.orders[0].dueDay, null);
  assert.equal(result.missingBarcode, 1);
  assert.equal(result.missingDeadline, 1);
});
test('dia de São Paulo e semana civil preservam a fronteira entre meses e anos', () => {
  assert.equal(productionDay(Date.parse('2026-12-01T02:59:59Z')), '2026-11-30');
  assert.equal(productionDay(Date.parse('2026-12-01T03:00:00Z')), '2026-12-01');
  assert.deepEqual(productionPeriod('2027-01-01'), { week: '2026-12-28', month: '2027-01-01', yesterday: '2026-12-31', start: '2026-12-28' });
});
test('um pedido produzido hoje continua atrasado até o envio; pedidos únicos e datas manuais têm recortes próprios', () => {
  const order = (change: Partial<ProductionOrder> = {}) => ({ imported: true, cancelled: false, labels: [{ importId: 'active', revision: 'rev', number: 1 }], excludedLabels: [], dueDay: '2026-11-29',
    productionComplete: true, producedAt: Date.parse('2026-11-30T15:00Z'), packedDay: null, shippedDay: null, ...change } as ProductionOrder);
  const data = [order(), order({ dueDay: '2026-11-30', productionComplete: false, producedAt: null }),
    order({ dueDay: '2026-11-30', producedAt: Date.parse('2026-11-29T15:00Z'), packedDay: '2026-11-30', shippedDay: '2026-11-30' }),
    order({ dueDay: null, producedAt: null }), order({ cancelled: true }), order({ imported: false })];
  assert.deepEqual(productionMetrics(data, '2026-11-30'), { today: 2, designed: 1, printed: 1, pendingDesign: 1, pendingPack: 1, packed: 1, overdue: 1, shippedYesterday: 0, week: 1, month: 1, missingDates: 1 });
  assert.equal(productionMetrics([order({ shippedDay: '2026-11-30' })], '2026-11-30').overdue, 0);
  assert.equal(productionMetrics(data, '2026-12-01').designed, 0);
});

test('enviados ontem segue o dia civil de São Paulo, contando planilha e etiquetas avulsas sem cancelados', () => {
  const order = (change: Partial<ProductionOrder> = {}) => ({ imported: true, cancelled: false, producedAt: null,
    dueDay: null, packedDay: null, shippedDay: '2026-12-03', ...change } as ProductionOrder);
  const orders = [order(), order({ imported: false, labelCheckout: { manifest: 'etiqueta', items: [{ id: 'item', title: 'Caderno', quantity: 3 }], units: [0, 1, 2].map(id => ({ id: String(id), title: 'Caderno' })), reviewed: true } }),
    order({ shippedDay: '2026-12-02' }), order({ shippedDay: '2026-12-04' }),
    order({ shippedDay: null }), order({ cancelled: true }), order({ imported: false })];
  const before = productionDay(Date.parse('2026-12-03T23:59:59.999-03:00'));
  const after = productionDay(Date.parse('2026-12-04T00:00:00-03:00'));
  assert.equal(productionMetrics(orders, before).shippedYesterday, 1);
  assert.equal(after, '2026-12-04');
  assert.equal(productionPeriod(after).yesterday, '2026-12-03');
  assert.equal(productionMetrics(orders, after).shippedYesterday, 2);
});
test('a consulta inclui ontem em viradas de mês, semana, ano e fevereiro bissexto', () => {
  for (const [day, yesterday] of [['2024-01-01', '2023-12-31'], ['2026-06-01', '2026-05-31'],
    ['2024-03-01', '2024-02-29'], ['2026-03-01', '2026-02-28']]) {
    const period = productionPeriod(day);
    assert.equal(period.yesterday, yesterday);
    assert.ok(period.start <= yesterday, 'O listener deve carregar pedidos enviados ontem, mesmo fechados fora da semana/mês atual');
    const orders = [{ imported: true, cancelled: false, producedAt: null, dueDay: null, shippedDay: yesterday } as ProductionOrder];
    const metrics = productionMetrics(orders, day);
    assert.equal(metrics.shippedYesterday, 1);
    assert.equal(metrics.month, 0);
    if (day === '2024-01-01' || day === '2026-06-01') assert.equal(metrics.week, 0);
  }
});

test('embalagens de hoje contam pedidos únicos com prazo de hoje e excluem embalados, enviados e cancelados', () => {
  const day = '2026-12-27';
  const order = (change: Partial<ProductionOrder> = {}) => ({ imported: true, labels: [{ importId: 'active', revision: 'rev', number: 1 }], excludedLabels: [], dueDay: day, cancelled: false, packedDay: null, shippedDay: null, producedAt: null, ...change } as ProductionOrder);
  assert.equal(productionMetrics([order(), order({ productionComplete: true }), order({ packedDay: '2026-12-26' }), order({ shippedDay: day }), order({ cancelled: true }), order({ dueDay: '2026-12-26' }), order({ dueDay: null })], day).pendingPack, 2);
});

test('prazo em uma linha do pedido composto não é apagado por células vazias; divergência permanece inválida', () => {
  const rows = (dates: string[]) => dates.map((date, index) => ({ index, row: ['P', 'A', 'Shopee', date, code] }));
  assert.equal(readProductionCsv(rows(['', '29/12/2026', '']), cols, row => row[4]).orders[0].dueDay, '2026-12-29');
  assert.equal(readProductionCsv(rows(['29/12/2026', '30/12/2026', '29/12/2026']), cols, row => row[4]).orders[0].dueDay, null);
});
test('etiqueta bipada antiga nunca retorna a designs pendentes, mesmo com metadados históricos incompletos', () => {
  const day = '2026-12-29';
  const order = { imported: true, labels: [{ importId: 'active', revision: 'rev', number: 1 }], excludedLabels: [], dueDay: day, cancelled: false, packedDay: day, shippedDay: day, producedAt: null, productionComplete: false } as ProductionOrder;
  const values = productionMetrics([order], day);
  assert.equal(values.pendingDesign, 0);
  assert.equal(values.pendingPack, 0);
  assert.equal(values.packed, 1);
  assert.equal(productionMetrics([{...order, packedDay: null, shippedDay: null}], day).pendingDesign, 1);
});
