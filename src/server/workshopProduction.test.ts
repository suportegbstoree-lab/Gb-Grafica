import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { memoryFirestore } from '../../test/helpers/memoryFirestore';
import { importProductionOrders, productionBinding, productionOrderId, newProductionEvent, productionEventId, applyProductionEvent, prepareProductionExclusions, productionLabelKey, workshopProductionRouter } from './workshopProduction';
import { PRODUCTION_ORDERS, PRODUCTION_EVENTS, productionMetrics, type ProductionOrder } from '../lib/workshopProduction';
const barcode = 'BR123456789012A', first = JSON.stringify(['modelo', 0]), second = JSON.stringify(['modelo', 1]);
const now = Date.parse('2026-11-30T15:00Z');
const row = { barcode, reference: 'Pedido 1', dueDay: '2026-11-29', units: [first, second] };
const orderPath = PRODUCTION_ORDERS + '/' + productionOrderId(barcode);
async function event(memory: ReturnType<typeof memoryFirestore>, id: string, keys: string[], timestamp = now) {
  const ref = memory.db.collection(PRODUCTION_EVENTS).doc(productionEventId(id, 'fingerprint'));
  await ref.set(newProductionEvent(id, 'fingerprint', keys.map(unitKey => productionBinding({ barcode, unitKey }, barcode)!), timestamp));
  await applyProductionEvent(memory.db, ref.id, now);
  return ref;
}
test('importação é idempotente por rastreio, consolidados parciais unem unidades, e reimpressões não contam novamente', async () => {
  const memory = memoryFirestore();
  await importProductionOrders(memory.db, [row], now);
  await importProductionOrders(memory.db, [row], now);
  assert.equal(memory.docs.size, 1);
  assert.equal(memory.docs.get(orderPath)!.version, 1, 'Reimportar os mesmos dados não invalida registros manuais concorrentes');
  await event(memory, 'lote-1', [first], now - 1000);
  assert.equal(memory.docs.get(orderPath)!.productionComplete, false);
  const ref = await event(memory, 'lote-2', [second]);
  const ready = memory.docs.get(orderPath)!;
  assert.equal(ready.productionComplete, true);
  assert.equal(ready.producedAt, now);
  await applyProductionEvent(memory.db, ref.id, now + 86400000);
  await event(memory, 'lote-refeito', [first, second], now + 86400000);
  await importProductionOrders(memory.db, [row], now + 86400000);
  assert.equal(memory.docs.get(orderPath)!.producedAt, now);
  assert.equal(Object.keys(memory.docs.get(orderPath)!.completed).length, 2);
  const metrics = productionMetrics([{ ...memory.docs.get(orderPath), id: productionOrderId(barcode) } as ProductionOrder], '2026-11-30');
  assert.equal(metrics.printed, 1); assert.equal(metrics.overdue, 1);
});
test('um consolidado anterior à sincronização da planilha preserva a data real e não inventa quantidade ou prazo', async () => {
  const memory = memoryFirestore();
  await event(memory, 'antes-da-planilha', [first, second], now - 86400000);
  assert.equal(memory.docs.get(orderPath)!.imported, false);
  assert.equal(memory.docs.get(orderPath)!.productionComplete, false);
  await importProductionOrders(memory.db, [row], now);
  assert.equal(memory.docs.get(orderPath)!.producedAt, now - 86400000);
  assert.equal((memory.docs.get(orderPath)!.required as string[]).length, 2);
});
test('recibos persistidos retomam após falha e duas conclusões concorrentes preservam todas as unidades', async () => {
  const memory = memoryFirestore();
  await importProductionOrders(memory.db, [row], now);
  const ref = memory.db.collection(PRODUCTION_EVENTS).doc('falha');
  await ref.set(newProductionEvent('lote', 'fingerprint', [productionBinding({ barcode, unitKey: first }, barcode)!], now));
  const broken = { collection: memory.db.collection, runTransaction: async () => { throw new Error('indisponível'); } } as any;
  await assert.rejects(() => applyProductionEvent(broken, ref.id, now), /indisponível/);
  assert.equal(memory.docs.get(PRODUCTION_EVENTS + '/falha')!.state, 'pending');
  await Promise.all([applyProductionEvent(memory.db, ref.id, now), event(memory, 'outro', [second])]);
  assert.equal(memory.docs.get(orderPath)!.productionComplete, true);
});
test('cancelar todas as etiquetas retira pendências e atrasos sem depender da retenção dos arquivos', async () => {
  const memory = memoryFirestore();
  await importProductionOrders(memory.db, [row], now);
  const labels = [1, 2].map(number => ({ importId: 'a'.repeat(64), revision: 'b'.repeat(32), number, name: 'semana.pdf' }));
  memory.docs.get(orderPath)!.labels = labels;
  for (const [index, label] of labels.entries()) {
    await memory.db.runTransaction(async tx => { const apply = await prepareProductionExclusions(tx, memory.db, [{ barcode, key: productionLabelKey(label) }], now); apply(); });
    assert.equal(memory.docs.get(orderPath)!.cancelled, index === 1);
  }
  await event(memory, 'finalizado-depois', [first, second]);
  assert.equal(memory.docs.get(orderPath)!.cancelled, true);
  await importProductionOrders(memory.db, [row], now);
  assert.equal(memory.docs.get(orderPath)!.cancelled, true);
  assert.equal(productionMetrics([{ ...memory.docs.get(orderPath), id: 'id' } as ProductionOrder], '2026-11-30').overdue, 0);
  assert.ok(memory.docs.has(orderPath));
});
test('metadados inválidos são ignorados pela geração e a importação rejeita datas e unidades inválidas', async () => {
  assert.equal(productionBinding({ barcode, unitKey: first }, 'OUTRO'), undefined);
  assert.equal(productionBinding({ barcode, unitKey: '' }, barcode), undefined);
  const memory = memoryFirestore();
  await assert.rejects(() => importProductionOrders(memory.db, [{ ...row, dueDay: '2026-02-31' }], now), /inválidos/);
  await assert.rejects(() => importProductionOrders(memory.db, [{ ...row, units: [] }], now), /inválidos/);
  await assert.rejects(() => importProductionOrders(memory.db, [{ ...row, units: [first, first] }], now), /inválidos/);
  assert.equal(memory.docs.size, 0);
});

test('a planilha guarda as referências das etiquetas ativas e o histórico permanece após a remoção dos arquivos', async () => {
  const id = 'a'.repeat(64), revision = 'b'.repeat(32);
  const memory = memoryFirestore([
    ['_staffLabelImports/' + id, { state: 'ready', revision, name: 'semana.pdf' }],
    [`_staffLabelImports/${id}/versions/${revision}/pages/1`, { state: 'ready', label: { tracking: { barcode } } }],
    ['_staffLabelBarcodeIndex/active', { barcode, importId: id, revision, number: 1 }],
  ]);
  await importProductionOrders(memory.db, [row], now);
  assert.deepEqual(memory.docs.get(orderPath)!.labels, [{ importId: id, revision, number: 1, name: 'semana.pdf' }]);
  await event(memory, 'lote-pronto', [first, second]);
  for (const path of memory.docs.keys()) if (path.startsWith('_staffLabel')) memory.docs.delete(path);
  const metrics = productionMetrics([{ ...memory.docs.get(orderPath), id: 'id' } as ProductionOrder], '2026-11-30');
  assert.equal(metrics.designed, 1); assert.equal(metrics.printed, 1); assert.equal(metrics.overdue, 1);
});
test('API separa consulta, importação e registros manuais, rejeita versões antigas e permite corrigir o envio', async () => {
  const memory = memoryFirestore();
  await importProductionOrders(memory.db, [row], now);
  const app = express(); app.use(express.json());
  app.use((req, res, next) => { res.locals.user = { uid: 'staff', admin: req.get('role') === 'admin', permissions: req.get('role') === 'viewer' ? ['production.view'] : req.get('role') === 'packer' ? ['production.view', 'production.manage'] : req.get('role') === 'generator' ? ['documents.generate'] : [] }; next(); });
  app.use(workshopProductionRouter(() => memory.db, () => now));
  app.use((error: any, _req: any, res: any, _next: any) => res.status(error.status || 500).json({ error: error.message }));
  const server = createServer(app); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const post = (role: string, path: string, body: object) => fetch(base + path, { method: 'POST', headers: { role, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const mark = { id: productionOrderId(barcode), version: 1, stage: 'shipped', day: '2026-11-30' };
    assert.equal((await post('viewer', '/mark', mark)).status, 403);
    assert.equal((await post('generator', '/mark', mark)).status, 403);
    assert.equal((await post('packer', '/import', { orders: [row] })).status, 403);
    assert.equal((await post('customer', '/reconcile', {})).status, 403);
    assert.equal((await post('packer', '/mark', { ...mark, day: '2026-12-01' })).status, 422);
    assert.equal((await post('packer', '/mark', mark)).status, 200);
    assert.equal((await post('packer', '/mark', mark)).status, 409);
    assert.equal(memory.docs.get(orderPath)!.open, false);
    assert.equal((await post('packer', '/mark', { ...mark, version: 2, day: null })).status, 200);
    assert.equal(memory.docs.get(orderPath)!.open, true);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
