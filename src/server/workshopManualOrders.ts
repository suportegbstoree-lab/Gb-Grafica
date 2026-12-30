import { assertImportDraftActive, clearImportDraft } from './workshopImportDraft.js';
import { checkManualLabel } from './workshopManualLabels.js';
import { readActiveLabelIndex } from './workshopActiveLabels.js';
import { matchLabelBarcodes } from './staffLabelTracking.js';
import type { LabelProduct } from '../lib/staffLabelImport.js';
import { touchManualDesigns } from './workshopManualSignals.js';
import express from 'express';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { OperationsError, validDay } from '../lib/operations.js';
import { labelBarcode } from '../lib/staffLabelTracking.js';
import { PRODUCTION_ORDERS, fulfillmentDay, productionDay, type ProductionOrder } from '../lib/workshopProduction.js';
import { MANUAL_ORDERS, manualLabelLink, manualMinimumPages, type ObservationManualWork, type ManualOrderStatus, type ManualWorksheetOrder } from '../lib/workshopManualOrders.js';
import { readWorksheetLibrary } from './workshopWorksheetLibrary.js';
import { worksheetResolver, type WorksheetLibrary } from '../lib/workshopWorksheet.js';
import { worksheetRouting, batchLibrary, pendingManualBatch, recordSharedWorksheet, listSharedWorksheet, clearSharedWorksheet, type StoredWorksheet } from './workshopWorksheet.js';
import { productionOrderId, initialOrder, reconcileProduction } from './workshopProduction.js';
import { preparePhysicalCompletion } from './workshopPhysicalCompletion.js';
import { labelCheckoutManifest } from './workshopCheckoutLabels.js';
import type { WorkActor } from './workRouter.js';
import { isStaffPdfMarketplace } from '../lib/staffPdfMarketplace.js';

export { MANUAL_ORDERS } from '../lib/workshopManualOrders.js';
export const manualOrderRef = (db: Firestore, code: string) => db.collection(MANUAL_ORDERS).doc(productionOrderId(code));
export async function prepareManualCompletion(db: Firestore, tx: Transaction, barcode: string, item: { batchId: string; documentId: string; completedAt: string }, actor: WorkActor) {
  const ref = manualOrderRef(db, barcode), old = (await tx.get(ref)).data();
  return () => {
    if (old?.barcode === barcode && Number.isFinite(old.lotCompletedAt)) return;
    touchManualDesigns(db, tx);
    tx.set(ref, { barcode, ...(old?.worksheet ? { worksheetPending: false } : {}), completedAt: old?.completionSource && Number.isFinite(old.completedAt) ? Math.min(old.completedAt, Date.parse(item.completedAt)) : Date.parse(item.completedAt), lotCompletedAt: Date.parse(item.completedAt), pendingManualBatchId: null, completedBy: old?.completionSource && Number.isFinite(old.completedAt) && old.completedAt <= Date.parse(item.completedAt) ? old.completedBy ?? actor.uid : actor.uid, batchId: item.batchId, documentId: item.documentId }, { merge: true });
  };
}
export async function manualOrderStatus(db: Firestore, barcode: string, tx?: Transaction, library?: () => Promise<WorksheetLibrary>, labelProducts?: () => Promise<Map<string, LabelProduct[]>>, preloaded?: { manual: FirebaseFirestore.DocumentData | undefined; production: FirebaseFirestore.DocumentData | undefined }): Promise<ManualOrderStatus> {
  const refs = [manualOrderRef(db, barcode), db.collection(PRODUCTION_ORDERS).doc(productionOrderId(barcode))];
  const [record, order] = preloaded ? [preloaded.manual, preloaded.production] :
    (await Promise.all(refs.map(ref => tx ? tx.get(ref) : ref.get()))).map(doc => doc.data());
  const verified = record?.barcode === barcode ? record : undefined;
  const marketplace = verified && 'marketplace' in verified ? verified.marketplace : order?.barcode === barcode ? order.marketplace : undefined;
  let products = new Map<string, LabelProduct[]>();
  if (labelProducts) products = await labelProducts();
  else await matchLabelBarcodes(db, [barcode], true, products);
  const labelItems = products.get(barcode) ?? [];
  const models = verified?.worksheet || verified?.observationManual || labelItems.length ? await (library ? library() : readWorksheetLibrary(db, tx)) : undefined;
  const resolve = models && worksheetResolver(models);
  const route = (verified?.worksheet || verified?.observationManual) && models && resolve ? worksheetRouting(verified as StoredWorksheet, order, resolve, models.truncated, labelItems).route : undefined;
  // Legacy XLSX/CSV metadata does not establish a usable mold. A valid label recipe does.
  const labelManual = labelItems.length && models && !models.truncated && resolve
    ? labelItems.some(product => !resolve(product.sku, product.variation, product.description)) : undefined;
  // The production receipt is written only after the archive exists, and checks every required unit.
  const knownOrder = order?.barcode === barcode ? order : undefined;
  const productionDone = knownOrder?.productionComplete === true && Number.isFinite(knownOrder.producedAt);
  const packed = knownOrder && !knownOrder.cancelled ? fulfillmentDay(knownOrder) : null;
  let manualDone = Number.isFinite(verified?.completedAt);
  // Older clients marked a manual item ready before consolidation. For a retained batch, verify its archive.
  if (manualDone && !verified?.completionSource && !Number.isFinite(verified?.lotCompletedAt) && verified?.batchId) {
    const batchRef = db.collection('_staffPdfBatches').doc(verified.batchId);
    const batch = (await (tx ? tx.get(batchRef) : batchRef.get())).data();
    if (batch && ![batch.archive, batch.consolidatedArchive].some(archive =>
      archive?.fingerprint && archive.fileCount === batch.fileCount)) manualDone = false;
  }
  const fallbackDone = Number.isFinite(verified?.lotCompletedAt) && !(knownOrder?.required?.length);
  const completedAt = manualDone ? verified!.completedAt : productionDone ? knownOrder!.producedAt : fallbackDone ? verified!.lotCompletedAt : undefined;
  const inWorksheet = typeof verified?.worksheetMatch === 'boolean' || knownOrder?.imported === true;
  const manualBatch = pendingManualBatch(verified as StoredWorksheet | undefined);
  const inBatch = Boolean(verified?.reviewBatchId && (!Number.isFinite(verified.reviewBatchExpiresAt) || verified.reviewBatchExpiresAt > Date.now()) ||
    manualBatch || Number.isFinite(verified?.completedAt));
  const done = Number.isFinite(completedAt);
  // A generic review batch is not proof of manual work (CSV uses it too).
  // Preserve an actual manual batch in the pending list until consolidation.
  const manualPending = !done && !packed && !knownOrder?.cancelled && !knownOrder?.productionComplete &&
    (manualBatch || Number.isFinite(verified?.completedAt) || (!inBatch && (route ? route === 'manual' : (labelManual ?? !inWorksheet) && !Object.keys(knownOrder?.completed ?? {}).length)));
  const worksheetProducts = verified?.worksheet?.items?.map((item: { sku: string; variation?: string }) =>
    ({ sku: item.sku, ...(typeof item.variation === 'string' ? { variation: item.variation } : {}) }));
  return { inWorksheet, manualPending, ...(route ? { route } : {}), ...(worksheetProducts?.length ? {
    worksheetProducts: [...new Map<string, { sku: string; variation?: string }>(worksheetProducts.map((item: { sku: string; variation?: string }) => [JSON.stringify(item), item])).values()],
  } : {}),
    ...(isStaffPdfMarketplace(marketplace) ? { marketplace } : {}),
    done, ...(knownOrder && !knownOrder.cancelled && fulfillmentDay(knownOrder) ? { packedDay: fulfillmentDay(knownOrder) } : {}),
    ...(inBatch ? { inBatch: true } : {}),
    review: Boolean(inWorksheet || inBatch || Object.keys(knownOrder?.completed ?? {}).length),
    dueDay: validDay(verified?.dueDay) ? verified!.dueDay : !verified?.worksheet && validDay(knownOrder?.dueDay) ? knownOrder!.dueDay : null,
    ...(Number.isFinite(completedAt) ? { completedAt, ...(verified?.batchId ? { batchId: verified.batchId } : {}), ...(verified?.documentId ? { documentId: verified.documentId } : {}) } : {}) };
}
export async function checkManualOrder(db: Firestore, barcode: string, tx?: Transaction) {
  const status = await manualOrderStatus(db, barcode, tx);
  if (status.done) throw new OperationsError('Este pedido já foi feito. Atualize os pedidos manuais.', 409);
  if (status.inBatch && !status.done) throw new OperationsError('Este pedido já está vinculado a um lote. Conclua ou recupere o lote existente.', 409);
  if (status.route && (status.done || status.route !== 'manual')) throw new OperationsError('Este pedido já foi feito, está na planilha ou precisa de revisão. Atualize os pedidos manuais.', 409);
  if (!status.route && !status.done && !status.manualPending) throw new OperationsError('Esta etiqueta já corresponde a um pedido da planilha ou não está disponível para produção manual. Atualize os pedidos manuais para evitar duplicação.', 409);
}
export async function recordManualWorksheet(db: Firestore, sourceId: unknown, input: unknown, actor: WorkActor, now: number) {
  if (typeof sourceId !== 'string' || !/^[a-f0-9-]{36}$/.test(sourceId) || !Array.isArray(input) || input.length < 1 || input.length > 25)
    throw new OperationsError('Dados da planilha inválidos.');
  const orders = input as ManualWorksheetOrder[];
  if (orders.some(order => !order || typeof order.barcode !== 'string' || !order.barcode || labelBarcode(order.barcode) !== order.barcode || typeof order.matched !== 'boolean' || !(order.dueDay === null || validDay(order.dueDay)) || (order.marketplace !== undefined && !isStaffPdfMarketplace(order.marketplace))) || new Set(orders.map(order => order.barcode)).size !== orders.length)
    throw new OperationsError('Correspondência da planilha inválida.');
  await db.runTransaction(async tx => {
    await assertImportDraftActive(db, tx, sourceId);
    const refs = orders.map(order => manualOrderRef(db, order.barcode)), saved = await Promise.all(refs.map(ref => tx.get(ref)));
    let changed = false;
    orders.forEach((order, index) => {
      const old = saved[index].data();
      if (old?.worksheet) return;
      if (old?.barcode === order.barcode && old.worksheetSource === sourceId && old.worksheetMatch === true && old.dueDay === order.dueDay && (old.marketplace ?? undefined) === order.marketplace) return;
      changed = true;
      // Older tabs may send matched:false based on the base; membership is independent of that flag.
      tx.set(refs[index], { barcode: order.barcode, worksheetSource: sourceId,
        ...(old?.worksheetSource && old.worksheetSource !== sourceId ? { worksheetSourceConflict: true } : {}), worksheetMatch: true, dueDay: order.dueDay, marketplace: order.marketplace ?? null, worksheetUpdatedAt: now, worksheetUpdatedBy: actor.uid }, { merge: true });
    });
    if (changed) touchManualDesigns(db, tx);
  });
}
const canPack = (actor: WorkActor) => Boolean(actor.admin || actor.permissions?.includes('production.manage') || actor.permissions?.includes('checkout.operate'));
export async function markManualOrder(db: Firestore, input: any, actor: WorkActor, now: number) {
  if (!actor.admin && !actor.permissions?.includes('documents.generate')) throw new OperationsError('Sua função não permite concluir pedidos manuais.', 403);
  if (!['done', 'packed'].includes(input?.stage)) throw new OperationsError('Situação do pedido inválida.');
  if (input.stage === 'packed' && !canPack(actor)) throw new OperationsError('Sua função não permite registrar embalagem e envio.', 403);
  let link;
  try { link = manualLabelLink(input.label); } catch (error) { throw new OperationsError((error as Error).message); }
  const parentRef = db.collection('_staffLabelImports').doc(link.importId), ref = db.collection(PRODUCTION_ORDERS).doc(productionOrderId(link.barcode));
  await db.runTransaction(async tx => {
    const [header, page, saved, locked] = await Promise.all([tx.get(parentRef), tx.get(parentRef.collection('versions').doc(link.revision).collection('pages').doc(String(link.number))), tx.get(ref), tx.get(db.collection('_workshopCheckoutLocks').doc(ref.id))]);
    const h = header.data(), p = page.data(), old = saved.data() as ProductionOrder | undefined;
    if (h?.state !== 'ready' || h.closedAt || h.revision !== link.revision || p?.state !== 'ready' || p.excluded || p.label?.tracking?.barcode !== link.barcode)
      throw new OperationsError('A etiqueta não está mais ativa. Atualize os pedidos.', 409);
    if (old?.cancelled) throw new OperationsError('Pedido cancelado.', 409);
    if (input.stage === 'packed' && (locked.data()?.jobId || (locked.data()?.expiresAt ?? 0) > now))
      throw new OperationsError('Este pedido está em conferência ou impressão. Finalize a tentativa no checkout.', 409);
    const products = (p.label.products ?? []).filter((product: any) => typeof product?.sku === 'string' && typeof product?.description === 'string' && typeof product?.variation === 'string');
    const status = await manualOrderStatus(db, link.barcode, tx, () => batchLibrary(db, tx), async () => new Map([[link.barcode, products]]));
    if (input.stage === 'done' && status.done || input.stage === 'packed' && status.done && status.packedDay) return;
    // A pending automatic order must be produced in its own workflow. Finished
    // orders of all origins can be marked packed from the history.
    if (!status.done && !status.manualPending) throw new OperationsError('Este pedido não está pendente na produção manual. Atualize a lista.', 409);
    const order = { ...(old ?? initialOrder(link.barcode, now)), id: ref.id, dueDay: status.dueDay,
      ...(status.marketplace ? { marketplace: status.marketplace } : {}),
      labels: [{ importId: link.importId, revision: link.revision, number: link.number, name: h.name ?? 'Etiqueta importada' }],
      ...(!old?.imported ? { labelCheckout: labelCheckoutManifest(p.label) } : {}) } as ProductionOrder;
    const complete = await preparePhysicalCompletion(db, tx, order, actor.uid, now, 'manual', products, input.stage === 'packed' ? fulfillmentDay(order) ?? productionDay(now) : null);
    complete();
  });
}
/** Keep each order's authoritative validation and atomic transaction, but
 * reduce browser requests for a whole category. One stale label does not
 * discard successful updates for the other labels. */
export async function markManualOrders(db: Firestore, input: any, actor: WorkActor, now: number) {
  if (!actor.admin && !actor.permissions?.includes('documents.generate')) throw new OperationsError('Sua função não permite concluir pedidos manuais.', 403);
  if (!['done', 'packed'].includes(input?.stage)) throw new OperationsError('Situação do pedido inválida.');
  if (input.stage === 'packed' && !canPack(actor)) throw new OperationsError('Sua função não permite registrar embalagem e envio.', 403);
  if (!Array.isArray(input.labels) || !input.labels.length || input.labels.length > 25) throw new OperationsError('Informe até 25 etiquetas.');
  let labels: ReturnType<typeof manualLabelLink>[];
  try { labels = input.labels.map(manualLabelLink); } catch (error) { throw new OperationsError((error as Error).message); }
  if (new Set(labels.map(label => label.barcode)).size !== labels.length) throw new OperationsError('Selecione uma etiqueta por rastreio.');
  const results: { barcode: string; error?: string }[] = [];
  for (let start = 0; start < labels.length; start += 4) {
    results.push(...await Promise.all(labels.slice(start, start + 4).map(async label => {
      try { await markManualOrder(db, { label, stage: input.stage }, actor, now); return { barcode: label.barcode }; }
      catch (failure) { return { barcode: label.barcode, error: failure instanceof OperationsError ? failure.message : 'Não foi possível atualizar este pedido. Tente novamente.' }; }
    })));
  }
  return results;
}
export function workshopManualOrdersRouter(database: () => Firestore, now = () => Date.now()) {
  const router = express.Router();
  router.use((_req, res, next) => {
    const actor = res.locals.user as WorkActor;
    if (!actor?.admin && !actor?.permissions?.includes('documents.generate')) return next(new OperationsError('Sua função não permite acessar pedidos manuais.', 403));
    next();
  });
  router.post('/lookup', (req, res, next) => {
    void (async () => {
      const codes = req.body?.barcodes;
      if (!Array.isArray(codes) || !codes.length || codes.length > 100 || codes.some(code => typeof code !== 'string' || !code || labelBarcode(code) !== code)) throw new OperationsError('Informe até 100 rastreios completos.');
      const db = database();
      await reconcileProduction(db, now()).catch(() => console.warn('[produção] Há recibos pendentes de recuperação.'));
      let library: Promise<WorksheetLibrary> | undefined;
      const unique = [...new Set<string>(codes)];
      let products: Promise<Map<string, LabelProduct[]>> | undefined;
      const readProducts = async () => (await readActiveLabelIndex(db)).products;
      const statuses = await Promise.all(unique.map(async code => [code, await manualOrderStatus(db, code, undefined, () => library ??= batchLibrary(db), () => products ??= readProducts())] as const));
      res.json({ orders: Object.fromEntries(statuses.map(([code, status]) => [code, { ...status, canMarkPacked: canPack(res.locals.user) }])) });
    })().catch(next);
  });
  router.post('/mark', (req, res, next) => {
    void markManualOrder(database(), req.body, res.locals.user, now()).then(() => res.json({ ok: true })).catch(next);
  });
  router.post('/mark-many', (req, res, next) => {
    void markManualOrders(database(), req.body, res.locals.user, now()).then(results => res.json({ results })).catch(next);
  });
  router.post('/shared-worksheet', (req, res, next) => {
    void recordSharedWorksheet(database(), req.body?.sourceId, req.body?.orders, res.locals.user, now()).then(() => res.json({ ok: true })).catch(next);
  });
  router.post('/worksheet-list', (req, res, next) => {
    void listSharedWorksheet(database(), req.body?.cursor).then(value => res.json(value)).catch(next);
  });
  router.post('/import-draft-clear', (req, res, next) => {
    void clearImportDraft(database(), req.body, res.locals.user, now()).then(value => res.json(value)).catch(next);
  });
  router.post('/observation-manual', (req, res, next) => {
    void moveObservationToManual(database(), req.body?.label, res.locals.user, now()).then(value => res.json(value)).catch(next);
  });
  router.post('/worksheet-clear', (req, res, next) => {
    void clearSharedWorksheet(database(), req.body?.orders, res.locals.user, now()).then(value => res.json(value)).catch(next);
  });
  router.post('/worksheet', (req, res, next) => {
    void recordManualWorksheet(database(), req.body?.sourceId, req.body?.orders, res.locals.user, now()).then(() => res.json({ ok: true })).catch(next);
  });
  return router;
}

/** Route an entire physical order to free editing; never override another
 * batch, a checked-out order, or an ambiguous label quantity. */
export async function moveObservationToManual(db: Firestore, input: unknown, actor: WorkActor, now: number): Promise<ObservationManualWork> {
  if (!actor.admin && !actor.permissions?.includes('documents.generate')) throw new OperationsError('Sem permissão para editar pedidos.', 403);
  let link;
  try { link = manualLabelLink(input); } catch (error) { throw new OperationsError((error as Error).message); }
  const ref = manualOrderRef(db, link.barcode), prod = db.collection(PRODUCTION_ORDERS).doc(ref.id);
  const lock = db.collection('_workshopCheckoutLocks').doc(ref.id);
  const page = db.collection('_staffLabelImports').doc(link.importId).collection('versions').doc(link.revision).collection('pages').doc(String(link.number));
  return db.runTransaction(async tx => {
    const count = await checkManualLabel(db, link, tx);
    try { manualMinimumPages(count); } catch (error) { throw new OperationsError((error as Error).message, 409); }
    const [manual, production, locked, labelPage] = await Promise.all([tx.get(ref), tx.get(prod), tx.get(lock), tx.get(page)]);
    const record = manual.data(), order = production.data(), checkout = locked.data();
    if (order?.cancelled || order?.productionComplete || order?.packedDay || order?.shippedDay || order?.labelCheckout ||
        Number.isFinite(order?.producedAt) || Object.keys(order?.completed ?? {}).length || Number.isFinite(record?.completedAt) ||
        Number.isFinite(record?.lotCompletedAt) || Number.isFinite(record?.lotUnboundAt) || Object.keys(record?.worksheetReady ?? {}).length ||
        record?.pendingManualBatchId || (record?.reviewBatchId && (!Number.isFinite(record.reviewBatchExpiresAt) || record.reviewBatchExpiresAt > now)) ||
        checkout?.jobId || (checkout?.expiresAt ?? 0) > now)
      throw new OperationsError('Este pedido já foi iniciado, conferido ou embalado. Continue pelo fluxo existente.', 409);
    if (order?.required?.length && order.required.length !== count)
      throw new OperationsError('A quantidade da planilha diverge da etiqueta. Revise o pedido completo antes de enviar à edição livre.', 409);
    const products = labelPage.data()!.label.products as { quantity: number; description?: string; sku?: string; variation?: string }[];
    const unitTitles = products.flatMap(item => Array.from({ length: item.quantity }, () => [item.description || item.sku, item.variation].filter(Boolean).join(' · ')));
    if (!record?.observationManual) {
      tx.set(ref, { barcode: link.barcode, observationManual: true, observationManualAt: now, observationManualBy: actor.uid,
        ...(record?.worksheet ? { worksheetVersion: (record.worksheetVersion ?? 1) + 1 } : {}) }, { merge: true });
      touchManualDesigns(db, tx);
    }
    const marketplace = record?.marketplace ?? order?.marketplace;
    return { link: { ...link, unitCount: count }, unitTitles, ...(isStaffPdfMarketplace(marketplace) ? { marketplace } : {}) };
  });
}
