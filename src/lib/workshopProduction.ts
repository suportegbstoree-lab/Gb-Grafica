import type { ManualDesignMetrics, ManualDesignMetric, ManualDesignDetailPage } from './workshopManualMetrics.js';
import type { LabelCheckout } from './workshopCheckout.js';
import { labelBarcode, type LabelReference } from './staffLabelTracking.js';
import { staffPdfDeadline } from './staffPdfCsv.js';
import { staffPdfMarketplace, type StaffPdfMarketplace } from './staffPdfMarketplace.js';

export const PRODUCTION_ORDERS = '_workshopProductionOrders';
export const PRODUCTION_EVENTS = '_workshopProductionEvents';
export interface ProductionUnit { barcode: string; unitKey: string; worksheetVersion?: number }
export interface ProductionImportOrder {
  barcode: string; reference: string; marketplace?: StaffPdfMarketplace;
  dueDay: string | null; units: string[]; buyerNote?: string;
}
export interface ProductionOrder {
  id: string; barcode: string; reference: string; marketplace?: StaffPdfMarketplace;
  dueDay: string | null; required: string[]; completed: Record<string, number>;
  unitTitles?: Record<string, string>;
  buyerNote?: string;
  labelCheckout?: LabelCheckout;
  importSource?: string; importSourceConflict?: boolean;
  imported: boolean; productionComplete: boolean; producedAt: number | null;
  // A physical confirmation is distinct from a consolidated PDF receipt.
  productionConfirmation?: { at: number; by: string; source: 'checkout' | 'manual' };
  packedDay: string | null; shippedDay: string | null;
  cancelled: boolean; labels: LabelReference[]; excludedLabels: string[];
  open: boolean; lastEventDay: string; version: number;
}
export function hasActiveProductionLabel(order: ProductionOrder) {
  return Boolean(order.labels?.some(label => !order.excludedLabels?.includes(JSON.stringify([label.importId, label.revision, label.number]))));
}
// In this operation packing and shipping are a single milestone. Prefer the
// original packing date when reading historical records with divergent dates.
export const fulfillmentDay = (order: Partial<ProductionOrder>) => order.packedDay || order.shippedDay || null;
export const productionOpen = (order: Partial<ProductionOrder>) => !order.cancelled && !fulfillmentDay(order);
export type ProductionStage = 'packed' | 'shipped';
export interface ProductionSnapshot { orders: ProductionOrder[]; pending: boolean; fromCache: boolean }
export interface WorkshopProductionApi {
  watchManualDesigns?(day: string, next: (metrics: ManualDesignMetrics) => void, error: (error: Error) => void): () => void;
  manualDetails?(day: string, metric: ManualDesignMetric, page: number, search: string): Promise<ManualDesignDetailPage>;
  deadlines?(barcodes: string[]): Promise<Record<string, string | null>>;
  importOrders(orders: ProductionImportOrder[], sourceId?: string): Promise<void>;
  reconcile(): Promise<void>;
  syncLabels?(input?: { barcodes?: string[]; cursor?: string }): Promise<{ checked: number; linked: number; missing: number; next?: string }>;
  watch(day: string, next: (snapshot: ProductionSnapshot) => void, error: (error: Error) => void): () => void;
  mark(id: string, version: number, stage: ProductionStage, day: string | null): Promise<void>;
}
const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
export const productionDay = (now = Date.now()) => dayFormat.format(new Date(now));
export function productionPeriod(day: string) {
  const weekday = new Date(day + 'T12:00:00Z').getUTCDay();
  const week = new Date(Date.parse(day + 'T00:00:00Z') - ((weekday + 6) % 7) * 86400000).toISOString().slice(0, 10);
  const month = day.slice(0, 7) + '-01';
  const yesterday = new Date(Date.parse(day + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  // Yesterday may fall outside both periods when a month starts on Monday.
  return { week, month, yesterday, start: [week, month, yesterday].sort()[0] };
}
export function validProductionUnit(value: unknown): value is ProductionUnit {
  const row = value as ProductionUnit;
  return Boolean(row && typeof row.barcode === 'string' && row.barcode && labelBarcode(row.barcode) === row.barcode &&
    typeof row.unitKey === 'string' && row.unitKey.length > 0 && row.unitKey.length <= 2200 &&
    (row.worksheetVersion === undefined || Number.isSafeInteger(row.worksheetVersion) && row.worksheetVersion >= 1));
}
export const BUYER_NOTE_MAX_LENGTH = 4000;
export function validBuyerNote(value: unknown): value is string {
  return typeof value === 'string' && value.length <= BUYER_NOTE_MAX_LENGTH;
}
export function readProductionCsv(
  rows: { index: number; row: string[] }[],
  columns: { reference: number; template: number; marketplace: number; deadline: number; buyerNote?: number },
  barcode: (row: string[], index: number) => string,
  previous: Record<number, ProductionUnit> = {},
) {
  const used = new Map<string, Set<string>>(), orders = new Map<string, ProductionImportOrder>();
  for (const old of Object.values(previous)) if (validProductionUnit(old)) {
    try {
      const model = JSON.parse(old.unitKey)[0], group = JSON.stringify([old.barcode, model]);
      const keys = used.get(group) ?? new Set<string>(); keys.add(old.unitKey); used.set(group, keys);
    } catch { /* Invalid old keys are rebuilt below. */ }
  }
  const units: Record<number, ProductionUnit> = {}, assigned = new Set<string>();
  const notes = new Map<string, Set<string>>(), dates = new Map<string, Set<string>>(), invalidDates = new Set<string>();
  let missingBarcode = 0, missingDeadline = 0;
  for (const { row, index } of rows) {
    const code = labelBarcode(barcode(row, index));
    if (!code) { missingBarcode++; continue; }
    const model = (row[columns.template] ?? '').normalize('NFKC').trim().toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ')
      .replace(/\.pdf$/i, '').replace(/_template(?:__?\d+p)?$/i, '');
    const group = JSON.stringify([code, model]);
    const keys = used.get(group) ?? new Set<string>();
    let ordinal = 0;
    while (keys.has(JSON.stringify([model, ordinal]))) ordinal++;
    const old = previous[index];
    let unitKey = JSON.stringify([model, ordinal]);
    if (validProductionUnit(old) && old.barcode === code && !assigned.has(JSON.stringify([code, old.unitKey]))) {
      try { if (JSON.parse(old.unitKey)[0] === model) unitKey = old.unitKey; } catch { /* Rebuild old invalid metadata. */ }
    }
    keys.add(unitKey); used.set(group, keys);
    assigned.add(JSON.stringify([code, unitKey]));
    units[index] = { barcode: code, unitKey };
    const dateCell = row[columns.deadline] ?? '';
    const deadline = staffPdfDeadline(dateCell);
    if (dateCell.trim() && deadline === undefined) invalidDates.add(code);
    const dueDay = deadline === undefined ? null : new Date(deadline).toISOString().slice(0, 10);
    if (!dueDay) missingDeadline++;
    const order = orders.get(code) ?? {
      barcode: code, reference: (row[columns.reference] ?? '').trim().slice(0, 120) || code,
      marketplace: staffPdfMarketplace(row[columns.marketplace] ?? ''), dueDay, units: [],
    };
    // A blank repeated item does not erase an identified date. Conflicting valid dates
    // remain unresolved regardless of row order or subsequent blank cells.
    const knownDates = dates.get(code) ?? new Set<string>();
    if (dueDay) knownDates.add(dueDay);
    dates.set(code, knownDates);
    order.dueDay = !invalidDates.has(code) && knownDates.size === 1 ? [...knownDates][0] : null;
    if (columns.buyerNote !== undefined && columns.buyerNote >= 0) {
      const note = (row[columns.buyerNote] ?? '').trim().replace(/\r\n?/g, '\n');
      const unique = notes.get(code) ?? new Set<string>();
      if (note) unique.add(note);
      notes.set(code, unique);
      order.buyerNote = [...unique].join('\n\n');
    }
    order.units.push(unitKey);
    orders.set(code, order);
  }
  return { orders: [...orders.values()], units, missingBarcode, missingDeadline };
}
/** The drill-down uses exactly the same order sets as the counters. */
export function productionMetricOrders(orders: ProductionOrder[], day: string) {
  const { week, month, yesterday } = productionPeriod(day);
  const tracked = orders.filter(order => (order.imported || order.labelCheckout) && !order.cancelled);
  const active = tracked.filter(order => order.imported && hasActiveProductionLabel(order));
  const due = active.filter(order => order.dueDay === day);
  const produced = tracked.filter(order => order.imported && order.producedAt !== null && productionDay(order.producedAt) === day);
  return {
    today: due, designed: produced, printed: produced,
    pendingDesign: due.filter(order => !order.productionComplete && !fulfillmentDay(order)),
    pendingPack: due.filter(order => !fulfillmentDay(order)),
    packed: tracked.filter(order => fulfillmentDay(order) === day),
    overdue: active.filter(order => order.dueDay && order.dueDay < day && !fulfillmentDay(order)),
    shippedYesterday: tracked.filter(order => fulfillmentDay(order) === yesterday),
    week: tracked.filter(order => Boolean(fulfillmentDay(order) && fulfillmentDay(order)! >= week && fulfillmentDay(order)! <= day)),
    month: tracked.filter(order => Boolean(fulfillmentDay(order) && fulfillmentDay(order)! >= month && fulfillmentDay(order)! <= day)),
    missingDates: active.filter(order => !order.dueDay && !fulfillmentDay(order)),
  };
}

export type ProductionMetric = keyof ReturnType<typeof productionMetricOrders>;
export function productionMetrics(orders: ProductionOrder[], day: string) {
  const groups = productionMetricOrders(orders, day);
  return Object.fromEntries(Object.entries(groups).map(([key, rows]) => [key, rows.length])) as Record<ProductionMetric, number>;
}
