import { createStaffSkuMatcher, resolveStaffPdfCsvModel, staffPdfBuyerNoteColumn } from './staffPdfCsv.js';
import { UNCATEGORIZED_PDFS } from './staffPdfCategory.js';
import { staffPdfSourceName, type StaffPdfBase, type StaffPdfLayoutView } from './staffPdf.js';
import { labelBaseIdentity, labelProductIdentity, type LabelProduct } from './staffLabelImport.js';
import type { StaffWorkbookConversion } from './staffWorkbookConversion.js';
import { staffPdfMarketplace } from './staffPdfMarketplace.js';
import { readProductionCsv, type ProductionImportOrder, type ProductionUnit } from './workshopProduction.js';

export interface WorksheetUnit { unitKey: string; sku: string; text: string; variation?: string }
export interface WorksheetOrder extends Omit<ProductionImportOrder, 'units'> { items: WorksheetUnit[]; marketplacePending?: true }
export interface WorksheetRecord extends WorksheetOrder { sourceId: string }
export type WorksheetLibrary = { bases: StaffPdfBase[]; layouts: StaffPdfLayoutView[]; truncated: boolean; bindings?: Record<string, string> };
export type WorksheetRoute = 'automatic' | 'manual' | 'review' | 'finished';
export interface WorksheetJob extends WorksheetUnit { baseId: string; layoutId: string; category: string; modelName?: string }
export interface WorksheetSelection extends Omit<WorksheetRecord, 'items'> {
  version: number; route: WorksheetRoute | 'unlinked'; items: WorksheetJob[];
  /** Pending source rows are exportable even when a PDF recipe or shipping label is missing. */
  csvItems?: (WorksheetUnit & { resolutionIssue?: string })[];
  labelLinked?: boolean;
  clearable?: boolean;
}
export interface WorksheetClearTarget { barcode: string; version: number }
export interface WorksheetClearResult { removed: string[]; skipped: { barcode: string; reason: string }[] }
export function worksheetCsvRows(orders: WorksheetSelection[]): string[][] {
  const hasNotes = orders.some(order => order.buyerNote !== undefined);
  return [
    ['pedido_plataforma', 'barcode', 'af_clean', 'nome', 'prazo_envio', 'quantidade_itens', 'origem', ...(hasNotes ? ['notas_do_comprador'] : [])],
    ...orders.filter(order => order.route !== 'finished').flatMap(order => {
      const recipes = new Map(order.items.map(item => [item.unitKey, item]));
      return (order.csvItems ?? order.items).map(item => [order.reference, order.barcode, recipes.get(item.unitKey)?.modelName || item.variation?.trim() || item.sku, item.text, order.dueDay ?? '', '1', order.marketplace ?? '', ...(hasNotes ? [order.buyerNote ?? ''] : [])]);
    }),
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
    grouped.set(unit.barcode, [...(grouped.get(unit.barcode) ?? []), { unitKey: unit.unitKey, sku, text: row[3] ?? '', ...(conversion.originalVariations?.[index] !== undefined ? { variation: conversion.originalVariations[index].trim() } : {}) }]);
  }
  return parsed.orders.map(({ units, ...order }) => {
    const origins = channels.get(order.barcode);
    return { ...order, ...(origins && (origins.size !== 1 || origins.has('')) ? { marketplace: undefined, marketplacePending: true as const } : {}), items: grouped.get(order.barcode)! };
  });
}
// Older XLSX imports did not retain the variation. Recover it only when the
// matching label identifies exactly one variation for this SKU.
export function worksheetVariation(item: WorksheetUnit, products: readonly LabelProduct[] = []) {
  if (item.variation !== undefined) return item.variation;
  if (!item.sku.trim()) return;
  const sku = labelProductIdentity({ sku: item.sku, description: '', variation: '' });
  const candidates = new Map<string, string>();
  for (const product of products) if (labelProductIdentity(product) === sku)
    candidates.set(labelBaseIdentity(product), product.variation);
  if (candidates.size === 1) return candidates.values().next().value;
}

export function worksheetResolver(library: WorksheetLibrary) {
  const cache = new Map<string, Omit<WorksheetJob, keyof WorksheetUnit> | undefined>();
  const clean = createStaffSkuMatcher(library.layouts);
  const bases = new Map(library.bases.map(base => [base.id, base]));
  const bindings = library.bindings ?? {};
  const linkedSkus = new Set(Object.keys(bindings).flatMap(identity => {
    try { const [product] = JSON.parse(identity); return typeof product === 'string' ? [product] : []; } catch { return []; }
  }));
  const byName = (name: string, allowed = library.bases) =>
    resolveStaffPdfCsvModel(name, allowed, library.layouts) ?? resolveStaffPdfCsvModel(clean(name), allowed, library.layouts);
  return (sku: string, variation?: string) => {
    if (library.truncated || (!sku.trim() && !variation?.trim())) return;
    const product = { sku, description: '', variation: variation ?? '' };
    const key = JSON.stringify([sku, variation]);
    if (!cache.has(key)) {
      const bound = variation !== undefined && sku.trim() ? bindings[labelBaseIdentity(product)] : undefined;
      let model: ReturnType<typeof resolveStaffPdfCsvModel>;
      if (bound) {
        const base = bases.get(bound);
        // A binding selects the base; it never authorizes another base or an ambiguous mold.
        if (base) model = byName(staffPdfSourceName(base), [base]) ?? byName(base.name, [base]);
      } else if (variation === undefined && linkedSkus.has(labelProductIdentity(product))) {
        // A legacy row with unknown/ambiguous variation must not guess a linked model.
        model = undefined;
      } else {
        model = byName(variation?.trim() || sku) ?? (!linkedSkus.has(labelProductIdentity(product)) ? byName(sku) : undefined);
      }
      const base = model && bases.get(model.baseId);
      const layout = model && library.layouts.find(item => item.id === model.layoutId);
      cache.set(key, base && layout ? { ...model!, category: base.category || (base.source === 'catalog' ? 'Produtos' : UNCATEGORIZED_PDFS),
        ...(bound || variation?.trim() ? { modelName: layout.name } : {}) } : undefined);
    }
    return cache.get(key);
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
