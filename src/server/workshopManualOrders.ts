import { touchManualDesigns } from './workshopManualSignals.js';
import express from 'express';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { OperationsError, validDay } from '../lib/operations.js';
import { labelBarcode } from '../lib/staffLabelTracking.js';
import { PRODUCTION_ORDERS } from '../lib/workshopProduction.js';
import { MANUAL_ORDERS, type ManualOrderStatus, type ManualWorksheetOrder } from '../lib/workshopManualOrders.js';
import { readWorksheetLibrary } from './workshopWorksheetLibrary.js';
import { worksheetResolver, type WorksheetLibrary } from '../lib/workshopWorksheet.js';
import { worksheetRouting, recordSharedWorksheet, listSharedWorksheet, type StoredWorksheet } from './workshopWorksheet.js';
import { productionOrderId } from './workshopProduction.js';
import type { WorkActor } from './workRouter.js';
import { isStaffPdfMarketplace } from '../lib/staffPdfMarketplace.js';

export { MANUAL_ORDERS } from '../lib/workshopManualOrders.js';
export const manualOrderRef = (db: Firestore, code: string) => db.collection(MANUAL_ORDERS).doc(productionOrderId(code));
export async function prepareManualCompletion(db: Firestore, tx: Transaction, barcode: string, item: { batchId: string; documentId: string; completedAt: string }, actor: WorkActor) {
  const ref = manualOrderRef(db, barcode), old = (await tx.get(ref)).data();
  return () => {
    if (old?.barcode === barcode && Number.isFinite(old.completedAt)) return;
    touchManualDesigns(db, tx);
    tx.set(ref, { barcode, ...(old?.worksheet ? { worksheetPending: false } : {}), completedAt: Date.parse(item.completedAt), completedBy: actor.uid, batchId: item.batchId, documentId: item.documentId }, { merge: true });
  };
}
export async function manualOrderStatus(db: Firestore, barcode: string, tx?: Transaction, library?: () => Promise<WorksheetLibrary>): Promise<ManualOrderStatus> {
  const refs = [manualOrderRef(db, barcode), db.collection(PRODUCTION_ORDERS).doc(productionOrderId(barcode))];
  const [manual, production] = await Promise.all(refs.map(ref => tx ? tx.get(ref) : ref.get()));
  const record = manual.data(), order = production.data();
  const verified = record?.barcode === barcode ? record : undefined;
  const marketplace = verified && 'marketplace' in verified ? verified.marketplace : order?.barcode === barcode ? order.marketplace : undefined;
  const models = verified?.worksheet ? await (library ? library() : readWorksheetLibrary(db, tx)) : undefined;
  const route = models ? worksheetRouting(verified as StoredWorksheet, order, worksheetResolver(models), models.truncated).route : undefined;
  // Legacy false meant "base missing", but still proves the tracking code was in a worksheet.
  return { inWorksheet: typeof verified?.worksheetMatch === 'boolean' || order?.barcode === barcode && order.imported === true,
    ...(route ? { route } : {}),
    ...(isStaffPdfMarketplace(marketplace) ? { marketplace } : {}),
    done: Number.isFinite(verified?.completedAt), dueDay: verified && 'dueDay' in verified ? validDay(verified.dueDay) ? verified.dueDay : null : validDay(order?.dueDay) ? order.dueDay : null,
    ...(Number.isFinite(verified?.completedAt) ? { completedAt: verified!.completedAt, batchId: verified!.batchId, documentId: verified!.documentId } : {}) };
}
export async function checkManualOrder(db: Firestore, barcode: string, tx?: Transaction) {
  const status = await manualOrderStatus(db, barcode, tx);
  if (status.route && (status.done || status.route !== 'manual')) throw new OperationsError('Este pedido já foi feito, está na planilha ou precisa de revisão. Atualize os pedidos manuais.', 409);
  if (!status.route && status.inWorksheet && !status.done) throw new OperationsError('Esta etiqueta já corresponde a um pedido da planilha. Atualize os pedidos manuais para evitar duplicação.', 409);
}
export async function recordManualWorksheet(db: Firestore, sourceId: unknown, input: unknown, actor: WorkActor, now: number) {
  if (typeof sourceId !== 'string' || !/^[a-f0-9-]{36}$/.test(sourceId) || !Array.isArray(input) || input.length < 1 || input.length > 25)
    throw new OperationsError('Dados da planilha inválidos.');
  const orders = input as ManualWorksheetOrder[];
  if (orders.some(order => !order || typeof order.barcode !== 'string' || !order.barcode || labelBarcode(order.barcode) !== order.barcode || typeof order.matched !== 'boolean' || !(order.dueDay === null || validDay(order.dueDay)) || (order.marketplace !== undefined && !isStaffPdfMarketplace(order.marketplace))) || new Set(orders.map(order => order.barcode)).size !== orders.length)
    throw new OperationsError('Correspondência da planilha inválida.');
  await db.runTransaction(async tx => {
    const refs = orders.map(order => manualOrderRef(db, order.barcode)), saved = await Promise.all(refs.map(ref => tx.get(ref)));
    let changed = false;
    orders.forEach((order, index) => {
      const old = saved[index].data();
      if (old?.worksheet) return;
      if (old?.barcode === order.barcode && old.worksheetSource === sourceId && old.worksheetMatch === true && old.dueDay === order.dueDay && (old.marketplace ?? undefined) === order.marketplace) return;
      changed = true;
      // Older tabs may send matched:false based on the base; membership is independent of that flag.
      tx.set(refs[index], { barcode: order.barcode, worksheetSource: sourceId, worksheetMatch: true, dueDay: order.dueDay, marketplace: order.marketplace ?? null, worksheetUpdatedAt: now, worksheetUpdatedBy: actor.uid }, { merge: true });
    });
    if (changed) touchManualDesigns(db, tx);
  });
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
      let library: Promise<WorksheetLibrary> | undefined;
      const statuses = await Promise.all([...new Set<string>(codes)].map(async code => [code, await manualOrderStatus(db, code, undefined, () => library ??= readWorksheetLibrary(db))] as const));
      res.json({ orders: Object.fromEntries(statuses) });
    })().catch(next);
  });
  router.post('/shared-worksheet', (req, res, next) => {
    void recordSharedWorksheet(database(), req.body?.sourceId, req.body?.orders, res.locals.user, now()).then(() => res.json({ ok: true })).catch(next);
  });
  router.post('/worksheet-list', (req, res, next) => {
    void listSharedWorksheet(database(), req.body?.cursor).then(value => res.json(value)).catch(next);
  });
  router.post('/worksheet', (req, res, next) => {
    void recordManualWorksheet(database(), req.body?.sourceId, req.body?.orders, res.locals.user, now()).then(() => res.json({ ok: true })).catch(next);
  });
  return router;
}
