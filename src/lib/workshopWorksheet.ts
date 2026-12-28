import { createStaffSkuMatcher, resolveStaffPdfCsvModel, staffPdfBuyerNoteColumn } from './staffPdfCsv.js';
import { UNCATEGORIZED_PDFS } from './staffPdfCategory.js';
import type { StaffPdfBase, StaffPdfLayoutView } from './staffPdf.js';
import type { StaffWorkbookConversion } from './staffWorkbookConversion.js';
import { staffPdfMarketplace } from './staffPdfMarketplace.js';
import { readProductionCsv, type ProductionImportOrder, type ProductionUnit } from './workshopProduction.js';

export interface WorksheetUnit { unitKey: string; sku: string; text: string }
export interface WorksheetOrder extends Omit<ProductionImportOrder, 'units'> { items: WorksheetUnit[]; marketplacePending?: true }
export interface WorksheetRecord extends WorksheetOrder { sourceId: string }
export type WorksheetLibrary = { bases: StaffPdfBase[]; layouts: StaffPdfLayoutView[]; truncated: boolean };
export type WorksheetRoute = 'automatic' | 'manual' | 'review' | 'finished';
export interface WorksheetJob extends WorksheetUnit { baseId: string; layoutId: string; category: string }
export interface WorksheetSelection extends Omit<WorksheetRecord, 'items'> {
  version: number; route: WorksheetRoute | 'unlinked'; items: WorksheetJob[];
  /** Pending source rows are exportable even when a PDF recipe or shipping label is missing. */
  csvItems?: WorksheetUnit[];
  labelLinked?: boolean;
  clearable?: boolean;
}
export interface WorksheetClearTarget { barcode: string; version: number }
export interface WorksheetClearResult { removed: string[]; skipped: { barcode: string; reason: string }[] }
export function worksheetCsvRows(orders: WorksheetSelection[]): string[][] {
  const hasNotes = orders.some(order => order.buyerNote !== undefined);
  return [
    ['pedido_plataforma', 'barcode', 'af_clean', 'nome', 'prazo_envio', 'quantidade_itens', 'origem', ...(hasNotes ? ['notas_do_comprador'] : [])],
    ...orders.filter(order => order.route !== 'finished').flatMap(order =>
      (order.csvItems ?? order.items).map(item => [order.reference, order.barcode, item.sku, item.text, order.dueDay ?? '', '1', order.marketplace ?? '', ...(hasNotes ? [order.buyerNote ?? ''] : [])])),
  ];
}
export function worksheetOrders(conversion: StaffWorkbookConversion): WorksheetOrder[] {
  const rows = conversion.rows.slice(1).map((row, index) => ({ row: [...row], index: index + 1 }));
  // Keep the actual SKU, independent of the library and its aliases at import time.
  for (const { row, index } of rows) row[2] = conversion.originalSkus?.[index] ?? row[2];
  const headers = conversion.rows[0];
  const parsed = readProductionCsv(rows, { reference: 0, template: 2, marketplace: headers.indexOf('origem'), deadline: headers.indexOf('prazo_envio'), buyerNote: staffPdfBuyerNoteColumn(headers) }, row => row[1] ?? '');
  if (parsed.missingBarcode) throw new Error(`${parsed.missingBarcode} unidade(s) sem rastreio válido. Corrija a coluna de rastreio antes de importar; nenhuma linha será descartada.`);
  const grouped = new Map<string, WorksheetUnit[]>();
  const channels = new Map<string, Set<string>>();
  const origin = headers.indexOf('origem');
  for (const { row, index } of rows) {
    const unit = parsed.units[index];
    if (!unit) continue;
    if (origin >= 0) {
      const channel = staffPdfMarketplace(row[origin] ?? '');
      const set = channels.get(unit.barcode) ?? new Set<string>();
      set.add(channel ?? '');
      channels.set(unit.barcode, set);
    }
    const sku = row[2].trim();
    grouped.set(unit.barcode, [...(grouped.get(unit.barcode) ?? []), { unitKey: unit.unitKey, sku, text: row[3] ?? '' }]);
  }
  return parsed.orders.map(({ units, ...order }) => {
    const origins = channels.get(order.barcode);
    return { ...order, ...(origins && (origins.size !== 1 || origins.has('')) ? { marketplace: undefined, marketplacePending: true as const } : {}), items: grouped.get(order.barcode)! };
  });
}
export function worksheetResolver(library: WorksheetLibrary) {
  const cache = new Map<string, { baseId: string; layoutId: string; category: string } | undefined>();
  const clean = createStaffSkuMatcher(library.layouts);
  const bases = new Map(library.bases.map(base => [base.id, base]));
  return (sku: string) => {
    if (library.truncated || !sku.trim()) return;
    if (!cache.has(sku)) {
      const model = resolveStaffPdfCsvModel(sku, library.bases, library.layouts) ?? resolveStaffPdfCsvModel(clean(sku), library.bases, library.layouts);
      const base = model && bases.get(model.baseId);
      cache.set(sku, base && model.layoutId ? { ...model, category: base.category || (base.source === 'catalog' ? 'Produtos' : UNCATEGORIZED_PDFS) } : undefined);
    }
    return cache.get(sku);
  };
}
export const worksheetUnitIdentity = (barcode: string, unitKey: string) => JSON.stringify([barcode, unitKey]);

/** Build a review of the chosen dates without round-tripping through CSV serialization.
 * Preserve the original unit and worksheet version even when only one of several
 * identical items remains or has been selected. Only automatic routes get recipes. */
export function worksheetReview(orders: WorksheetSelection[], days: readonly string[], excluded: ReadonlySet<string>) {
  const seen = new Set(excluded);
  const selected = orders.filter(order => order.route !== 'finished' && days.includes(order.dueDay ?? '')).map(order => ({
    ...order, csvItems: (order.csvItems ?? order.items).filter(item => {
      const key = worksheetUnitIdentity(order.barcode, item.unitKey);
      if (seen.has(key)) return false;
      seen.add(key); return true;
    }),
  })).filter(order => order.csvItems.length);
  const rows = worksheetCsvRows(selected);
  const units: Record<number, ProductionUnit> = {};
  const models: Record<number, { baseId: string; layoutId: string }> = {};
  let index = 1;
  for (const order of selected) {
    const recipes = new Map(order.route === 'automatic' ? order.items.map(item => [item.unitKey, item]) : []);
    for (const item of order.csvItems) {
      units[index] = { barcode: order.barcode, unitKey: item.unitKey, worksheetVersion: order.version };
      const recipe = recipes.get(item.unitKey);
      if (recipe) models[index] = { baseId: recipe.baseId, layoutId: recipe.layoutId };
      index++;
    }
  }
  return { rows, units, models };
}
