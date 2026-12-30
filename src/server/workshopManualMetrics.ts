import type { Firestore } from 'firebase-admin/firestore';
import { OperationsError, validDay } from '../lib/operations.js';
import { labelBarcode } from '../lib/staffLabelTracking.js';
import { productionDay, fulfillmentDay, PRODUCTION_EVENTS, PRODUCTION_ORDERS } from '../lib/workshopProduction.js';
import { MANUAL_DESIGN_SIGNAL, manualDesignMetricKeys, MANUAL_DETAIL_PAGE_SIZE, type ManualDesignMetric, type ManualDesignDetailPage, type ManualDesignMetrics } from '../lib/workshopManualMetrics.js';
import { readActiveLabelIndex } from './workshopActiveLabels.js';
import { readWorksheetLibrary } from './workshopWorksheetLibrary.js';
import { worksheetResolver } from '../lib/workshopWorksheet.js';
import { worksheetRouting, batchLibrary, pendingManualBatch, type StoredWorksheet } from './workshopWorksheet.js';
import { MANUAL_ORDERS } from '../lib/workshopManualOrders.js';

/** One order per complete tracking code. Completion history survives label retention. */
async function collectManualDesignMetrics(db: Firestore, input: unknown) {
  if (!validDay(input)) throw new OperationsError('Data dos indicadores manuais inválida.');
  const day = input as string, activeRequest = readActiveLabelIndex(db);
  const startDay = Date.parse(day + 'T12:00:00Z');
  // São Paulo calendar boundaries, derived without assuming the host timezone.
  let lower = startDay - 12 * 3600000; while (productionDay(lower) < day) lower += 3600000;
  let upper = lower + 86400000; while (productionDay(upper) === day) upper += 3600000;
  const [active, completed] = await Promise.all([activeRequest, db.collection(MANUAL_ORDERS).where('completedAt', '>=', lower).where('completedAt', '<', upper).select('barcode', 'completedAt').get()]);
  const doneCodes = new Set(completed.docs.flatMap(doc => {
    const { barcode, completedAt } = doc.data();
    return typeof barcode === 'string' && barcode && labelBarcode(barcode) === barcode && productionDay(completedAt as number) === day ? [barcode] : [];
  }));
  const codesByMetric: Record<ManualDesignMetric, string[]> = { pending: [], doneToday: [...doneCodes], overdue: [] };
  let library: Awaited<ReturnType<typeof readWorksheetLibrary>> | undefined;
  let resolve: ReturnType<typeof worksheetResolver> | undefined;
  const fetchGroup = async (codes: string[]) => {
    const [manuals, orders] = await Promise.all([
      db.collection(MANUAL_ORDERS).where('barcode', 'in', codes).select('barcode', 'worksheetMatch', 'observationManual', 'completedAt', 'lotCompletedAt', 'pendingManualBatchId', 'pendingManualExpiresAt', 'dueDay', 'worksheet', 'worksheetReady', 'reviewBatchId', 'reviewBatchExpiresAt').get(),
      db.collection(PRODUCTION_ORDERS).where('barcode', 'in', codes).select('barcode', 'imported', 'dueDay', 'cancelled', 'packedDay', 'shippedDay', 'required', 'completed', 'productionComplete').get(),
    ]);
    return { codes, manualByCode: new Map(manuals.docs.map(doc => [doc.data().barcode, doc.data()])), orderByCode: new Map(orders.docs.map(doc => [doc.data().barcode, doc.data()])) };
  };
  // Four groups at once (at most eight database queries); the old loop awaited
  // every group in sequence even when their documents were independent.
  for (let start = 0; start < active.codes.length; start += 120) {
    const groups = await Promise.all(Array.from({ length: Math.min(4, Math.ceil((active.codes.length - start) / 30)) }, (_, i) => fetchGroup(active.codes.slice(start + i * 30, start + (i + 1) * 30))));
    for (const { codes, manualByCode, orderByCode } of groups) for (const code of codes) {
      const manual = manualByCode.get(code), order = orderByCode.get(code), products = active.products.get(code) ?? [];
      if ((manual?.worksheet || manual?.observationManual || products.length) && !library) { library = await batchLibrary(db); resolve = worksheetResolver(library); }
      const route = (manual?.worksheet || manual?.observationManual) && resolve ? worksheetRouting(manual as StoredWorksheet, order, resolve, library!.truncated, products).route : undefined;
      const labelManual = products.length && resolve && !library!.truncated ? products.some(product => !resolve!(product.sku, product.variation, product.description)) : undefined;
      const explicitManual = route ? route === 'manual' : (labelManual ?? !(typeof manual?.worksheetMatch === 'boolean' || order?.imported === true)) && !Object.keys(order?.completed ?? {}).length;
      const genericBatch = manual?.reviewBatchId && (!Number.isFinite(manual.reviewBatchExpiresAt) || manual.reviewBatchExpiresAt > Date.now());
      if ((!pendingManualBatch(manual as StoredWorksheet | undefined) && (!explicitManual || genericBatch)) ||
        Number.isFinite(manual?.completedAt) || order?.productionComplete || (Number.isFinite(manual?.lotCompletedAt) && !(order?.required?.length)) || order?.cancelled || (order && fulfillmentDay(order))) continue;
      codesByMetric.pending.push(code);
      const due = validDay(manual?.dueDay) ? manual!.dueDay : manual?.worksheet ? null : order?.dueDay;
      if (validDay(due) && String(due) < day) codesByMetric.overdue.push(code);
    }
  }
  return { codesByMetric, withoutTracking: active.withoutTracking };
}

export async function readManualDesignMetrics(db: Firestore, day: unknown): Promise<ManualDesignMetrics> {
  const { codesByMetric, withoutTracking } = await collectManualDesignMetrics(db, day);
  return { pending: codesByMetric.pending.length, doneToday: codesByMetric.doneToday.length, overdue: codesByMetric.overdue.length, withoutTracking };
}

/** Keep the regular live response small. Read only a page of exact tracking IDs on demand. */
export async function readManualDesignDetails(db: Firestore, input: any): Promise<ManualDesignDetailPage> {
  if (!manualDesignMetricKeys.includes(input?.metric) || !Number.isSafeInteger(input?.page) || input.page < 0 ||
      input.page > 100000 || typeof input.search !== 'string' || input.search.length > 120)
    throw new OperationsError('Filtro dos indicadores manuais inválido.');
  const { codesByMetric } = await collectManualDesignMetrics(db, input.day);
  const all = codesByMetric[input.metric as ManualDesignMetric];
  const term = input.search.trim().toUpperCase();
  const matches = all.filter(code => code.includes(term)).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
  const offset = input.page * MANUAL_DETAIL_PAGE_SIZE;
  return { codes: matches.slice(offset, offset + MANUAL_DETAIL_PAGE_SIZE), total: all.length, filtered: matches.length };
}
