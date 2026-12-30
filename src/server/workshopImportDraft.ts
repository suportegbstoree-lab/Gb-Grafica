import { FieldValue, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { OperationsError } from '../lib/operations.js';
import { labelBarcode } from '../lib/staffLabelTracking.js';
import { MANUAL_ORDERS, type ImportDraftClearResult } from '../lib/workshopManualOrders.js';
import { PRODUCTION_ORDERS, validProductionUnit, type ProductionOrder } from '../lib/workshopProduction.js';
import { initialOrder, finishOrder, productionBinding, productionOrderId } from './workshopProduction.js';
import { touchManualDesigns } from './workshopManualSignals.js';
import type { WorkActor } from './workRouter.js';

const sourceValid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
const draftRef = (db: Firestore, sourceId: string) => db.collection('_workshopImportDrafts').doc(sourceId);
export async function assertImportDraftActive(db: Firestore, tx: Transaction, sourceId: unknown) {
  if (!sourceValid(sourceId)) throw new OperationsError('Origem da importação inválida.');
  if ((await tx.get(draftRef(db, sourceId))).data()?.discardedAt !== undefined)
    throw new OperationsError('Esta importação foi limpa. Selecione novamente o arquivo para iniciar outra.', 409);
}
const codeValid = (code: unknown): code is string => typeof code === 'string' && Boolean(code) && labelBarcode(code) === code;
const unitId = (barcode: string, unitKey: string) => productionBinding({ barcode, unitKey }, barcode)!.unitId;

/** Only discard data owned by this import; shipping labels and physical/batch
 * receipts are independent assets. A source tombstone stops late autosaves. */
export async function clearImportDraft(db: Firestore, input: any, actor: WorkActor, now: number): Promise<ImportDraftClearResult> {
  if (!actor.admin && !actor.permissions?.includes('documents.generate')) throw new OperationsError('Sem permissão para limpar importações.', 403);
  const { sourceId, preserve = [], legacyOrders = [] } = input ?? {};
  if (!sourceValid(sourceId) || !Array.isArray(preserve) || preserve.length > 10000 || !preserve.every(codeValid) ||
      !Array.isArray(legacyOrders) || legacyOrders.length > 10000 || legacyOrders.some(row => !row || !codeValid(row.barcode) ||
        !Array.isArray(row.units) || row.units.length > 1000 || row.units.some((unitKey: unknown) => !validProductionUnit({ barcode: row.barcode, unitKey }))))
    throw new OperationsError('Origem ou pedidos da importação inválidos.');
  const protectedCodes = new Set<string>(preserve);
  const legacy = new Map<string, Set<string>>(legacyOrders.map(row => [row.barcode, new Set<string>(row.units.map((key: string) => unitId(row.barcode, key)))]));
  await db.runTransaction(async tx => {
    const ref = draftRef(db, sourceId);
    if (!(await tx.get(ref)).exists) tx.set(ref, { discardedAt: now, discardedBy: actor.uid });
  });
  const [manual, production] = await Promise.all([
    db.collection(MANUAL_ORDERS).where('worksheetSource', '==', sourceId).get(),
    db.collection(PRODUCTION_ORDERS).where('importSource', '==', sourceId).get(),
  ]);
  const codes = [...new Set([...legacy.keys(), ...manual.docs.map(row => row.data().barcode), ...production.docs.map(row => row.data().barcode)].filter(codeValid))];
  const result: ImportDraftClearResult = { removed: [], skipped: [] };
  for (let start = 0; start < codes.length; start += 25) {
    const group = codes.slice(start, start + 25);
    const part = await db.runTransaction(async tx => {
      const refs = group.map(code => db.collection(MANUAL_ORDERS).doc(productionOrderId(code)));
      const prods = group.map(code => db.collection(PRODUCTION_ORDERS).doc(productionOrderId(code)));
      const locks = group.map(code => db.collection('_workshopCheckoutLocks').doc(productionOrderId(code)));
      const [records, orders, checkout] = await Promise.all([Promise.all(refs.map(ref => tx.get(ref))), Promise.all(prods.map(ref => tx.get(ref))), Promise.all(locks.map(ref => tx.get(ref)))]);
      const part: ImportDraftClearResult = { removed: [], skipped: [] };
      group.forEach((code, index) => {
        const record = records[index].data(), order = orders[index].data() as Omit<ProductionOrder, 'id'> | undefined, lock = checkout[index].data();
        const manualOwned = record?.barcode === code && record.worksheetSource === sourceId;
        const prodOwned = order?.barcode === code && order.importSource === sourceId;
        const skip = (reason: string) => part.skipped.push({ barcode: code, reason });
        if (!manualOwned && !prodOwned) {
          if (order?.imported) skip('Não foi possível confirmar a origem desta importação.');
          return;
        }
        if (protectedCodes.has(code) || record?.observationManual || record?.pendingManualBatchId || record?.reviewBatchId ||
            Number.isFinite(record?.completedAt) || Number.isFinite(record?.lotCompletedAt) || Number.isFinite(record?.lotUnboundAt) ||
            Object.keys(record?.worksheetReady ?? {}).length || Object.keys(order?.completed ?? {}).length || order?.productionComplete ||
            Number.isFinite(order?.producedAt) || order?.productionConfirmation || order?.packedDay || order?.shippedDay || order?.labelCheckout ||
            lock?.jobId || (lock?.expiresAt ?? 0) > now) { skip('O pedido já foi encaminhado, iniciado ou concluído.'); return; }
        if (record?.worksheetSourceConflict || order?.importSourceConflict || (record?.worksheetSource && !manualOwned) ||
            (order?.importSource && !prodOwned) || (record?.worksheet && record.worksheet.sourceId !== sourceId)) {
          skip('O pedido possui outra origem de importação.'); return;
        }
        // Old CSV imports have no production source. Require both the matching
        // routing source and the exact known unit set, never guess by tracking alone.
        if (order?.imported && !prodOwned) {
          const known = record?.worksheet ? new Set<string>(record.worksheet.items.map((item: { unitKey: string }) => unitId(code, item.unitKey))) : legacy.get(code);
          if (!manualOwned || !known || known.size !== order.required.length || order.required.some(id => !known.has(id))) {
            skip('Unidades de origem não confirmada; dados preservados.'); return;
          }
        }
        const remove = FieldValue.delete();
        if (manualOwned) tx.update(refs[index], { worksheet: remove, worksheetMatch: remove, worksheetSource: remove,
          worksheetSourceConflict: remove, worksheetReady: remove, dueDay: remove, marketplace: remove,
          worksheetPending: false, worksheetVersion: (record?.worksheetVersion ?? 0) + 1, worksheetDiscardedAt: now, worksheetDiscardedBy: actor.uid });
        if (order?.imported || prodOwned) {
          const clean = initialOrder(code, now);
          tx.set(prods[index], finishOrder({ ...clean, labels: order?.labels ?? [], excludedLabels: order?.excludedLabels ?? [],
            cancelled: order?.cancelled ?? false, version: order?.version ?? 0 }, now));
        }
        part.removed.push(code);
      });
      if (part.removed.length) touchManualDesigns(db, tx);
      return part;
    });
    result.removed.push(...part.removed); result.skipped.push(...part.skipped);
  }
  return result;
}
