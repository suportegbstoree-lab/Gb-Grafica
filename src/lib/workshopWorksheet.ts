import { createStaffSkuMatcher, resolveStaffPdfCsvModel, staffPdfBuyerNoteColumn } from './staffPdfCsv.js';
import { UNCATEGORIZED_PDFS } from './staffPdfCategory.js';
import { staffPdfSourceName, matchPdfLayout, type StaffPdfBase, type StaffPdfLayoutView } from './staffPdf.js';
import type { LabelReference } from './staffLabelTracking.js';
import { labelBaseIdentity, labelProductIdentity, type LabelProduct } from './staffLabelImport.js';
import type { StaffWorkbookConversion } from './staffWorkbookConversion.js';
import { staffPdfMarketplace } from './staffPdfMarketplace.js';
import { readProductionCsv, type ProductionImportOrder, type ProductionUnit } from './workshopProduction.js';

export interface WorksheetUnit { unitKey: string; sku: string; text: string; variation?: string }
export interface WorksheetOrder extends Omit<ProductionImportOrder, 'units'> { items: WorksheetUnit[]; marketplacePending?: true }
export interface WorksheetRecord extends WorksheetOrder { sourceId: string }
export type WorksheetLibrary = { bases: StaffPdfBase[]; layouts: StaffPdfLayoutView[]; truncated: boolean; bindings?: Record<string, string | null> };
export type WorksheetRoute = 'automatic' | 'manual' | 'review' | 'finished';
export interface WorksheetJob extends WorksheetUnit { baseId: string; layoutId: string; category: string; modelName?: string }
export interface WorksheetSelection extends Omit<WorksheetRecord, 'items'> {
  version: number; route: WorksheetRoute | 'unlinked'; items: WorksheetJob[];
  /** Source metadata for cleanup and diagnostics only; export uses resolved automatic jobs. */
  csvItems?: (WorksheetUnit & { resolutionIssue?: string })[];
  labelLinked?: boolean;
  labelMatches?: LabelReference[];
  clearable?: boolean;
  routingIssue?: string;
}
export interface WorksheetClearTarget { barcode: string; version: number }
export interface WorksheetClearResult { removed: string[]; skipped: { barcode: string; reason: string }[] }
export function worksheetCsvRows(orders: WorksheetSelection[]): string[][] {
  const automatic = orders.filter(order => order.route === 'automatic' && order.items.length);
  const hasNotes = automatic.some(order => order.buyerNote !== undefined);
  return [
    ['pedido_plataforma', 'barcode', 'af_clean', 'nome', 'prazo_envio', 'quantidade_itens', 'origem', ...(hasNotes ? ['notas_do_comprador'] : [])],
    ...automatic.flatMap(order => order.items.map(item => [order.reference, order.barcode, item.modelName || item.variation?.trim() || item.sku, item.text, order.dueDay ?? '', '1', order.marketplace ?? '', ...(hasNotes ? [order.buyerNote ?? ''] : [])])),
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
  if (item.variation?.trim()) return item.variation;
  if (!item.sku.trim()) return;
  const sku = labelProductIdentity({ sku: item.sku, description: '', variation: '' });
  const candidates = new Map<string, string>();
  for (const product of products) if (labelProductIdentity(product) === sku)
    candidates.set(labelBaseIdentity(product), product.variation);
  if (candidates.size === 1) return candidates.values().next().value;
  if (!candidates.size) return item.variation;
}

// Some declarations position the parenthesized quantity inside the variation
// column (e.g. "No (2) Secreto com Deus"). Try the intact value first; only use
// the cleaned alias to find an existing, exact/compatible recipe or binding.
const variationWithoutQuantity = (value: string) => value.replace(/(?<=\S\s)\(\s*[1-9]\d{0,3}\s*\)(?=\s+\S)/g, ' ').trim().replace(/\s+/g, ' ');
const variantKey = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const variantKeys = (value: string) => new Set([variantKey(value), variantKey(variationWithoutQuantity(value))].filter(Boolean));
const sameVariant = (left: string, right: string) => {
  const keys = variantKeys(left);
  return [...variantKeys(right)].some(key => keys.has(key));
};

type Recipe = Omit<WorksheetJob, keyof WorksheetUnit>;
type Resolver = ((sku: string, variation?: string, description?: string) => Recipe | undefined) & {
  bindingFor(sku: string, variation?: string, description?: string): string | null | undefined;
};
const resolverCache = new WeakMap<WorksheetLibrary, Resolver>();
export function worksheetResolver(library: WorksheetLibrary): Resolver {
  const existing = resolverCache.get(library);
  if (existing) return existing;
  const cache = new Map<string, Recipe | undefined>();
  const clean = createStaffSkuMatcher(library.layouts);
  const bases = new Map(library.bases.map(base => [base.id, base]));
  const layouts = new Map(library.layouts.map(layout => [layout.id, layout]));
  const bindings = library.bindings ?? {};
  const linkedSkus = new Set(Object.keys(bindings).flatMap(identity => {
    try { const [product] = JSON.parse(identity); return typeof product === 'string' ? [product] : []; } catch { return []; }
  }));
  const bindingFor = (sku: string, variation?: string, description = '') => {
    const raw = variation ?? '';
    const direct = bindings[labelBaseIdentity({ sku, description, variation: raw })];
    if (direct !== undefined) return direct;
    const cleaned = variationWithoutQuantity(raw);
    return cleaned !== raw ? bindings[labelBaseIdentity({ sku, description, variation: cleaned })] : undefined;
  };
  const nameCache = new Map<string, Recipe | undefined>();
  const findByName = (name: string, allowed: StaffPdfBase[]): Recipe | undefined => {
    if (!name.trim()) return;
    const result = resolveStaffPdfCsvModel(name, allowed, library.layouts) ?? resolveStaffPdfCsvModel(clean(name), allowed, library.layouts);
    const base = result && bases.get(result.baseId), layout = result && layouts.get(result.layoutId);
    if (!base || !layout) return;
    // A name match must never override a mold's actual base association.
    const normalized = (value: string) => value.normalize('NFC').toLocaleLowerCase('pt-BR');
    if (layout.layout.base_id ? layout.layout.base_id !== base.id : layout.layout.base_pdf_name &&
        normalized(layout.layout.base_pdf_name) !== normalized(staffPdfSourceName(base))) return;
    return { baseId: base.id, layoutId: layout.id, category: base.category || (base.source === 'catalog' ? 'Produtos' : UNCATEGORIZED_PDFS), modelName: layout.name };
  };
  const byName = (name: string, allowed = library.bases): Recipe | undefined => {
    const key = JSON.stringify([name.trim(), allowed === library.bases ? null : allowed.map(base => base.id)]);
    if (!nameCache.has(key)) nameCache.set(key, findByName(name.trim(), allowed));
    return nameCache.get(key);
  };
  const resolve = Object.assign((sku: string, variation?: string, description = '') => {
    if (library.truncated || (!sku.trim() && !variation?.trim() && !description.trim())) return;
    const key = JSON.stringify([sku, variation, description]);
    if (!cache.has(key)) {
      const bound = bindingFor(sku, variation, description);
      let model: Recipe | undefined;
      if (typeof bound === 'string') {
        const base = bases.get(bound);
        // A saved link is authoritative; select a valid named mold on that base,
        // even if the description or SKU printed on the label differs from XLSX.
        if (base) {
          model = byName(variation ?? '', [base]) ?? byName(variationWithoutQuantity(variation ?? ''), [base]) ?? byName(sku, [base]) ?? byName(staffPdfSourceName(base), [base]) ?? byName(base.name, [base]);
          // Explicit base assignment may use a differently named mold. Only
          // the enabled, uniquely associated layout is a permissible fallback.
          if (!model) {
            const linked = library.layouts.filter(layout => layout.layout.base_id === base.id ||
              !layout.layout.base_id && layout.layout.base_pdf_name?.normalize('NFC').toLocaleLowerCase('pt-BR') === staffPdfSourceName(base).normalize('NFC').toLocaleLowerCase('pt-BR'));
            const mold = matchPdfLayout(staffPdfSourceName(base), base.pageCount, linked, base.id);
            if (mold) model = { baseId: base.id, layoutId: mold.id, category: base.category || (base.source === 'catalog' ? 'Produtos' : UNCATEGORIZED_PDFS), modelName: mold.name };
          }
        }
      } else if (bound === undefined) {
        // A distinct variant with its own valid base + mold is not manual merely
        // because another variation of the same marketplace SKU has a saved link.
        model = byName(variation ?? '') ?? byName(variationWithoutQuantity(variation ?? ''));
        if (!model && !linkedSkus.has(labelProductIdentity({ sku, description, variation: variation ?? '' })))
          model = byName(sku || description);
      }
      // Explicit removal (null), missing bound base and missing mold all remain manual.
      cache.set(key, model);
    }
    return cache.get(key);
  }, { bindingFor });
  resolverCache.set(library, resolve);
  return resolve;
}

const sameRecipe = (a: Recipe | undefined, b: Recipe | undefined) =>
  Boolean(a && b && a.baseId === b.baseId && a.layoutId === b.layoutId);

/** Reconcile the two descriptions of the same tracked order. A valid recipe
 * may come from either source, but an explicit invalid/removed link is never
 * bypassed. For multiple products, do not guess which product an alias belongs to. */
export function worksheetRecipes(items: readonly WorksheetUnit[], products: readonly LabelProduct[], resolve: Resolver, onIssue: (reason: string) => void = () => {}): Map<string, Recipe> | undefined {
  const fail = (reason: string) => { onIssue(reason); return undefined; };
  const unique = [...new Map(products.map(product => [labelBaseIdentity(product), product])).values()];
  const labels = unique.map(product => ({
    product, identity: labelBaseIdentity(product), sku: labelProductIdentity(product),
    binding: resolve.bindingFor(product.sku, product.variation, product.description),
    recipe: resolve(product.sku, product.variation, product.description),
  }));
  const invalidLink = labels.find(label => label.binding !== undefined && !label.recipe);
  if (invalidLink) return fail(invalidLink.binding === null ? 'Vínculo removido' : 'Base vinculada sem molde válido ou indisponível');
  const distinct = new Set(items.map(item => labelBaseIdentity({ sku: item.sku, description: '', variation: item.variation ?? '' })));
  const covered = new Set<string>();
  const result = new Map<string, Recipe>();
  for (const item of items) {
    const sku = labelProductIdentity({ sku: item.sku, description: '', variation: '' });
    const sameSku = item.sku.trim() ? labels.filter(label => label.sku === sku) : [];
    const variation = worksheetVariation(item, unique);
    // A historical row with no variation cannot identify one of several variants.
    if (!variation?.trim() && sameSku.length > 1) return fail('Variação ambígua');
    const identity = labelBaseIdentity({ sku: item.sku, description: '', variation: variation ?? '' });
    const binding = resolve.bindingFor(item.sku, variation);
    const recipe = resolve(item.sku, variation);
    if (binding !== undefined && !recipe) return fail(binding === null ? 'Vínculo removido' : 'Base vinculada sem molde válido ou indisponível');
    const exact = sameSku.find(label => label.identity === identity);
    // Match unique identical variants in a compound order even when the label
    // uses marketplace IDs and XLSX uses seller SKUs (and quantity was mixed
    // into the variation column). Never resolve from a shared ambiguous theme.
    const variant = variation?.trim() || '';
    const variantMatches = variant ? labels.filter(label => sameVariant(variant, label.product.variation)) : [];
    const withinSku = variantMatches.filter(label => label.sku === sku);
    const variantRows = new Set(items.filter(other => other.variation && sameVariant(variant, other.variation)).map(other => labelBaseIdentity({ sku: other.sku, description: '', variation: other.variation ?? '' })));
    const byVariant = withinSku.length === 1 ? withinSku[0] : variantMatches.length === 1 && variantRows.size === 1 ? variantMatches[0] : undefined;
    const compatible = sameSku.length === 1 && (!variation?.trim() || !sameSku[0].product.variation.trim()) ? sameSku[0] : undefined;
    // The tracking code plus one distinct product on each source establishes
    // correspondence even if one source uses an internal SKU and the other a marketplace SKU.
    const sole = distinct.size === 1 && labels.length === 1 &&
      (!sameSku.length || (typeof labels[0].binding === 'string' && binding === undefined && (!recipe || sameRecipe(recipe, labels[0].recipe))))
      ? labels[0] : undefined;
    const byRecipe = labels.filter(label => sameRecipe(label.recipe, recipe));
    const matched = exact ?? byVariant ?? compatible ?? sole ?? (byRecipe.length === 1 ? byRecipe[0] : undefined);
    let selected = recipe;
    if (matched) {
      if (recipe && matched.recipe && !sameRecipe(recipe, matched.recipe)) {
        if (matched.binding !== undefined && binding === undefined) selected = matched.recipe;
        else if (binding === undefined || matched.binding !== undefined) return fail('Receitas diferentes na etiqueta e no XLSX');
      } else selected = matched.recipe ?? recipe;
      if (!selected) return fail('Sem base e molde válidos');
      covered.add(matched.identity);
    } else if (labels.length) {
      // Equal recipes may be shared between several explicitly linked variants;
      // otherwise an unrelated label item must not authorize this worksheet row.
      if (!recipe || !byRecipe.length) return fail('Produto ou variação sem correspondência segura');
      byRecipe.forEach(label => covered.add(label.identity));
    }
    if (!selected) return fail('Sem base e molde válidos');
    result.set(item.unitKey, selected);
  }
  // An unresolved extra product on the label must still prevent automatic production.
  if (labels.some(label => !covered.has(label.identity))) return fail(labels.some(label => !label.recipe && !covered.has(label.identity)) ? 'Outro produto da etiqueta sem base e molde válidos' : 'Outro produto da etiqueta sem correspondência no XLSX');
  return result;
}
export const worksheetUnitIdentity = (barcode: string, unitKey: string) => JSON.stringify([barcode, unitKey]);

/** Build a review of the chosen dates without round-tripping through CSV serialization.
 * Preserve the original unit and worksheet version even when only one of several
 * identical items remains or has been selected. Only automatic routes get recipes. */
export function worksheetReview(orders: WorksheetSelection[], days: readonly string[], excluded: ReadonlySet<string>) {
  const seen = new Set(excluded);
  const selected = orders.filter(order => order.route === 'automatic' && days.includes(order.dueDay ?? '')).map(order => ({
    ...order, items: order.items.filter(item => {
      const key = worksheetUnitIdentity(order.barcode, item.unitKey);
      if (seen.has(key)) return false;
      seen.add(key); return true;
    }),
  })).filter(order => order.items.length);
  const rows = worksheetCsvRows(selected);
  const units: Record<number, ProductionUnit> = {};
  const models: Record<number, { baseId: string; layoutId: string }> = {};
  let index = 1;
  for (const order of selected) {
    const recipes = new Map(order.route === 'automatic' ? order.items.map(item => [item.unitKey, item]) : []);
    for (const item of order.items) {
      units[index] = { barcode: order.barcode, unitKey: item.unitKey, worksheetVersion: order.version };
      const recipe = recipes.get(item.unitKey);
      if (recipe) models[index] = { baseId: recipe.baseId, layoutId: recipe.layoutId };
      index++;
    }
  }
  return { rows, units, models };
}
