import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { fulfillmentDay, PRODUCTION_ORDERS, type ProductionOrder } from '../lib/workshopProduction.js';
import type { LabelProduct } from '../lib/staffLabelImport.js';
import { manualOrderRef, manualOrderStatus } from './workshopManualOrders.js';
import { finishOrder, productionOrderId } from './workshopProduction.js';
import { touchManualDesigns } from './workshopManualSignals.js';
import { batchLibrary } from './workshopWorksheet.js';

/** A successful print/physical confirmation is the company's terminal
 * production milestone. Prepare all reads before the calling transaction writes.
 * This records actual operational confirmation, never an invented PDF archive. */
export async function preparePhysicalCompletion(db: Firestore, tx: Transaction, order: ProductionOrder, uid: string, at: number,
  source: 'checkout' | 'manual', products: readonly LabelProduct[], day: string | null, jobId?: string) {
  const manual = manualOrderRef(db, order.barcode);
  const old = (await tx.get(manual)).data();
  const orderRef = db.collection(PRODUCTION_ORDERS).doc(productionOrderId(order.barcode));
  const items = products.filter(product => typeof product?.sku === 'string' && typeof product?.description === 'string' && typeof product?.variation === 'string');
  const status = order.productionComplete && Number.isFinite(order.producedAt) ? undefined :
    await manualOrderStatus(db, order.barcode, tx, () => batchLibrary(db, tx), async () => new Map([[order.barcode, items]]), { manual: old, production: order });
  const priorDone = status?.completedAt ?? (order.productionComplete && Number.isFinite(order.producedAt) ? order.producedAt : null);
  const completedAt = priorDone ?? at;
  const completed = { ...order.completed };
  for (const unit of order.required) if (!Number.isFinite(completed[unit])) completed[unit] = completedAt;
  // Reprints and later packing preserve the first physical/production date.
  const confirmation = order.productionConfirmation ?? (!order.productionComplete || !order.required.length ? { at: completedAt, by: uid, source } : undefined);
  const fulfillment = day === null ? fulfillmentDay(order) : source === 'checkout' ? fulfillmentDay(order) ?? day : day;
  const next = finishOrder({ ...order, completed, producedAt: order.producedAt ?? completedAt,
    ...(confirmation ? { productionConfirmation: confirmation } : {}),
    packedDay: fulfillment, shippedDay: fulfillment }, at);
  const { id: _id, ...persisted } = next as ProductionOrder;
  const manualDone = status?.manualPending || Boolean(old?.pendingManualBatchId);
  return () => {
    tx.set(orderRef, { ...persisted, ...(jobId ? { packedPrintJobId: jobId } : {}), updatedBy: uid, updatedAt: at });
    if (old?.worksheet || manualDone) {
      tx.set(manual, { barcode: order.barcode, ...(old?.worksheet ? { worksheetPending: false } : {}),
        ...(manualDone && !Number.isFinite(old?.completedAt) ? { completedAt, completedBy: uid, completionSource: source, pendingManualBatchId: null } : {}) }, { merge: true });
    }
    touchManualDesigns(db, tx);
  };
}
