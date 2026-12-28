import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryFirestore } from '../../test/helpers/memoryFirestore.js';
import { defaultPdfLayout } from '../lib/staffPdf.js';
import { convertStaffWorkbook } from '../lib/staffWorkbookConversion.js';
import { worksheetOrders, worksheetCsvRows } from '../lib/workshopWorksheet.js';
import type { WorksheetOrder } from '../lib/workshopWorksheet.js';
import { recordSharedWorksheet, listSharedWorksheet, prepareWorksheetBatch, clearSharedWorksheet } from './workshopWorksheet.js';
import { checkManualOrder, manualOrderStatus, manualOrderRef, recordManualWorksheet, prepareManualCompletion } from './workshopManualOrders.js';
import { readManualDesignMetrics } from './workshopManualMetrics.js';
import { productionBinding, importProductionOrders, productionOrderId, applyProductionEvent, newProductionEvent } from './workshopProduction.js';
import { PRODUCTION_ORDERS, PRODUCTION_EVENTS } from '../lib/workshopProduction.js';
import { selectedColumnsCsv } from '../lib/spreadsheetCsv.js';
import { parseStaffPdfCsv } from '../lib/staffPdfCsv.js';
import { labelTrackingIndex } from './staffLabelTracking.js';

const actor = { uid: 'ana', permissions: ['documents.generate'], admin: false } as any;
const now = Date.parse('2026-12-22T12:00:00-03:00'), sourceId = 'a'.repeat(8) + '-aaaa-aaaa-aaaa-' + 'a'.repeat(12);
const baseId = 'a'.repeat(32), layoutId = 'b'.repeat(32);
const order = (barcode: string, sku: string, quantity = 1): WorksheetOrder => ({ barcode, reference: barcode, dueDay: '2026-12-23', marketplace: 'shopee',
  items: Array.from({ length: quantity }, (_, i) => ({ sku, text: 'Ana', unitKey: JSON.stringify([sku.toLowerCase(), i]) })) });
function fixture() {
  const { db, docs } = memoryFirestore();
  function base(name: string, id = baseId, mold = layoutId) {
    docs.set('_staffPdfBases/' + id, { status: 'ready', name: name + '.pdf', pageCount: 1, category: 'Cadernos' });
    docs.set('_staffPdfLayouts/' + mold, { enabled: true, name, layout: defaultPdfLayout() });
  }
  base('Kit');
  const importId = 'a'.repeat(64), revision = 'c'.repeat(32), root = '_staffLabelImports/' + importId;
  docs.set(root, { state: 'ready', revision, name: 'Etiquetas.pdf' });
  let next = 0;
  function label(barcode: string) {
    const number = ++next;
    docs.set(root + '/versions/' + revision + '/pages/' + number, { state: 'ready', label: { tracking: { barcode } } });
    docs.set(labelTrackingIndex(db, { id: importId, revision }, number).path, { importId, revision, barcode, number });
    return root + '/versions/' + revision + '/pages/' + number;
  }
  async function list() {
    const result = []; let cursor: string | undefined;
    do { const page = await listSharedWorksheet(db, cursor); result.push(...page.orders); cursor = page.next; } while (cursor);
    return result;
  }
  const save = (orders: WorksheetOrder[]) => recordSharedWorksheet(db, sourceId, orders, actor, now);
  return { db, docs, base, label, list, save };
}

test('500 etiquetas e pedidos: 350 automáticos, 150 manuais; sem duplicar por reimportação e com métricas corretas', async () => {
  const f = fixture(), orders = Array.from({ length: 500 }, (_, i) => order('BR' + String(i).padStart(12, '0'), i < 350 ? 'Kit' : 'Personalizado'));
  for (const item of orders) f.label(item.barcode);
  for (let start = 0; start < orders.length; start += 25) await f.save(orders.slice(start, start + 25));
  let result = await f.list();
  assert.equal(result.length, 500); assert.equal(result.filter(o => o.route === 'automatic').length, 350);
  assert.equal(result.filter(o => o.route === 'manual').length, 150);
  await f.save(orders.slice(0, 25)); f.label(orders[0].barcode);
  result = await f.list(); assert.equal(result.length, 500);
  assert.equal((await readManualDesignMetrics(f.db, '2026-12-22')).pending, 150);
  assert.equal((await manualOrderStatus(f.db, orders[499].barcode)).route, 'manual');
  await checkManualOrder(f.db, orders[499].barcode);
  await assert.rejects(checkManualOrder(f.db, orders[0].barcode), /planilha/);
});

test('importação em qualquer ordem, vínculo tardio, base tardia, pedido misto e exclusão', async () => {
  const f = fixture(), a = order('BR000001', 'Kit'), b = order('BR000002', 'Foto'), mixed = order('BR000003', 'Kit', 2);
  mixed.items.push(order(mixed.barcode, 'Foto').items[0]);
  await f.save([a, b, mixed]);
  const first = await f.list(); assert.ok(first.every(o => o.labelLinked === false));
  assert.equal(first.find(o => o.barcode === a.barcode)!.route, 'automatic');
  assert.equal(first.filter(o => o.route === 'unlinked').length, 2);
  const aPage = f.label(a.barcode); f.label(b.barcode); f.label(mixed.barcode);
  const by = async (barcode: string) => (await f.list()).find(o => o.barcode === barcode)!;
  assert.equal((await by(a.barcode)).route, 'automatic'); assert.equal((await by(b.barcode)).route, 'manual');
  assert.equal((await by(mixed.barcode)).route, 'manual');
  f.base('Foto', 'd'.repeat(32), 'e'.repeat(32)); assert.equal((await by(mixed.barcode)).items.length, 3);
  f.docs.set(aPage, { ...f.docs.get(aPage), excluded: true }); assert.equal((await by(a.barcode)).route, 'automatic'); assert.equal((await by(a.barcode)).labelLinked, false);
});

test('protege unidade pronta, impede duas publicações e preserva vínculo e produção diante do CSV legado', async () => {
  const f = fixture(), a = order('BR000001', 'Kit', 2);
  f.label(a.barcode); await f.save([a]);
  const binding = productionBinding({ barcode: a.barcode, unitKey: a.items[0].unitKey }, a.barcode)!;
  const job = { barcode: a.barcode, baseId, layoutId };
  await assert.rejects(f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, job, undefined)), /Fazer planilha/);
  const publish = (itemId: string) => f.db.runTransaction(async tx => {
    const prepared = await prepareWorksheetBatch(f.db, tx, job, binding, { batchId: 'lote', itemId }, 1);
    prepared.write();
  });
  const outcomes = await Promise.allSettled([publish('1'), publish('2')]);
  assert.equal(outcomes.filter(o => o.status === 'fulfilled').length, 1);
  assert.equal((await f.list())[0].items.length, 1);
  await f.save([a]); assert.equal((await f.list())[0].items.length, 1);
  await importProductionOrders(f.db, [{ ...a, units: ['legacy'] }], now);
  await recordManualWorksheet(f.db, sourceId, [{ barcode: a.barcode, dueDay: null, matched: true }], actor, now);
  const before = f.docs.get(PRODUCTION_ORDERS + '/' + productionOrderId(a.barcode))!;
  assert.equal((before.required as string[]).length, 2);
  f.docs.set(PRODUCTION_EVENTS + '/receipt', newProductionEvent('lote', 'hash', [binding], now));
  await applyProductionEvent(f.db, 'receipt', now); assert.equal((await f.list())[0].items.length, 1);
  assert.equal((await manualOrderStatus(f.db, a.barcode)).route, 'automatic');
  f.docs.delete('_staffPdfLayouts/' + layoutId);
  assert.equal((await f.list())[0].route, 'review'); await assert.rejects(checkManualOrder(f.db, a.barcode), /revisão/);
});

test('manual feito permanece feito mesmo após cadastro de base e reimportação', async () => {
  const f = fixture(), a = order('BR000001', 'Foto'); f.label(a.barcode); await f.save([a]);
  await f.db.runTransaction(async tx => {
    const complete = await prepareManualCompletion(f.db, tx, a.barcode, { batchId: 'a', documentId: 'b', completedAt: new Date(now).toISOString() }, actor); complete();
  });
  f.base('Foto', 'd'.repeat(32), 'e'.repeat(32)); await f.save([a]);
  assert.equal((await f.list()).length, 0); assert.equal((await manualOrderStatus(f.db, a.barcode)).done, true);
  assert.equal((await manualOrderRef(f.db, a.barcode).get()).data()!.completedAt, now);
  await assert.rejects(checkManualOrder(f.db, a.barcode), /já foi feito/);
});

test('conversão mantém SKU original, unidades, nomes com aspas e prazos; não descarta linhas sem rastreio', () => {
  const data = { rows: [['123', 'Kit', '0000000123', 'Ana "Maria"', '2026-12-23', '2', 'Shopee']], columns: { modelo: 1, barcode: 2, nome: 3, prazo_envio: 4, quantidade_itens: 5, origem: 6 }, orderColumn: 0, firstRow: 2, name: 'Lote', workbookId: 'book', sheet: 0, sourceId, bases: [], layouts: [] };
  const result = worksheetOrders(convertStaffWorkbook(data));
  assert.equal(result.length, 1); assert.equal(result[0].barcode, '0000000123');
  assert.deepEqual(result[0].items.map(item => item.text), ['Ana "Maria"', 'Ana "Maria"']);
  assert.equal(result[0].dueDay, '2026-12-23');
  assert.throws(() => worksheetOrders(convertStaffWorkbook({ ...data, rows: [['123', 'Kit', '', 'Ana', '2026-12-23', '1', 'Shopee']] })), /sem rastreio/);
});

test('origem desconhecida exige confirmação e as outras unidades usam a mesma origem', async () => {
  const f = fixture(), a = { ...order('BR100001', 'Kit', 2), marketplace: undefined, marketplacePending: true as const };
  f.label(a.barcode); await f.save([a]);
  const job = { barcode: a.barcode, baseId, layoutId };
  const first = productionBinding({ barcode: a.barcode, unitKey: a.items[0].unitKey }, a.barcode)!;
  await assert.rejects(f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, job, first, undefined, 1)), /Confirme TikTok/);
  await f.db.runTransaction(async tx => { const result = await prepareWorksheetBatch(f.db, tx, { ...job, marketplace: 'shopee' }, first, { batchId: 'lote', itemId: '1' }, 1); result.write(); });
  await f.save([a]);
  const saved = (await f.list())[0]; assert.equal(saved.marketplace, 'shopee');
  const second = productionBinding({ barcode: a.barcode, unitKey: a.items[1].unitKey }, a.barcode)!;
  await assert.rejects(f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, { ...job, marketplace: 'tiktok' }, second, undefined, 1)), /mesma origem/);
  const changed = structuredClone(a); changed.items[1].text = 'Outro nome';
  await assert.rejects(f.save([changed]), /já foi iniciado/);
});

test('uma fila antiga não pode gerar texto anterior após reimportação do mesmo rastreio', async () => {
  const f = fixture(), a = order('BR200001', 'Kit');
  f.label(a.barcode); await f.save([a]);
  const before = (await f.list())[0];
  a.items[0].text = 'Novo nome'; await f.save([a]);
  const after = (await f.list())[0];
  assert.equal(after.version, before.version + 1);
  const binding = productionBinding({ barcode: a.barcode, unitKey: a.items[0].unitKey }, a.barcode)!;
  const job = { barcode: a.barcode, baseId, layoutId };
  await assert.rejects(f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, job, binding, undefined, before.version)), /pedido foi atualizado/);
  await f.db.runTransaction(async tx => { await prepareWorksheetBatch(f.db, tx, job, binding, undefined, after.version); });
});

test('CSV e fabricação independem da etiqueta; unidades sem base continuam exportáveis e vínculo tardio reconhece lote feito', async () => {
  const f = fixture(), a = order('0000000123', 'Kit', 2), b = order('BR000002', 'SEM BASE');
  a.items[0].text = 'Ana "Maria", Silva';
  await f.save([a, b]);
  const pending = await f.list();
  assert.equal(pending.find(o => o.barcode === a.barcode)!.route, 'automatic');
  assert.equal(pending.find(o => o.barcode === b.barcode)!.route, 'unlinked');
  const rows = worksheetCsvRows(pending);
  assert.equal(rows.length, 4);
  assert.deepEqual(parseStaffPdfCsv(selectedColumnsCsv(rows, [0,1,2,3,4,5,6], ',')), rows);
  assert.equal(rows.filter(row => row[1] === a.barcode).length, 2);
  assert.ok(rows.some(row => row[1] === b.barcode && row[2] === 'SEM BASE'));
  const bindings = a.items.map(item => productionBinding({ barcode: a.barcode, unitKey: item.unitKey }, a.barcode)!);
  for (const [index, binding] of bindings.entries()) await f.db.runTransaction(async tx => {
    const prepared = await prepareWorksheetBatch(f.db, tx, { barcode: a.barcode, baseId, layoutId }, binding, { batchId: 'lote', itemId: String(index) }, 1);
    prepared.write();
  });
  f.docs.set(PRODUCTION_EVENTS + '/receipt', newProductionEvent('lote', 'hash', bindings, now));
  await applyProductionEvent(f.db, 'receipt', now);
  const page = f.label(a.barcode);
  assert.equal((await manualOrderStatus(f.db, a.barcode)).done, true);
  assert.ok(f.docs.has(page));
  assert.equal(worksheetCsvRows(await f.list()).length, 2);
});

test('limpeza seletiva preserva etiquetas e vínculos de lotes, rejeita versões antigas e permite reimportação', async () => {
  const f = fixture(), a = order('BR000001', 'Kit'), b = order('BR000002', 'Kit'), c = order('BR000003', 'Kit', 2), d = order('BR000004', 'Kit'), e = order('BR000005', 'Kit'), g = order('BR000006', 'Kit');
  b.items[0].text = 'X'.repeat(501); const label = f.label(b.barcode);
  f.label(e.barcode);
  await f.save([a,b,c,d,e,g]);
  const targets = (await f.list()).map(({ barcode, version }) => ({ barcode, version }));
  const bind = productionBinding({ barcode: c.barcode, unitKey: c.items[0].unitKey }, c.barcode)!;
  await f.db.runTransaction(async tx => { const prepared = await prepareWorksheetBatch(f.db, tx, { barcode: c.barcode, baseId, layoutId }, bind, { batchId: 'lote', itemId: '1' }, 1); prepared.write(); });
  const dRef = manualOrderRef(f.db, d.barcode).path;
  f.docs.set(dRef, { ...f.docs.get(dRef), reviewBatchId: 'lote-ativo', reviewBatchExpiresAt: Date.now() + 60_000 });
  g.items[0].text = 'Atualizado'; await f.save([g]);
  const result = await clearSharedWorksheet(f.db, targets, actor, Date.now());
  assert.deepEqual(new Set(result.removed), new Set([a.barcode, b.barcode]));
  assert.equal(result.skipped.length, 4);
  assert.ok(f.docs.has(label));
  assert.equal((await manualOrderStatus(f.db, b.barcode)).inWorksheet, false);
  assert.equal((await manualOrderStatus(f.db, c.barcode)).inWorksheet, true);
  await checkManualOrder(f.db, b.barcode);
  assert.ok(!(await f.list()).some(order => result.removed.includes(order.barcode)));
  const binding = productionBinding({ barcode: a.barcode, unitKey: a.items[0].unitKey }, a.barcode)!;
  const job = { barcode: a.barcode, baseId, layoutId };
  await assert.rejects(f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, job, binding, undefined, 1)), /removido/);
  await f.save([a]);
  assert.equal((await f.list()).find(o => o.barcode === a.barcode)!.version, 3);
  await assert.rejects(f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, job, binding, undefined, 1)), /atualizado/);
  await f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, job, binding, undefined, 3));
});

test('notas distintas são reunidas por rastreio, mantidas no CSV e atualizadas sem refazer unidades', async () => {
  const f = fixture();
  const data = { rows: [
    ['123', 'Kit', '0000000123', 'Ana', '2026-12-23', '2', 'Shopee', 'Eva'],
    ['123', 'Kit', '0000000123', 'Maria', '2026-12-23', '1', 'Shopee', 'Com carinho'],
  ], columns: { modelo: 1, barcode: 2, nome: 3, prazo_envio: 4, quantidade_itens: 5, origem: 6, notas_do_comprador: 7 }, orderColumn: 0, firstRow: 2, name: 'Lote', workbookId: 'book', sheet: 0, sourceId, bases: [], layouts: [] };
  const orders = worksheetOrders(convertStaffWorkbook(data));
  assert.equal(orders[0].buyerNote, 'Eva\n\nCom carinho');
  assert.equal(orders[0].items.length, 3);
  await f.save(orders);
  const stored = f.docs.get(PRODUCTION_ORDERS + '/' + productionOrderId(orders[0].barcode))!;
  assert.equal(stored.buyerNote, 'Eva\n\nCom carinho');
  const before = (await f.list())[0];
  const rows = worksheetCsvRows([before]);
  assert.equal(rows[0].at(-1), 'notas_do_comprador');
  assert.equal(rows[1].at(-1), stored.buyerNote);
  const { buyerNote, ...withoutNote } = orders[0];
  await f.save([withoutNote]);
  assert.equal((await f.list())[0].buyerNote, buyerNote);
  await f.save([{ ...orders[0], buyerNote: '' }]);
  const after = (await f.list())[0];
  assert.equal(after.buyerNote, '');
  assert.equal(after.version, before.version);
});
