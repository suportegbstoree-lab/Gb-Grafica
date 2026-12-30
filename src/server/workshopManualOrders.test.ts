import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { PRODUCTION_EVENTS } from '../lib/workshopProduction';
import { memoryFirestore } from '../../test/helpers/memoryFirestore';
import { manualOrderStatus, manualOrderRef, recordManualWorksheet, prepareManualCompletion, checkManualOrder, workshopManualOrdersRouter } from './workshopManualOrders';
import { importProductionOrders, newLotLabelEvent, newProductionEvent, applyProductionEvent, productionBinding } from './workshopProduction';

const code = '000123456789', source = '11111111-1111-4111-8111-111111111111', actor = { uid: 'staff', admin: false, permissions: ['documents.generate'] as any }, now = 1800000000000;
test('correspondência usa o rastreio completo; planilha antiga é reconhecida e a ausência de base não transforma a etiqueta em manual', async () => {
  const { db } = memoryFirestore();
  assert.deepEqual(await manualOrderStatus(db, code), { inWorksheet: false, manualPending: true, done: false, review: false, dueDay: null });
  await importProductionOrders(db, [{ barcode: code, reference: 'Pedido', dueDay: '2026-12-03', units: ['item'] }], now);
  assert.equal((await manualOrderStatus(db, code)).inWorksheet, true);
  await assert.rejects(() => checkManualOrder(db, code), /pedido da planilha/);
  await recordManualWorksheet(db, source, [{ barcode: code, matched: false, dueDay: null }], actor, now);
  // Metadados legados em branco não apagam a data válida do pedido de produção.
  assert.deepEqual(await manualOrderStatus(db, code), { inWorksheet: true, manualPending: false, done: false, review: true, dueDay: '2026-12-03' });
  await assert.rejects(() => checkManualOrder(db, code), /pedido da planilha/);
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


test('origem do XLSX acompanha o rastreio, pode ser corrigida e não mantém marketplace antigo quando removido', async () => {
  const { db } = memoryFirestore();
  await recordManualWorksheet(db, source, [{ barcode: code, matched: false, dueDay: null, marketplace: 'shopee' }], actor, now);
  assert.equal((await manualOrderStatus(db, code)).marketplace, 'shopee');
  await recordManualWorksheet(db, source, [{ barcode: code, matched: false, dueDay: null, marketplace: 'tiktok' }], actor, now + 100);
  assert.equal((await manualOrderStatus(db, code)).marketplace, 'tiktok');
  await recordManualWorksheet(db, source, [{ barcode: code, matched: false, dueDay: null }], actor, now + 200);
  assert.equal((await manualOrderStatus(db, code)).marketplace, undefined);
  await assert.rejects(() => recordManualWorksheet(db, source, [{ barcode: code, matched: false, dueDay: null, marketplace: 'outro' } as any], actor, now));
});

test('classificação antiga sem base é corrigida na leitura, sem reimportar nem perder histórico', async () => {
  const { db, docs } = memoryFirestore(), path = manualOrderRef(db, code).path;
  const legacy = { barcode: code, worksheetSource: source, worksheetMatch: false, dueDay: '2026-12-03', marketplace: 'shopee' };
  docs.set(path, legacy);
  const before = JSON.stringify([...docs]);
  assert.deepEqual(await manualOrderStatus(db, code), { inWorksheet: true, manualPending: false, done: false, review: true, dueDay: '2026-12-03', marketplace: 'shopee' });
  await assert.rejects(() => checkManualOrder(db, code), /pedido da planilha/);
  assert.equal(JSON.stringify([...docs]), before, 'A leitura retroativa não altera documentos');
  await recordManualWorksheet(db, source, [{ barcode: code, matched: false, dueDay: '2026-12-03', marketplace: 'shopee' }], actor, now);
  assert.equal(docs.get(path)!.worksheetMatch, true, 'Aba antiga não restaura o filtro por base');
  const saved = JSON.stringify([...docs]);
  await recordManualWorksheet(db, source, [{ barcode: code, matched: false, dueDay: '2026-12-03', marketplace: 'shopee' }], actor, now + 1);
  assert.equal(JSON.stringify([...docs]), saved, 'Repetir a mensagem antiga é idempotente');
  docs.set(path, { ...legacy, completedAt: now, batchId: 'batch', documentId: 'document' });
  const completed = await manualOrderStatus(db, code);
  assert.equal(completed.done, true); assert.equal(completed.completedAt, now); assert.equal(completed.documentId, 'document');
});

test('etiquetas de qualquer origem ficam em revisão até o recibo do lote; pedidos com várias unidades exigem todas', async () => {
  const { db, docs } = memoryFirestore();
  const automatic = 'BR001', manual = 'BR002', direct = 'BR003';
  await importProductionOrders(db, [{ barcode: automatic, reference: 'Pedido', dueDay: null, units: ['um', 'dois'] }], now);
  for (const barcode of [direct, manual]) docs.set(manualOrderRef(db, barcode).path, {
    barcode, reviewBatchId: 'lote', ...(barcode === manual ? { pendingManualBatchId: 'lote' } : {}),
  });
  for (const barcode of [automatic, manual, direct]) {
    const status = await manualOrderStatus(db, barcode);
    assert.equal(status.done, false); assert.equal(status.review, true);
    assert.equal(status.manualPending, barcode === manual);
  }
  const receipt = async (id: string, event: object) => {
    await db.collection(PRODUCTION_EVENTS).doc(id).set(event);
    await applyProductionEvent(db, id, now + 10);
  };
  await receipt('labels', newLotLabelEvent('lote', [{ barcode: automatic }, { barcode: direct, unbound: true }, { barcode: manual, documentId: 'documento', unbound: true }], 'staff', now));
  assert.equal((await manualOrderStatus(db, direct)).done, true);
  assert.equal((await manualOrderStatus(db, manual)).done, true);
  assert.equal((await manualOrderStatus(db, automatic)).done, false, 'O rastreio sozinho não confirma todas as unidades');
  await receipt('unit1', newProductionEvent('lote', 'fp1', [productionBinding({ barcode: automatic, unitKey: 'um' }, automatic)!], now));
  assert.equal((await manualOrderStatus(db, automatic)).done, false);
  await receipt('unit2', newProductionEvent('lote2', 'fp2', [productionBinding({ barcode: automatic, unitKey: 'dois' }, automatic)!], now + 100));
  assert.equal((await manualOrderStatus(db, automatic)).done, true);
  assert.equal((await manualOrderStatus(db, automatic)).completedAt, now + 100);
  assert.equal((await manualOrderStatus(db, automatic.slice(1))).done, false);
  assert.equal(docs.get(manualOrderRef(db, direct).path)!.completedAt, undefined, 'Não infla as métricas de design manual');
  assert.equal(docs.get(manualOrderRef(db, manual).path)!.completedAt, now);
  await importProductionOrders(db, [{ barcode: direct, reference: 'Pedido', dueDay: null, units: ['unico'] }], now + 200);
  assert.equal((await manualOrderStatus(db, direct)).done, true, 'Uma unidade inequivocamente vinculada depois mantém a conclusão');
  const single = 'BR004';
  await importProductionOrders(db, [{ barcode: single, reference: 'Pedido', dueDay: null, units: ['unico'] }], now);
  await receipt('single', newLotLabelEvent('lote', [{ barcode: single, unbound: true }], 'staff', now + 100));
  assert.equal((await manualOrderStatus(db, single)).done, true, 'Editor simples sem vínculo de unidade também conclui um pedido de unidade única');
});

test('registro antigo de manual com lote retido e sem consolidado não aparece como feito', async () => {
  const { db, docs } = memoryFirestore();
  docs.set(manualOrderRef(db, code).path, { barcode: code, completedAt: now, batchId: 'lote' });
  docs.set('_staffPdfBatches/lote', { fileCount: 1 });
  assert.equal((await manualOrderStatus(db, code)).done, false);
  assert.equal((await manualOrderStatus(db, code)).review, true);
  assert.equal((await manualOrderStatus(db, code)).manualPending, true);
  docs.set('_staffPdfBatches/lote', { fileCount: 1, archive: { fileCount: 1, fingerprint: 'a'.repeat(64) } });
  assert.equal((await manualOrderStatus(db, code)).done, true);
});

test('lote manual expirado sem consolidado não vira feito nem bloqueia outra tentativa', async () => {
  const { db, docs } = memoryFirestore(), expired = Date.now() - 1000;
  docs.set(manualOrderRef(db, code).path, { barcode: code, reviewBatchId: 'lote', pendingManualBatchId: 'lote', reviewBatchExpiresAt: expired, pendingManualExpiresAt: expired });
  const status = await manualOrderStatus(db, code);
  assert.equal(status.done, false); assert.equal(status.inBatch, undefined); assert.equal(status.manualPending, true);
  await checkManualOrder(db, code);
});

test('ações manuais registram feito e embalado separadamente, são idempotentes e não inventam um lote', async () => {
  const { markManualOrder } = await import('./workshopManualOrders.js');
  const { productionOrderId } = await import('./workshopProduction.js');
  const { PRODUCTION_ORDERS } = await import('../lib/workshopProduction.js');
  const { db, docs } = memoryFirestore();
  const importId = 'a'.repeat(64), revision = 'b'.repeat(32), root = '_staffLabelImports/' + importId;
  docs.set(root, { state: 'ready', revision, name: 'Etiquetas.pdf' });
  const admin = { uid: 'ana', admin: true, permissions: [] } as any;
  const designer = { uid: 'designer', admin: false, permissions: ['documents.generate'] } as any;
  const links = ['BR01000001', 'BR01000002'].map((barcode, index) => {
    const number = index + 1;
    docs.set(root + '/versions/' + revision + '/pages/' + number, { state: 'ready', label: { tracking: { barcode }, products: [{ sku: 'FOTO', variation: 'Azul', description: 'Manual', quantity: 1 }] } });
    return { barcode, importId, revision, number };
  });
  const [first, second] = links;
  const prod = (barcode: string) => docs.get(PRODUCTION_ORDERS + '/' + productionOrderId(barcode))!;
  await assert.rejects(markManualOrder(db, { label: second, stage: 'packed' }, designer, now), /não permite/);
  await markManualOrder(db, { label: first, stage: 'done' }, designer, now);
  assert.equal(prod(first.barcode).productionComplete, true);
  assert.equal(prod(first.barcode).packedDay, null);
  assert.equal((await manualOrderStatus(db, first.barcode)).done, true);
  await markManualOrder(db, { label: first, stage: 'packed' }, admin, now + 1000);
  await markManualOrder(db, { label: second, stage: 'packed' }, admin, now + 1000);
  for (const link of links) {
    const order = prod(link.barcode);
    assert.equal(order.productionComplete, true); assert.equal(order.packedDay, order.shippedDay);
    assert.ok(order.packedDay); assert.equal(order.open, false);
    const status = await manualOrderStatus(db, link.barcode);
    assert.equal(status.done, true); assert.ok(status.packedDay);
    assert.equal(status.manualPending, false); assert.equal(status.batchId, undefined);
    const version = order.version;
    await markManualOrder(db, { label: link, stage: 'packed' }, admin, now + 2000);
    assert.equal(prod(link.barcode).version, version);
  }
  assert.equal(prod(first.barcode).producedAt, now);
  await assert.rejects(checkManualOrder(db, second.barcode), /já foi feito/);
});

test('marcação em lote conclui apenas etiquetas válidas, sem duplicidade nem ignorar permissões', async () => {
  const { markManualOrders } = await import('./workshopManualOrders.js');
  const { productionOrderId } = await import('./workshopProduction.js');
  const { PRODUCTION_ORDERS } = await import('../lib/workshopProduction.js');
  const { db, docs } = memoryFirestore();
  const importId = 'a'.repeat(64), revision = 'b'.repeat(32), root = '_staffLabelImports/' + importId;
  docs.set(root, { state: 'ready', revision, name: 'Etiquetas.pdf' });
  const labels = ['BR01000001', 'BR01000002'].map((barcode, index) => {
    const number = index + 1;
    docs.set(root + '/versions/' + revision + '/pages/' + number, { state: 'ready', excluded: index === 1, label: { tracking: { barcode }, products: [{ sku: 'FOTO', variation: 'Azul', description: 'Manual', quantity: 1 }] } });
    return { barcode, importId, revision, number };
  });
  const admin = { uid: 'ana', admin: true, permissions: [] } as any;
  const designer = { uid: 'designer', admin: false, permissions: ['documents.generate'] } as any;
  await assert.rejects(markManualOrders(db, { labels, stage: 'packed' }, designer, now), /não permite/);
  await assert.rejects(markManualOrders(db, { labels: [labels[0], labels[0]], stage: 'packed' }, admin, now), /uma etiqueta/);
  const result = await markManualOrders(db, { labels, stage: 'packed' }, admin, now);
  assert.equal(result[0].error, undefined);
  assert.match(result[1].error!, /não está mais ativa/);
  const first = docs.get(PRODUCTION_ORDERS + '/' + productionOrderId(labels[0].barcode))!;
  assert.equal(first.packedDay, first.shippedDay); assert.ok(first.packedDay);
  assert.equal(docs.has(PRODUCTION_ORDERS + '/' + productionOrderId(labels[1].barcode)), false);
});
