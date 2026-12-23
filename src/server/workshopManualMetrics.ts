import type { Firestore } from 'firebase-admin/firestore';
import { OperationsError, validDay } from '../lib/operations.js';
import { labelBarcode } from '../lib/staffLabelTracking.js';
import { productionDay, PRODUCTION_EVENTS, PRODUCTION_ORDERS } from '../lib/workshopProduction.js';
import { MANUAL_DESIGN_SIGNAL, type ManualDesignMetrics } from '../lib/workshopManualMetrics.js';
import { readWorksheetLibrary } from './workshopWorksheetLibrary.js';
import { worksheetResolver } from '../lib/workshopWorksheet.js';
import { worksheetRouting, pendingManualBatch, type StoredWorksheet } from './workshopWorksheet.js';
import { MANUAL_ORDERS } from '../lib/workshopManualOrders.js';

const activeCache = new WeakMap<Firestore, { revision: unknown; at: number; codes: string[]; withoutTracking: number }>();
async function activeLabels(db: Firestore) {
  const signal = (await db.collection(PRODUCTION_EVENTS).doc(MANUAL_DESIGN_SIGNAL).get()).data();
  const cached = activeCache.get(db);
  if (cached && cached.revision === signal?.labelsRevision && Date.now() - cached.at < 60000) return cached;
  const headers = await db.collection('_staffLabelImports').where('state', '==', 'ready').select('revision', 'closedAt').get();
  const codes = new Set<string>(); let withoutTracking = 0, total = 0;
  const open = headers.docs.filter(doc => !doc.data().closedAt);
  if (open.length > 500) throw new OperationsError('Há mais de 500 arquivos de etiquetas ativos. Encerre as semanas anteriores para atualizar os indicadores manuais.', 409);
  for (let start = 0; start < open.length; start += 4) {
    const results = await Promise.all(open.slice(start, start + 4).map(doc => doc.ref.collection('versions').doc(doc.data().revision).collection('pages').where('state', '==', 'ready').get()));
    for (const pages of results) for (const page of pages.docs) {
      if (page.data().excluded) continue;
      if (++total > 50000) throw new OperationsError('Encerre os arquivos antigos de etiquetas para atualizar os indicadores manuais.', 409);
      const code = labelBarcode(page.data().label?.tracking?.barcode ?? '');
      if (code) codes.add(code); else withoutTracking++;
    }
  }
  const result = { revision: signal?.labelsRevision, at: Date.now(), codes: [...codes], withoutTracking };
  activeCache.set(db, result); return result;
}
/** One order per complete tracking code. Completion history survives label retention. */
export async function readManualDesignMetrics(db: Firestore, input: unknown): Promise<ManualDesignMetrics> {
  if (!validDay(input)) throw new OperationsError('Data dos indicadores manuais inválida.');
  const day = input as string, active = await activeLabels(db);
  const startDay = Date.parse(day + 'T12:00:00Z');
  // São Paulo calendar boundaries, derived without assuming the host timezone.
  let lower = startDay - 12 * 3600000; while (productionDay(lower) < day) lower += 3600000;
  let upper = lower + 86400000; while (productionDay(upper) === day) upper += 3600000;
  const completed = await db.collection(MANUAL_ORDERS).where('completedAt', '>=', lower).where('completedAt', '<', upper).select('barcode', 'completedAt').get();
  const doneCodes = new Set(completed.docs.flatMap(doc => {
    const { barcode, completedAt } = doc.data();
    return typeof barcode === 'string' && barcode && labelBarcode(barcode) === barcode && productionDay(completedAt as number) === day ? [barcode] : [];
  }));
  const result = { pending: 0, doneToday: doneCodes.size, overdue: 0, withoutTracking: active.withoutTracking };
  let library: Awaited<ReturnType<typeof readWorksheetLibrary>> | undefined;
  let resolve: ReturnType<typeof worksheetResolver> | undefined;
  for (let start = 0; start < active.codes.length; start += 30) {
    const codes = active.codes.slice(start, start + 30);
    const [manuals, orders] = await Promise.all([
      db.collection(MANUAL_ORDERS).where('barcode', 'in', codes).select('barcode', 'worksheetMatch', 'completedAt', 'lotCompletedAt', 'pendingManualBatchId', 'pendingManualExpiresAt', 'dueDay', 'worksheet', 'worksheetReady').get(),
      db.collection(PRODUCTION_ORDERS).where('barcode', 'in', codes).select('barcode', 'imported', 'dueDay', 'cancelled', 'shippedDay', 'required', 'completed', 'productionComplete').get(),
    ]);
    const manualByCode = new Map(manuals.docs.map(doc => [doc.data().barcode, doc.data()])), orderByCode = new Map(orders.docs.map(doc => [doc.data().barcode, doc.data()]));
    for (const code of codes) {
      const manual = manualByCode.get(code), order = orderByCode.get(code);
      if (manual?.worksheet && !library) { library = await readWorksheetLibrary(db); resolve = worksheetResolver(library); }
      const automatic = manual?.worksheet && resolve ? worksheetRouting(manual as StoredWorksheet, order, resolve, library!.truncated).route !== 'manual' : typeof manual?.worksheetMatch === 'boolean' || order?.imported === true;
      if ((automatic && !pendingManualBatch(manual as StoredWorksheet | undefined)) || Number.isFinite(manual?.completedAt) || order?.productionComplete || (Number.isFinite(manual?.lotCompletedAt) && !(order?.required?.length)) || order?.cancelled || order?.shippedDay) continue;
      result.pending++;
      const due = manual && 'dueDay' in manual ? manual.dueDay : order?.dueDay;
      if (validDay(due) && String(due) < day) result.overdue++;
    }
  }
  return result;
}
