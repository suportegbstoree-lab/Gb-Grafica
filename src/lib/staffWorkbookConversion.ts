import { compareStaffPdfNames, type StaffPdfBase, type StaffPdfLayoutView } from './staffPdf.js';
import { createStaffSkuMatcher, expandStaffPdfQuantities, resolveStaffPdfCsvModel, type StaffSheetField } from './staffPdfCsv.js';
import { UNCATEGORIZED_PDFS } from './staffPdfCategory.js';
import { readProductionCsv } from './workshopProduction.js';
import type { ManualWorksheetOrder } from './workshopManualOrders.js';

export interface StaffWorkbookReport {
  name: string; createdAt: number; matched: number; unmatched: number; incomplete?: true;
  categories: { category: string; quantity: number }[];
}
export interface StaffWorkbookConversion {
  sourceId: string; workbookId: string; name: string; rows: string[][];
  originalSkus?: Record<number, string>;
  originalVariations?: Record<number, string>;
  models: Record<number, { baseId: string; layoutId: string }>;
  unresolved: { index: number; id: string }[];
  report: StaffWorkbookReport;
}

export function convertStaffWorkbook(input: {
  rows: string[][]; columns: Record<Exclude<StaffSheetField, "notas_do_comprador" | "variacao">, number> & Partial<Record<StaffSheetField, number>>; orderColumn: number; firstRow: number;
  name: string; workbookId: string; sheet: number; sourceId: string; bases: StaffPdfBase[]; layouts: StaffPdfLayoutView[]; truncated?: boolean; now?: number;
}): StaffWorkbookConversion {
  const { columns, bases, layouts } = input, cleanSku = createStaffSkuMatcher(layouts);
  const byId = new Map(bases.map(base => [base.id, base]));
  const expanded = expandStaffPdfQuantities(input.rows, columns.quantidade_itens, input.firstRow);
  const sourceId = input.sourceId;
  const optional = (['prazo_envio', 'quantidade_itens', 'origem', 'notas_do_comprador'] as const).filter(key => (columns[key] ?? -1) >= 0);
  const rows = [['pedido_plataforma', 'barcode', 'af_clean', 'nome', ...optional]];
  const models: StaffWorkbookConversion['models'] = {}, unresolved: StaffWorkbookConversion['unresolved'] = [];
  const categories = new Map<string, { category: string; quantity: number }>();
  const categoryOf = (base: StaffPdfBase) => (base.category || (base.source === 'catalog' ? 'Produtos' : UNCATEGORIZED_PDFS)).normalize('NFC').trim();
  for (const base of bases) { const category = categoryOf(base); categories.set(category.toLocaleLowerCase('pt-BR'), { category, quantity: 0 }); }
  const resolved = new Map<string, ReturnType<typeof resolveStaffPdfCsvModel>>();
  const originalSkus: Record<number, string> = {}, originalVariations: Record<number, string> = {};
  let position = 0;
  // Keep physical row/unit identities stable when converting the same workbook again.
  for (const [originalIndex, raw] of input.rows.entries()) {
    const quantity = columns.quantidade_itens < 0 ? 1 : Number((raw[columns.quantidade_itens]?.trim() || '1').replace(',', '.'));
    for (let unit = 0; unit < quantity; unit++) {
      const row = expanded[position++], index = rows.length;
      originalSkus[index] = row[columns.modelo] ?? '';
      if ((columns.variacao ?? -1) >= 0) originalVariations[index] = row[columns.variacao!] ?? '';
      const sku = cleanSku(originalVariations[index]?.trim() || originalSkus[index]);
      rows.push([row[input.orderColumn] ?? '', row[columns.barcode] ?? '', sku, row[columns.nome] ?? '', ...optional.map(key => row[columns[key]!] ?? '')]);
      if (!resolved.has(sku)) resolved.set(sku, input.truncated ? undefined : resolveStaffPdfCsvModel(sku, bases, layouts));
      const model = resolved.get(sku), base = model && byId.get(model.baseId);
      if (!model || !base) { unresolved.push({ index, id: `${sourceId}:${input.firstRow + originalIndex}:${unit}` }); continue; }
      models[index] = model;
      categories.get(categoryOf(base).toLocaleLowerCase('pt-BR'))!.quantity++;
    }
  }
  return { sourceId, workbookId: input.workbookId, name: input.name + '.csv', rows, originalSkus, originalVariations, models, unresolved,
    report: { name: input.name, createdAt: input.now ?? Date.now(), matched: expanded.length - unresolved.length, unmatched: unresolved.length, ...(input.truncated ? { incomplete: true as const } : {}),
      categories: [...categories.values()].sort((a, b) => compareStaffPdfNames(a.category, b.category)) } };
}

export const workbookReportDate = (timestamp: number) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(timestamp));
export function workbookManualRouting(conversion: StaffWorkbookConversion): ManualWorksheetOrder[] {
  const rows = conversion.rows.slice(1).map((row, index) => ({ row, index: index + 1 }));
  const headers = conversion.rows[0];
  const parsed = readProductionCsv(rows, { reference: 0, template: 2, marketplace: headers.indexOf('origem'), deadline: headers.indexOf('prazo_envio') }, row => row[1] ?? '');
  return parsed.orders.map(order => ({ barcode: order.barcode, dueDay: order.dueDay, matched: true, ...(order.marketplace ? { marketplace: order.marketplace } : {}) }));
}

/** Recover rows hidden by the previous exact-SKU filter, preserving original indices and edits. */
export function restoreWorkbookRows<T extends { workbookId?: string; rows: (string[] | null)[]; manualRows?: { index: number; row: string[] }[] }>(source: T, observed: ReadonlySet<number> = new Set()): T {
  if (!source.workbookId || !source.manualRows?.length) return source;
  const rows = source.rows.slice();
  for (const item of source.manualRows) if (item.index > 0 && rows[item.index] === null && !observed.has(item.index)) rows[item.index] = [...item.row];
  const restored = { ...source, rows }; delete restored.manualRows;
  return restored;
}
