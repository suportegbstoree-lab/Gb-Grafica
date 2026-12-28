import type { Firestore } from 'firebase-admin/firestore';
import { OperationsError, validDay } from '../lib/operations.js';
import { labelBarcode } from '../lib/staffLabelTracking.js';
import { productionDay, PRODUCTION_EVENTS, PRODUCTION_ORDERS } from '../lib/workshopProduction.js';
import { MANUAL_DESIGN_SIGNAL, manualDesignMetricKeys, MANUAL_DETAIL_PAGE_SIZE, type ManualDesignMetric, type ManualDesignDetailPage, type ManualDesignMetrics } from '../lib/workshopManualMetrics.js';
import { matchLabelBarcodes } from './staffLabelTracking.js';
import type { LabelProduct } from '../lib/staffLabelImport.js';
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
async function collectManualDesignMetrics(db: Firestore, input: unknown) {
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
  const codesByMetric: Record<ManualDesignMetric, string[]> = { pending: [], doneToday: [...doneCodes], overdue: [] };
  let library: Awaited<ReturnType<typeof readWorksheetLibrary>> | undefined;
  let resolve: ReturnType<typeof worksheetResolver> | undefined;
  for (let start = 0; start < active.codes.length; start += 30) {
    const codes = active.codes.slice(start, start + 30);
    const [manuals, orders] = await Promise.all([
      db.collection(MANUAL_ORDERS).where('barcode', 'in', codes).select('barcode', 'worksheetMatch', 'completedAt', 'lotCompletedAt', 'pendingManualBatchId', 'pendingManualExpiresAt', 'dueDay', 'worksheet', 'worksheetReady').get(),
      db.collection(PRODUCTION_ORDERS).where('barcode', 'in', codes).select('barcode', 'imported', 'dueDay', 'cancelled', 'shippedDay', 'required', 'completed', 'productionComplete').get(),
    ]);
    const manualByCode = new Map(manuals.docs.map(doc => [doc.data().barcode, doc.data()])), orderByCode = new Map(orders.docs.map(doc => [doc.data().barcode, doc.data()]));
    const products = new Map<string, LabelProduct[]>();
    const legacy = codes.filter(code => (manualByCode.get(code) as StoredWorksheet | undefined)?.worksheet?.items.some(item => item.variation === undefined));
    if (legacy.length) await matchLabelBarcodes(db, legacy, true, products);
    for (const code of codes) {
      const manual = manualByCode.get(code), order = orderByCode.get(code);
      if (manual?.worksheet && !library) { library = await readWorksheetLibrary(db); resolve = worksheetResolver(library); }
      const automatic = manual?.worksheet && resolve ? worksheetRouting(manual as StoredWorksheet, order, resolve, library!.truncated, products.get(code)).route !== 'manual' : typeof manual?.worksheetMatch === 'boolean' || order?.imported === true;
      if ((automatic && !pendingManualBatch(manual as StoredWorksheet | undefined)) || Number.isFinite(manual?.completedAt) || order?.productionComplete || (Number.isFinite(manual?.lotCompletedAt) && !(order?.required?.length)) || order?.cancelled || order?.shippedDay) continue;
      codesByMetric.pending.push(code);
      const due = manual && 'dueDay' in manual ? manual.dueDay : order?.dueDay;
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
