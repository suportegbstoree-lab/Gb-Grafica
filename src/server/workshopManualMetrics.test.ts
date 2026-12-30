import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryFirestore } from '../../test/helpers/memoryFirestore.js';
import { readManualDesignMetrics, readManualDesignDetails } from './workshopManualMetrics.js';
import { touchManualDesigns } from './workshopManualSignals.js';
import { manualOrderRef, recordManualWorksheet, prepareManualCompletion } from './workshopManualOrders.js';
import { PRODUCTION_ORDERS, PRODUCTION_EVENTS } from '../lib/workshopProduction.js';
import { MANUAL_DESIGN_SIGNAL } from '../lib/workshopManualMetrics.js';
import { productionOrderId } from './workshopProduction.js';
const day = '2026-12-04', now = Date.parse('2026-12-04T12:00Z'), actor = { uid: 'ana', admin: true };
function label(memory: ReturnType<typeof memoryFirestore>, number: number, barcode?: string, extra: object = {}, file = 'a') {
  const id = file.repeat(64), revision = 'b'.repeat(32);
  memory.docs.set('_staffLabelImports/' + id, { state: 'ready', revision });
  memory.docs.set(`_staffLabelImports/${id}/versions/${revision}/pages/${number}`, { state: 'ready', label: { tracking: barcode ? { barcode } : undefined }, ...extra });
}

test('indicadores retroativos deduplicam rastreios, respeitam XLSX, exclusões, prazos e arquivos encerrados', async () => {
  const m = memoryFirestore(), manual = '0001234567890001', automatic = '0001234567890002', legacy = '0001234567890003';
  label(m, 1, manual); label(m, 2, manual); label(m, 3, automatic); label(m, 4, legacy);
  label(m, 5, 'EXCLUIDA', { excluded: true }); label(m, 6); label(m, 7, 'CANCELADA'); label(m, 8, 'ENVIADA');
  label(m, 1, 'ENCERRADA', {}, 'c'); m.docs.get('_staffLabelImports/' + 'c'.repeat(64))!.closedAt = now;
  m.docs.set(PRODUCTION_ORDERS + '/' + productionOrderId(legacy), { barcode: legacy, imported: true });
  m.docs.set(PRODUCTION_ORDERS + '/' + productionOrderId('CANCELADA'), { barcode: 'CANCELADA', cancelled: true });
  m.docs.set(PRODUCTION_ORDERS + '/' + productionOrderId('ENVIADA'), { barcode: 'ENVIADA', shippedDay: day, productionComplete: true });
  m.docs.set(manualOrderRef(m.db, manual).path, { barcode: manual, dueDay: '2026-12-03' });
  await recordManualWorksheet(m.db, 'a'.repeat(36), [{ barcode: automatic, matched: true, dueDay: day }], actor, now);
  assert.deepEqual(await readManualDesignMetrics(m.db, day), { pending: 1, overdue: 1, doneToday: 0, withoutTracking: 1 });
  await m.db.runTransaction(async tx => { const complete = await prepareManualCompletion(m.db, tx, manual, { completedAt: new Date(now).toISOString(), batchId: 'a'.repeat(32), documentId: 'b'.repeat(32) }, actor); complete(); });
  assert.deepEqual(await readManualDesignMetrics(m.db, day), { pending: 0, overdue: 0, doneToday: 1, withoutTracking: 1 });
  assert.equal(m.docs.get(PRODUCTION_EVENTS + '/' + MANUAL_DESIGN_SIGNAL)?.state, 'manual-designs');
});

test('feitos usa o dia de São Paulo e persiste após retenção; novas etiquetas invalidam só a leitura das páginas', async () => {
  const m = memoryFirestore(); label(m, 1, 'HOJE');
  for (const [code, at] of [['ONTEM', '2026-12-04T02:59:59Z'], ['HOJE', '2026-12-04T03:00:00Z'], ['FIM', '2026-12-05T02:59:59Z'], ['AMANHA', '2026-12-05T03:00:00Z']] as const) m.docs.set(manualOrderRef(m.db, code).path, { barcode: code, completedAt: Date.parse(at) });
  assert.equal((await readManualDesignMetrics(m.db, day)).doneToday, 2);
  label(m, 2, 'NOVA'); await m.db.runTransaction(async tx => { touchManualDesigns(m.db, tx, true); });
  assert.equal((await readManualDesignMetrics(m.db, day)).pending, 1);
  m.docs.delete('_staffLabelImports/' + 'a'.repeat(64)); await m.db.runTransaction(async tx => { touchManualDesigns(m.db, tx, true); });
  assert.deepEqual(await readManualDesignMetrics(m.db, day), { pending: 0, overdue: 0, doneToday: 2, withoutTracking: 0 });
  await assert.rejects(() => readManualDesignMetrics(m.db, '2026-02-31'), /Data/);
});

test('endpoint de indicadores aceita leitura de produção e recusa contas sem permissão', async () => {
  const { default: express } = await import('express'), { createServer } = await import('node:http');
  const { workshopProductionRouter } = await import('./workshopProduction.js');
  const m = memoryFirestore(), app = express(); app.use(express.json());
  app.use((req, res, next) => { res.locals.user = { uid: 'viewer', admin: false, permissions: req.get('allowed') ? ['production.view'] : [] }; next(); });
  app.use(workshopProductionRouter(() => m.db));
  app.use((error: any, _req: any, res: any, _next: any) => res.status(error.status || 500).json({ error: error.message }));
  const server = createServer(app); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as any).port}/manual-designs`;
    const call = (allowed: boolean) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(allowed ? { allowed: 'yes' } : {}) }, body: JSON.stringify({ day }) });
    assert.equal((await call(false)).status, 403); const response = await call(true); assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { metrics: { pending: 0, doneToday: 0, overdue: 0, withoutTracking: 0 } });
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('arquivos encerrados não consomem o limite de arquivos ativos nem bloqueiam os indicadores', async () => {
  const m = memoryFirestore();
  for (let index = 0; index < 501; index++) m.docs.set('_staffLabelImports/' + index.toString(16).padStart(64, '0'), { state: 'ready', revision: 'b'.repeat(32), closedAt: now });
  assert.deepEqual(await readManualDesignMetrics(m.db, day), { pending: 0, overdue: 0, doneToday: 0, withoutTracking: 0 });
});

test('indicadores retiram classificações antigas por base e mantêm só etiquetas sem correspondência na planilha', async () => {
  const m = memoryFirestore();
  label(m, 1, 'COMPLANILHA'); label(m, 2, 'AVULSA');
  m.docs.set(manualOrderRef(m.db, 'COMPLANILHA').path, { barcode: 'COMPLANILHA', worksheetMatch: false, dueDay: '2026-12-03' });
  m.docs.set(manualOrderRef(m.db, 'AVULSA').path, { barcode: 'AVULSA', dueDay: '2026-12-03' });
  assert.deepEqual(await readManualDesignMetrics(m.db, day), { pending: 1, overdue: 1, doneToday: 0, withoutTracking: 0 });
});

test('detalhes paginados usam exatamente os mesmos rastreios dos indicadores e preservam zeros', async () => {
  const m = memoryFirestore();
  for (let i = 0; i < 104; i++) {
    const barcode = String(i + 1).padStart(6, '0'); label(m, i + 1, barcode);
    m.docs.set(manualOrderRef(m.db, barcode).path, { barcode, dueDay: i < 3 ? '2026-12-03' : day });
  }
  const metrics = await readManualDesignMetrics(m.db, day);
  assert.equal(metrics.pending, 104);
  const first = await readManualDesignDetails(m.db, { day, metric: 'pending', page: 0, search: '' });
  const second = await readManualDesignDetails(m.db, { day, metric: 'pending', page: 1, search: '' });
  assert.equal(first.total, metrics.pending); assert.equal(first.codes.length, 100); assert.equal(second.codes.length, 4);
  assert.equal(new Set([...first.codes, ...second.codes]).size, 104);
  assert.equal(first.codes[0], '000001');
  assert.deepEqual(await readManualDesignDetails(m.db, { day, metric: 'overdue', page: 0, search: '000002' }), { codes: ['000002'], total: 3, filtered: 1 });
  await assert.rejects(() => readManualDesignDetails(m.db, { day, metric: 'bogus', page: 0, search: '' }), /Filtro/);
  await assert.rejects(() => readManualDesignDetails(m.db, { day, metric: 'pending', page: -1, search: '' }), /Filtro/);
});

test('etiquetas novas e confirmação de embalagem invalidam indicadores mesmo com dados legados incompletos', async () => {
  const m = memoryFirestore();
  label(m, 1, 'PRIMEIRA');
  await m.db.runTransaction(async tx => { touchManualDesigns(m.db, tx, true); });
  assert.equal((await readManualDesignMetrics(m.db, day)).pending, 1);
  label(m, 2, 'SEGUNDA');
  await m.db.runTransaction(async tx => { touchManualDesigns(m.db, tx, true); });
  assert.equal((await readManualDesignMetrics(m.db, day)).pending, 2);
  m.docs.set(PRODUCTION_ORDERS + '/' + productionOrderId('SEGUNDA'), { barcode: 'SEGUNDA', packedDay: day, productionComplete: false });
  await m.db.runTransaction(async tx => { touchManualDesigns(m.db, tx); });
  const metrics = await readManualDesignMetrics(m.db, day);
  assert.equal(metrics.pending, 1);
});
