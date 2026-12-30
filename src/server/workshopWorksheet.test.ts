import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryFirestore } from '../../test/helpers/memoryFirestore.js';
import { defaultPdfLayout } from '../lib/staffPdf.js';
import { convertStaffWorkbook } from '../lib/staffWorkbookConversion.js';
import { worksheetOrders, worksheetCsvRows } from '../lib/workshopWorksheet.js';
import type { WorksheetOrder } from '../lib/workshopWorksheet.js';
import { recordSharedWorksheet, listSharedWorksheet, prepareWorksheetBatch, clearSharedWorksheet } from './workshopWorksheet.js';
import { clearImportDraft } from './workshopImportDraft.js';
import { moveObservationToManual, checkManualOrder, manualOrderStatus, manualOrderRef, recordManualWorksheet, prepareManualCompletion } from './workshopManualOrders.js';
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
  assert.equal((await manualOrderStatus(f.db, orders[499].barcode)).manualPending, true);
  assert.equal((await manualOrderStatus(f.db, orders[0].barcode)).manualPending, false);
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
  assert.equal((await manualOrderStatus(f.db, b.barcode)).manualPending, true);
  f.base('Foto', 'd'.repeat(32), 'e'.repeat(32)); assert.equal((await by(mixed.barcode)).items.length, 3);
  assert.equal((await manualOrderStatus(f.db, b.barcode)).manualPending, false, 'O vínculo resolve a classificação na leitura sem reimportar');
  // The manual batch retains its own identity even when a base is subsequently available.
  const bPath = manualOrderRef(f.db, b.barcode).path;
  f.docs.set(bPath, { ...f.docs.get(bPath), pendingManualBatchId: 'manual-lote' });
  const pending = await manualOrderStatus(f.db, b.barcode);
  assert.equal(pending.route, 'review'); assert.equal(pending.manualPending, true);
  assert.equal(pending.done, false);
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

test('CSV e fabricação independem da etiqueta; unidades sem base não são exportáveis e vínculo tardio reconhece lote feito', async () => {
  const f = fixture(), a = order('0000000123', 'Kit', 2), b = order('BR000002', 'SEM BASE');
  a.items[0].text = 'Ana "Maria", Silva';
  await f.save([a, b]);
  const pending = await f.list();
  assert.equal(pending.find(o => o.barcode === a.barcode)!.route, 'automatic');
  assert.equal(pending.find(o => o.barcode === b.barcode)!.route, 'unlinked');
  const rows = worksheetCsvRows(pending);
  assert.equal(rows.length, 3);
  assert.deepEqual(parseStaffPdfCsv(selectedColumnsCsv(rows, [0,1,2,3,4,5,6], ',')), rows);
  assert.equal(rows.filter(row => row[1] === a.barcode).length, 2);
  assert.ok(!rows.some(row => row[1] === b.barcode));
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
  assert.equal(worksheetCsvRows(await f.list()).length, 1);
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

test('SKU de marketplace + variação: vínculo cadastrado depois do XLSX prevalece sobre nomes e reclassifica sem reimportar', async () => {
  const { labelBaseIdentity } = await import('../lib/staffLabelImport.js');
  const { MANUAL_DESIGN_SIGNAL } = await import('../lib/workshopManualMetrics.js');
  const f = fixture();
  f.base('Cristã 04', 'd'.repeat(32), 'e'.repeat(32));
  f.base('Cristã 09', 'f'.repeat(32), '1'.repeat(32));
  const sku = '1738216223545132888';
  const data = { rows: [
    ['001', sku, 'BR100000001', 'Ana', '2026-12-23', '2', 'Shopee', 'Cristã 04'],
    ['002', sku, 'BR100000002', 'Eva', '2026-12-23', '1', 'Shopee', 'Cristã 09'],
    ['003', sku, 'BR100000003', 'Bia', '2026-12-23', '1', 'Shopee', 'Outro tema'],
  ], columns: { modelo: 1, barcode: 2, nome: 3, prazo_envio: 4, quantidade_itens: 5, origem: 6, variacao: 7 }, orderColumn: 0, firstRow: 2, name: 'Lote', workbookId: 'book', sheet: 0, sourceId, bases: [], layouts: [] };
  const entries = worksheetOrders(convertStaffWorkbook(data));
  assert.equal(entries[0].items[0].sku, sku);
  assert.equal(entries[0].items[0].variation, 'Cristã 04');
  assert.deepEqual(entries[0].items.map(item => item.unitKey), [JSON.stringify([sku, 0]), JSON.stringify([sku, 1])]);
  await f.save(entries);
  const initial = await f.list();
  assert.equal(initial.find(o => o.barcode === entries[0].barcode)!.items[0].baseId, 'd'.repeat(32));
  assert.equal(initial.find(o => o.barcode === entries[2].barcode)!.route, 'unlinked');
  const bind = (variation: string, id: string, revision: string) => {
    const identity = labelBaseIdentity({ sku, description: 'Produto', variation });
    f.docs.set('_staffLabelBaseBindings/' + revision, { identity, baseId: id });
    f.docs.set(PRODUCTION_EVENTS + '/' + MANUAL_DESIGN_SIGNAL, { bindingsRevision: revision });
  };
  // Explicit binding takes precedence over a name match, and immediately invalidates the cached recipe.
  bind('Cristã 04', baseId, 'one');
  bind('Outro tema', 'f'.repeat(32), 'two');
  const routed = await f.list();
  const first = routed.find(o => o.barcode === entries[0].barcode)!;
  assert.equal(first.version, initial.find(o => o.barcode === first.barcode)!.version);
  assert.equal(first.items[0].baseId, baseId);
  assert.equal(routed.find(o => o.barcode === entries[1].barcode)!.items[0].baseId, 'f'.repeat(32));
  bind('Cristã 09', 'f'.repeat(32), 'four');
  assert.equal((await f.list()).find(o => o.barcode === entries[1].barcode)!.items[0].baseId, 'f'.repeat(32));
  assert.equal(routed.find(o => o.barcode === entries[2].barcode)!.items[0].baseId, 'f'.repeat(32));
  assert.equal(worksheetCsvRows([first])[1][2], 'Kit');
  const unit = productionBinding({ barcode: first.barcode, unitKey: first.items[0].unitKey }, first.barcode)!;
  await f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, { barcode: first.barcode, baseId, layoutId }, unit, undefined, first.version));
  f.docs.set('_staffLabelBaseBindings/one', { identity: labelBaseIdentity({ sku, description: '', variation: 'Cristã 04' }), baseId: 'd'.repeat(32) });
  f.docs.set(PRODUCTION_EVENTS + '/' + MANUAL_DESIGN_SIGNAL, { bindingsRevision: 'three' });
  await assert.rejects(f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, { barcode: first.barcode, baseId, layoutId }, unit, undefined, first.version)), /base ou o molde mudou/);
  assert.equal((await manualOrderStatus(f.db, first.barcode)).route, 'automatic');
});

test('XLSX antigo recupera somente a variação inequívoca da etiqueta ativa, sem adivinhar quando houver duas', async () => {
  const { labelBaseIdentity } = await import('../lib/staffLabelImport.js');
  const f = fixture(), sku = '1738216223545132888';
  const old = order('BR100100001', sku), ambiguous = order('BR100100002', sku);
  const product = { sku, description: 'Devocional', variation: 'Cristã 04' };
  const other = { ...product, variation: 'Cristã 09' };
  f.docs.set('_staffLabelBaseBindings/one', { identity: labelBaseIdentity(product), baseId });
  f.docs.set('_staffLabelBaseBindings/two', { identity: labelBaseIdentity(other), baseId });
  const page = f.label(old.barcode), page2 = f.label(ambiguous.barcode);
  f.docs.set(page, { state: 'ready', label: { tracking: { barcode: old.barcode }, products: [product] } });
  f.docs.set(page2, { state: 'ready', label: { tracking: { barcode: ambiguous.barcode }, products: [product, other] } });
  await f.save([old, ambiguous]);
  const result = await f.list();
  assert.equal(result.find(o => o.barcode === old.barcode)!.items[0].baseId, baseId);
  assert.equal(result.find(o => o.barcode === ambiguous.barcode)!.route, 'review');
  assert.equal((await manualOrderStatus(f.db, old.barcode)).route, 'automatic');
  assert.equal((await manualOrderStatus(f.db, ambiguous.barcode)).route, 'review');
});

test('receita válida por nome dispensa vínculo duplicado; base sem molde e remoção explícita continuam manuais', async () => {
  const { labelBaseIdentity } = await import('../lib/staffLabelImport.js');
  const { touchWorksheetLibrary } = await import('./workshopManualSignals.js');
  const f = fixture(), item = order('BR900000001', 'Kit');
  const page = f.label(item.barcode), product = { sku: 'Kit', variation: '', description: 'Kit' };
  f.docs.set(page, { number: 1, state: 'ready', label: { tracking: { barcode: item.barcode }, products: [product] } });
  await f.save([item]);
  const check = async (expected: string) => {
    const data = await f.list();
    assert.equal(data[0].route, expected);
    assert.equal(worksheetCsvRows(data).length, expected === 'automatic' ? 2 : 1);
    assert.equal((await manualOrderStatus(f.db, item.barcode)).manualPending, expected === 'manual');
    assert.equal((await readManualDesignMetrics(f.db, '2026-12-22')).pending, expected === 'manual' ? 1 : 0);
  };
  await check('automatic');
  const path = '_staffLabelBaseBindings/test';
  const binding = { identity: labelBaseIdentity(product), baseId };
  f.docs.set(path, binding);
  const template = f.docs.get('_staffPdfLayouts/' + layoutId)!;
  f.docs.delete('_staffPdfLayouts/' + layoutId);
  await f.db.runTransaction(async tx => { touchWorksheetLibrary(f.db, tx); });
  await check('manual');
  f.docs.set('_staffPdfLayouts/' + layoutId, template);
  await f.db.runTransaction(async tx => { touchWorksheetLibrary(f.db, tx); });
  await check('automatic');
  f.docs.set(path, { ...binding, baseId: null });
  await f.db.runTransaction(async tx => { touchWorksheetLibrary(f.db, tx); });
  await check('manual');
});


test('508 rastreios com produtos reais na etiqueta: 267 receitas identificadas, 241 manuais, sem criar vínculos redundantes', async () => {
  const { labelBaseIdentity } = await import('../lib/staffLabelImport.js');
  const f = fixture();
  const records = Array.from({ length: 508 }, (_, i) => order('BR' + String(900000000 + i), i < 134 ? 'Kit' : i < 201 ? '1738216223545132888' : i < 267 ? 'SKU PLANILHA' : 'SEM BASE'));
  for (const [i, item] of records.entries()) {
    const page = f.label(item.barcode);
    const product = i < 134 ? { sku: 'MARKETPLACE' + i, description: 'Título do anúncio', variation: 'Opção de capa' }
      : i < 201 ? { sku: '1738216223545132888', description: 'Título do anúncio', variation: 'Kit' }
      : i < 267 ? { sku: 'SKU ETIQUETA', description: 'Título do anúncio', variation: 'Opção A' }
      : { sku: 'MANUAL' + i, description: 'Personalizado', variation: '' };
    if (i >= 134 && i < 201) item.items[0].variation = 'Kit';
    if (i === 201) f.docs.set('_staffLabelBaseBindings/link', { identity: labelBaseIdentity(product), baseId });
    f.docs.set(page, { number: i + 1, state: 'ready', label: { tracking: { barcode: item.barcode }, products: [product] } });
  }
  for (let start = 0; start < records.length; start += 25) await f.save(records.slice(start, start + 25));
  const results = await f.list();
  assert.equal(results.filter(row => row.route === 'automatic').length, 267);
  assert.equal(results.filter(row => row.route === 'manual').length, 241);
  assert.ok(results.filter(row => row.route === 'manual').every(row => row.routingIssue === 'Sem base e molde válidos'));
  assert.equal(worksheetCsvRows(results).length, 268);
  assert.equal((await readManualDesignMetrics(f.db, '2026-12-22')).pending, 241);
  for (const i of [0, 134, 201, 266]) {
    const item = records[i], row = results.find(row => row.barcode === item.barcode)!;
    assert.equal((await manualOrderStatus(f.db, item.barcode)).manualPending, false);
    const binding = productionBinding({ barcode: item.barcode, unitKey: item.items[0].unitKey }, item.barcode)!;
    await f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, { barcode: item.barcode, baseId, layoutId }, binding, undefined, row.version));
    await assert.rejects(checkManualOrder(f.db, item.barcode), /planilha/);
  }
  assert.equal((await manualOrderStatus(f.db, records[507].barcode)).manualPending, true);
  assert.equal([...f.docs.keys()].filter(path => path.startsWith('_staffLabelBaseBindings/')).length, 1);
});

test('vínculo explícito da etiqueta seleciona receita pelo rastreio; variantes conflitantes e molde de outra base não são adivinhados', async () => {
  const { labelBaseIdentity } = await import('../lib/staffLabelImport.js');
  const f = fixture(), a = order('BR900001010', 'ALIAS'), b = order('BR900001011', 'Kit'), c = order('BR900001012', 'NUM'),
    d = order('BR900001013', 'Kit'), mixed = order('BR900001014', 'Kit');
  f.base('Outro', 'e'.repeat(32), 'f'.repeat(32));
  const valid = { sku: 'NUM', description: 'Anúncio', variation: 'Azul' };
  const invalid = { sku: 'NUM', description: 'Anúncio', variation: 'Rosa' };
  const removed = { sku: 'REMOVIDO', description: 'Anúncio', variation: '' };
  const unidentified = { sku: 'SEM-MOLDE', description: 'Anúncio', variation: '' };
  const set = (item: WorksheetOrder, products: typeof valid[]) => {
    const page = f.label(item.barcode);
    f.docs.set(page, { state: 'ready', label: { tracking: { barcode: item.barcode }, products } });
  };
  f.docs.set('_staffLabelBaseBindings/valid', { identity: labelBaseIdentity(valid), baseId });
  f.docs.set('_staffLabelBaseBindings/removed', { identity: labelBaseIdentity(removed), baseId: null });
  f.docs.set('_staffPdfBases/' + 'd'.repeat(32), { status: 'ready', name: 'SemMolde.pdf', pageCount: 1 });
  f.docs.set('_staffLabelBaseBindings/invalid', { identity: labelBaseIdentity(unidentified), baseId: 'd'.repeat(32) });
  set(a, [valid]); set(b, [removed]); set(c, [invalid]);
  c.items[0].variation = 'Azul';
  set(d, [unidentified]); set(mixed, [valid, unidentified]);
  mixed.items.push(order(mixed.barcode, 'Outro').items[0]);
  await f.save([a, b, c, d, mixed]);
  const result = await f.list();
  for (const item of [b, c, d, mixed]) {
    assert.equal(result.find(row => row.barcode === item.barcode)!.route, 'manual');
    assert.equal((await manualOrderStatus(f.db, item.barcode)).manualPending, true);
  }
  assert.equal(result.find(row => row.barcode === a.barcode)!.items[0].baseId, baseId);
  assert.equal(worksheetCsvRows(result).length, 2);
});

test('variações compostas com SKU de etiqueta diferente e quantidade intrusa são vinculadas à receita correta; base sem molde continua manual', async () => {
  const { labelBaseIdentity } = await import('../lib/staffLabelImport.js');
  const f = fixture(), leo = 'd'.repeat(32), secreto = 'e'.repeat(32), leoMold = 'f'.repeat(32), secretoMold = '1'.repeat(32);
  f.base('Leão 02', leo, leoMold);
  f.base('No Secreto com Deus', secreto, secretoMold);
  const entry = order('BR900001020', 'SKU-XLS-LEAO');
  entry.items[0].variation = 'Leão 02';
  entry.items.push({ ...order(entry.barcode, 'SKU-XLS-SEGREDO', 2).items[0], variation: 'No Secreto com Deus' }, { ...order(entry.barcode, 'SKU-XLS-SEGREDO', 2).items[1], variation: 'No Secreto com Deus' });
  const page = f.label(entry.barcode);
  const products = [{ sku: 'PLATAFORMA-1', variation: 'Leão 02', description: 'Devocional', quantity: 1 }, { sku: 'PLATAFORMA-2', variation: 'No (2) Secreto com Deus', description: 'Devocional', quantity: 2 }];
  f.docs.set(page, { state: 'ready', label: { tracking: { barcode: entry.barcode }, products } });
  f.docs.set('_staffLabelBaseBindings/one', { identity: labelBaseIdentity(products[0]), baseId: leo });
  f.docs.set('_staffLabelBaseBindings/two', { identity: labelBaseIdentity({ ...products[1], variation: 'No Secreto com Deus' }), baseId: secreto });
  await f.save([entry]);
  const row = (await f.list())[0];
  assert.equal(row.route, 'automatic');
  assert.deepEqual(row.items.map(item => item.baseId), [leo, secreto, secreto]);
  assert.equal((await manualOrderStatus(f.db, entry.barcode)).manualPending, false);
  assert.equal((await readManualDesignMetrics(f.db, '2026-12-22')).pending, 0);
  for (const job of row.items) await f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, job, productionBinding({ barcode: entry.barcode, unitKey: job.unitKey }, entry.barcode)!, undefined, row.version));
  f.docs.delete('_staffPdfLayouts/' + secretoMold);
  assert.equal((await f.list())[0].route, 'manual');
});

test('confirmação física remove pedido da planilha sem fabricar lote e não o reinsere na reimportação', async () => {
  const { preparePhysicalCompletion } = await import('./workshopPhysicalCompletion.js');
  const f = fixture(), entry = order('BR900001021', 'Kit', 2);
  f.label(entry.barcode); await f.save([entry]);
  const id = productionOrderId(entry.barcode), ref = f.db.collection(PRODUCTION_ORDERS).doc(id);
  await f.db.runTransaction(async tx => {
    const saved = (await tx.get(ref)).data()!;
    const apply = await preparePhysicalCompletion(f.db, tx, { ...saved, id } as any, actor.uid, now, 'checkout', [], '2026-12-22', 'job');
    apply();
  });
  assert.equal((await f.list()).length, 0);
  const status = await manualOrderStatus(f.db, entry.barcode);
  assert.equal(status.done, true); assert.equal(status.packedDay, '2026-12-22'); assert.equal(status.manualPending, false);
  assert.equal((await readManualDesignMetrics(f.db, '2026-12-22')).doneToday, 0);
  await f.save([entry]); assert.equal((await f.list()).length, 0);
  const job = { barcode: entry.barcode, baseId, layoutId };
  await assert.rejects(f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, job, productionBinding({ barcode: entry.barcode, unitKey: entry.items[0].unitKey }, entry.barcode)!, undefined, 1)), /já foi gerada/);
});

test('observação encaminha pedido composto inteiro à edição livre, bloqueia rota automática e mantém indicadores', async () => {
  const f = fixture(), a = order('BR000091', 'Kit', 3), page = f.label(a.barcode);
  f.docs.set(page, { state: 'ready', label: { tracking: { barcode: a.barcode }, products: [{ sku:'Kit', description:'Caderno', variation:'Azul', quantity:3 }] } });
  await f.save([a]);
  const link = { barcode: a.barcode, importId: 'a'.repeat(64), revision: 'c'.repeat(32), number: 1 };
  const work = await moveObservationToManual(f.db, link, actor, now);
  assert.equal(work.link.unitCount, 3);
  assert.deepEqual(work.unitTitles, ['Caderno · Azul', 'Caderno · Azul', 'Caderno · Azul']);
  assert.equal((await f.list())[0].route, 'manual');
  assert.equal((await manualOrderStatus(f.db, a.barcode)).manualPending, true);
  assert.equal((await readManualDesignMetrics(f.db, '2026-12-22')).pending, 1);
  await checkManualOrder(f.db, a.barcode);
  await assert.rejects(f.db.runTransaction(tx => prepareWorksheetBatch(f.db, tx, { barcode:a.barcode, baseId, layoutId }, productionBinding({ barcode:a.barcode, unitKey:a.items[0].unitKey }, a.barcode), undefined, 1)), /edição livre/);
  await f.save([a]); assert.equal((await f.list())[0].route, 'manual');
  const result = await clearImportDraft(f.db, { sourceId }, actor, now);
  assert.equal(result.skipped.length, 1);
  assert.equal((await f.list())[0].route, 'manual');
});
test('observação impede etiqueta divergente ou pedido com lote iniciado', async () => {
  const f = fixture(), a = order('BR000092', 'Kit', 2), path = f.label(a.barcode);
  const link = { barcode: a.barcode, importId: 'a'.repeat(64), revision: 'c'.repeat(32), number: 1 };
  await f.save([a]);
  f.docs.set(path, { state: 'ready', label: { tracking: { barcode: a.barcode }, products: [{ sku:'Kit', quantity:1 }] } });
  await assert.rejects(moveObservationToManual(f.db, link, actor, now), /quantidade da planilha diverge/);
  f.docs.set(path, { state: 'ready', label: { tracking: { barcode: a.barcode }, products: [{ sku:'Kit', quantity:2 }] } });
  const ref = manualOrderRef(f.db, a.barcode).path; f.docs.set(ref, {...f.docs.get(ref), reviewBatchId:'lote'});
  await assert.rejects(moveObservationToManual(f.db, link, actor, now), /já foi iniciado/);
  assert.equal(f.docs.get(ref)?.observationManual, undefined);
});
test('limpa somente a importação compartilhada selecionada, conserva etiquetas e lote e bloqueia gravação atrasada', async () => {
  const f = fixture(), a = order('BR000093','Kit'), b = order('BR000094','Kit'), c = order('BR000095','Kit');
  const label = f.label(a.barcode);
  const other = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  await f.save([a,b]); await recordSharedWorksheet(f.db, other, [c], actor, now);
  const bRef = manualOrderRef(f.db,b.barcode).path; f.docs.set(bRef,{...f.docs.get(bRef),reviewBatchId:'lote'});
  const result = await clearImportDraft(f.db, { sourceId }, actor, now);
  assert.deepEqual(result.removed,[a.barcode]); assert.deepEqual(result.skipped.map(row=>row.barcode),[b.barcode]);
  assert.ok(f.docs.has(label)); assert.equal(f.docs.get(PRODUCTION_ORDERS+'/'+productionOrderId(a.barcode))?.imported,false);
  assert.deepEqual((await f.list()).map(row=>row.barcode).sort(),[b.barcode,c.barcode]);
  await assert.rejects(f.save([a]), /importação foi limpa/);
  await assert.rejects(importProductionOrders(f.db,[{barcode:a.barcode,reference:'A',dueDay:null,units:[a.items[0].unitKey]}],now,sourceId),/importação foi limpa/);
  await assert.rejects(recordManualWorksheet(f.db,sourceId,[{barcode:a.barcode,matched:true,dueDay:null}],actor,now),/importação foi limpa/);
  await recordSharedWorksheet(f.db,other,[a],actor,now);
  assert.ok((await f.list()).some(row=>row.barcode===a.barcode));
});
test('limpeza CSV preserva outras origens, observações, e só limpa legado com mesmas unidades', async () => {
  const f=fixture(), other='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const build=(barcode:string, unit='["kit",0]')=>({barcode,reference:barcode,dueDay:'2026-12-23',units:[unit]});
  const [a,b,c,d,e]=['BR000096','BR000097','BR000098','BR000099','BR000100'].map(code=>build(code));
  await importProductionOrders(f.db,[a,b,c],now,sourceId);
  await importProductionOrders(f.db,[c],now,other);
  await recordManualWorksheet(f.db,sourceId,[d,e].map(row=>({barcode:row.barcode,matched:true,dueDay:row.dueDay})),actor,now);
  await importProductionOrders(f.db,[d,e],now); // old version, no source ID
  const result=await clearImportDraft(f.db,{sourceId,preserve:[b.barcode],legacyOrders:[d,{...e,units:['outro']}]},actor,now);
  assert.deepEqual(result.removed.sort(),[a.barcode,d.barcode].sort());
  assert.deepEqual(result.skipped.map(row=>row.barcode).sort(),[b.barcode,c.barcode,e.barcode].sort());
  for(const row of [b,c,e]) assert.equal(f.docs.get(PRODUCTION_ORDERS+'/'+productionOrderId(row.barcode))?.imported,true);
  assert.equal(f.docs.get(PRODUCTION_ORDERS+'/'+productionOrderId(d.barcode))?.dueDay,null);
  assert.equal((await manualOrderStatus(f.db,d.barcode)).inWorksheet,false);
});
