import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { memoryFirestore } from '../../test/helpers/memoryFirestore';
import { importProductionOrders, productionBinding, productionOrderId, newProductionEvent, productionEventId, applyProductionEvent, prepareProductionExclusions, productionLabelKey, workshopProductionRouter, readProductionDeadlines } from './workshopProduction';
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
  assert.equal([...memory.docs.keys()].filter(path => path.startsWith(PRODUCTION_ORDERS + '/')).length, 1);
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
  assert.equal(metrics.printed, 1); assert.equal(metrics.overdue, 0);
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
    assert.equal((await post('customer', '/deadlines', { barcodes: [barcode] })).status, 403);
    assert.deepEqual(await (await post('generator', '/deadlines', { barcodes: [barcode] })).json(), { deadlines: { [barcode]: row.dueDay } });
    const mark = { id: productionOrderId(barcode), version: 1, stage: 'shipped', day: '2026-11-30' };
    assert.equal((await post('viewer', '/mark', mark)).status, 403);
    assert.equal((await post('generator', '/mark', mark)).status, 403);
    assert.equal((await post('packer', '/import', { orders: [row] })).status, 403);
    assert.equal((await post('customer', '/reconcile', {})).status, 403);
    assert.equal((await post('packer', '/mark', { ...mark, day: '2026-12-01' })).status, 422);
    assert.equal((await post('packer', '/mark', mark)).status, 409, 'Sem etiqueta ativa não se registra envio');
    memory.docs.set('_staffLabelImports/active', { state: 'ready', revision: 'rev' });
    memory.docs.set('_staffLabelImports/active/versions/rev/pages/1', { state: 'ready', number: 1, label: { tracking: { barcode } } });
    assert.equal((await post('packer', '/mark', mark)).status, 200);
    assert.equal((await post('packer', '/mark', mark)).status, 409);
    assert.equal(memory.docs.get(orderPath)!.open, false);
    assert.equal(memory.docs.get(orderPath)!.productionComplete, true);
    assert.equal(memory.docs.get(orderPath)!.packedDay, memory.docs.get(orderPath)!.shippedDay);
    assert.equal((await post('packer', '/mark', { ...mark, version: 2, day: null })).status, 200);
    assert.equal(memory.docs.get(orderPath)!.open, true);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('vínculo retroativo encontra etiquetas já ativas, atualiza só referências e preserva produção e embalagem', async () => {
  const { syncProductionLabels } = await import('./workshopProduction');
  const memory = memoryFirestore();
  await importProductionOrders(memory.db, [row], now);
  await event(memory, 'produzido-antes-da-etiqueta', [first, second]);
  memory.docs.get(orderPath)!.packedDay = '2026-11-30';
  const before = { ...memory.docs.get(orderPath)! };
  const id = 'a'.repeat(64), revision = 'b'.repeat(32);
  const label = { importId: id, revision, number: 1, name: 'semana antiga.pdf' };
  memory.docs.set('_staffLabelImports/' + id, { state: 'ready', revision, name: label.name });
  memory.docs.set(`_staffLabelImports/${id}/versions/${revision}/pages/1`, { state: 'ready', label: { tracking: { barcode } } });
  memory.docs.set('_staffLabelBarcodeIndex/old-active', { ...label, barcode });
  const result = await syncProductionLabels(memory.db);
  assert.deepEqual(result, { checked: 1, linked: 1, missing: 0 });
  const after = memory.docs.get(orderPath)!;
  assert.deepEqual(after, { ...before, labels: [label], version: (before.version as number) + 1, open: false, cancelled: false });
  const version = after.version;
  await syncProductionLabels(memory.db, { barcodes: [barcode] });
  assert.equal(memory.docs.get(orderPath)!.version, version, 'Repetir não produz atualizações vazias');
  memory.docs.get(`_staffLabelImports/${id}/versions/${revision}/pages/1`)!.excluded = true;
  assert.equal((await syncProductionLabels(memory.db)).missing, 1);
  assert.deepEqual(memory.docs.get(orderPath)!.labels, []);
  assert.equal(memory.docs.get(orderPath)!.packedDay, before.packedDay);
  assert.equal(memory.docs.get(orderPath)!.productionComplete, true);
});
test('correspondência retroativa pagina pedidos antigos, ignora rastreios parciais e não desfaz cancelamento sem nova etiqueta', async () => {
  const { syncProductionLabels } = await import('./workshopProduction');
  const memory = memoryFirestore();
  const entries = Array.from({ length: 28 }, (_, i) => ({ ...row, barcode: 'BR' + String(i).padStart(12, '0') + 'A' }));
  await importProductionOrders(memory.db, entries.slice(0, 25), now);
  await importProductionOrders(memory.db, entries.slice(25), now);
  const firstPage = await syncProductionLabels(memory.db); assert.equal(firstPage.checked, 25); assert.ok(firstPage.next);
  const secondPage = await syncProductionLabels(memory.db, { cursor: firstPage.next }); assert.equal(secondPage.checked, 3); assert.equal(secondPage.next, undefined);
  const ref = memory.docs.get(PRODUCTION_ORDERS + '/' + productionOrderId(entries[0].barcode))!;
  ref.cancelled = true;
  await syncProductionLabels(memory.db, { barcodes: [entries[0].barcode] });
  assert.equal(memory.docs.get(PRODUCTION_ORDERS + '/' + productionOrderId(entries[0].barcode))!.cancelled, true);
  await assert.rejects(() => syncProductionLabels(memory.db, { cursor: '../other' }));
  await assert.rejects(() => syncProductionLabels(memory.db, { barcodes: Array(26).fill(barcode) }));
});


test('prazos usam somente rastreio completo do XLSX, incluindo pedidos antigos, sem inventar datas nem alterar estado', async () => {
  const memory = memoryFirestore();
  await importProductionOrders(memory.db, [row, { ...row, barcode: '0000123456789', dueDay: null }], now);
  memory.docs.get(orderPath)!.open = false;
  memory.docs.get(orderPath)!.shippedDay = '2026-11-30';
  const before = JSON.stringify([...memory.docs]);
  const days = await readProductionDeadlines(memory.db, [barcode, barcode, '0000123456789', 'BR123456789012', '123456789']);
  assert.deepEqual(days, { [barcode]: row.dueDay, '0000123456789': null, 'BR123456789012': null, '123456789': null });
  assert.equal(JSON.stringify([...memory.docs]), before);
  for (const input of [[], null, [''], ['abc'], [' ABC123 '], Array(101).fill(barcode)]) await assert.rejects(() => readProductionDeadlines(memory.db, input));
});

test('a fonte ativa ignora etiqueta arquivada, excluída e referências antigas; mantém rastreios únicos', async () => {
  const { readActiveLabelIndex } = await import('./workshopActiveLabels.js');
  const { touchManualDesigns } = await import('./workshopManualSignals.js');
  const f = memoryFirestore();
  const revision = 'rev', header = '_staffLabelImports/active';
  f.docs.set(header, { state: 'ready', revision, name: 'Ativas.pdf' });
  f.docs.set('_staffLabelImports/closed', { state: 'ready', revision, closedAt: now, name: 'Antigas.pdf' });
  const label = { state: 'ready', number: 1, label: { tracking: { barcode } } };
  f.docs.set(header + '/versions/rev/pages/1', label);
  f.docs.set(header + '/versions/rev/pages/2', { ...label, number: 2 });
  f.docs.set(header + '/versions/rev/pages/3', { ...label, number: 3, excluded: true, label: { tracking: { barcode: 'BR00000000001' } } });
  f.docs.set('_staffLabelImports/closed/versions/rev/pages/1', { ...label, label: { tracking: { barcode: 'BR00000000002' } } });
  await f.db.runTransaction(async tx => { touchManualDesigns(f.db, tx, true); });
  const active = await readActiveLabelIndex(f.db);
  assert.deepEqual(active.codes, [barcode]);
  assert.equal(active.matches[barcode].length, 2);
  const record = { imported: true, dueDay: '2026-11-29', cancelled: false, packedDay: null, shippedDay: null, producedAt: null, labels: active.matches[barcode], excludedLabels: [] } as ProductionOrder;
  assert.equal(productionMetrics([record, { ...record, labels: [] }], '2026-11-30').overdue, 1);
  f.docs.set(header, { state: 'ready', revision, closedAt: now, name: 'Ativas.pdf' });
  await f.db.runTransaction(async tx => { touchManualDesigns(f.db, tx, true); });
  assert.deepEqual((await readActiveLabelIndex(f.db)).codes, []);
});
