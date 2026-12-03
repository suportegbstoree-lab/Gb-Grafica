import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { memoryFirestore } from '../../test/helpers/memoryFirestore';
import { manualOrderStatus, manualOrderRef, recordManualWorksheet, prepareManualCompletion, checkManualOrder, workshopManualOrdersRouter } from './workshopManualOrders';
import { importProductionOrders } from './workshopProduction';

const code = '000123456789', source = '11111111-1111-4111-8111-111111111111', actor = { uid: 'staff', admin: false, permissions: ['documents.generate'] as any }, now = 1800000000000;
test('correspondência usa o rastreio completo; planilha antiga é reconhecida e sem base permanece manual', async () => {
  const { db } = memoryFirestore();
  assert.deepEqual(await manualOrderStatus(db, code), { inWorksheet: false, done: false, dueDay: null });
  await importProductionOrders(db, [{ barcode: code, reference: 'Pedido', dueDay: '2026-12-03', units: ['item'] }], now);
  assert.equal((await manualOrderStatus(db, code)).inWorksheet, true);
  await assert.rejects(() => checkManualOrder(db, code), /pedido automático/);
  await recordManualWorksheet(db, source, [{ barcode: code, matched: false, dueDay: null }], actor, now);
  assert.deepEqual(await manualOrderStatus(db, code), { inWorksheet: false, done: false, dueDay: null });
  await checkManualOrder(db, code);
  assert.equal((await manualOrderStatus(db, code.slice(1))).inWorksheet, false, 'Zeros fazem parte da identidade');
});

test('conclusão persiste sem depender do PDF da etiqueta e reconversões não desfazem o feito', async () => {
  const { db, docs } = memoryFirestore();
  const item = { batchId: 'a'.repeat(32), documentId: 'b'.repeat(32), completedAt: new Date(now).toISOString() };
  await db.runTransaction(async tx => { const complete = await prepareManualCompletion(db, tx, code, item, actor); complete(); });
  await recordManualWorksheet(db, source, [{ barcode: code, matched: true, dueDay: '2026-12-04' }], actor, now + 100);
  const status = await manualOrderStatus(db, code);
  assert.equal(status.done, true); assert.equal(status.completedAt, now); assert.equal(status.documentId, item.documentId);
  await db.runTransaction(async tx => { const complete = await prepareManualCompletion(db, tx, code, { ...item, completedAt: new Date(now + 1000).toISOString() }, actor); complete(); });
  assert.equal((await manualOrderStatus(db, code)).completedAt, now);
  assert.equal(docs.get(manualOrderRef(db, code).path)!.completedBy, 'staff');
});

test('classificar é idempotente e rejeita dados inválidos sem gravações parciais', async () => {
  const { db, docs } = memoryFirestore();
  const entries = [{ barcode: code, matched: true, dueDay: '2026-12-03' }];
  await recordManualWorksheet(db, source, entries, actor, now); const before = JSON.stringify([...docs]);
  await recordManualWorksheet(db, source, entries, actor, now + 100); assert.equal(JSON.stringify([...docs]), before);
  for (const orders of [[], [...entries, ...entries], [{ ...entries[0], dueDay: '2026-02-31' }], [{ ...entries[0], matched: 'sim' }], Array(26).fill(entries[0])]) await assert.rejects(() => recordManualWorksheet(db, source, orders, actor, now));
  assert.equal(JSON.stringify([...docs]), before);
});

test('consulta e classificação exigem permissão para gerar PDFs', async () => {
  const { db } = memoryFirestore(), app = express(); app.use(express.json());
  app.use((req, res, next) => { res.locals.user = req.get('allowed') ? actor : { uid: 'visitor', permissions: [] }; next(); });
  app.use(workshopManualOrdersRouter(() => db, () => now));
  app.use((error: any, _req: any, res: any, _next: any) => res.status(error.status || 500).json({ error: error.message }));
  const server = createServer(app); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const post = (path: string, body: object, allowed = false) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(allowed ? { allowed: 'yes' } : {}) }, body: JSON.stringify(body) });
    assert.equal((await post('/lookup', { barcodes: [code] })).status, 403);
    assert.equal((await post('/worksheet', { sourceId: source, orders: [{ barcode: code, matched: true, dueDay: null }] })).status, 403);
    assert.equal((await post('/lookup', { barcodes: [code] }, true)).status, 200);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});


test('origem do XLSX acompanha o manual, pode ser corrigida e não mantém marketplace antigo quando removido', async () => {
  const { db } = memoryFirestore();
  await recordManualWorksheet(db, source, [{ barcode: code, matched: false, dueDay: null, marketplace: 'shopee' }], actor, now);
  assert.equal((await manualOrderStatus(db, code)).marketplace, 'shopee');
  await recordManualWorksheet(db, source, [{ barcode: code, matched: false, dueDay: null, marketplace: 'tiktok' }], actor, now + 100);
  assert.equal((await manualOrderStatus(db, code)).marketplace, 'tiktok');
  await recordManualWorksheet(db, source, [{ barcode: code, matched: false, dueDay: null }], actor, now + 200);
  assert.equal((await manualOrderStatus(db, code)).marketplace, undefined);
  await assert.rejects(() => recordManualWorksheet(db, source, [{ barcode: code, matched: false, dueDay: null, marketplace: 'outro' } as any], actor, now));
});
