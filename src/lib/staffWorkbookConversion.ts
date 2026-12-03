import { compareStaffPdfNames, staffPdfSourceName, type StaffPdfBase, type StaffPdfLayoutView } from './staffPdf.js';
import { expandStaffPdfQuantities, resolveStaffPdfCsvModel, type StaffSheetField } from './staffPdfCsv.js';
import { UNCATEGORIZED_PDFS } from './staffPdfCategory.js';
import { readProductionCsv } from './workshopProduction.js';
import type { ManualWorksheetOrder } from './workshopManualOrders.js';
import { labelBarcode } from './staffLabelTracking.js';

export interface StaffWorkbookReport {
  name: string; createdAt: number; matched: number; unmatched: number;
  categories: { category: string; quantity: number }[];
}
export interface StaffWorkbookConversion {
  sourceId: string; workbookId: string; name: string; rows: string[][];
  models: Record<number, { baseId: string; layoutId: string }>;
  rejected: { index: number; id: string }[];
  report: StaffWorkbookReport;
}

/** Full identifier equality; punctuation, accents, case and name-option suffixes are significant. */
export const exactWorkbookSku = (name: string) => name.normalize('NFC').trim().replace(/\.pdf$/i, '');
export function exactWorkbookBaseMatcher(bases: StaffPdfBase[]) {
  const names = new Map<string, Map<string, StaffPdfBase>>();
  for (const base of bases) for (const name of [base.name, staffPdfSourceName(base)]) {
    const key = exactWorkbookSku(name); if (!key) continue;
    const candidates = names.get(key) ?? new Map<string, StaffPdfBase>();
    candidates.set(base.id, base); names.set(key, candidates);
  }
  return (sku: string) => {
    const choices = names.get(exactWorkbookSku(sku));
    return choices?.size === 1 ? choices.values().next().value as StaffPdfBase : undefined;
  };
}

export function convertStaffWorkbook(input: {
  rows: string[][]; columns: Record<StaffSheetField, number>; orderColumn: number; firstRow: number;
  name: string; workbookId: string; sheet: number; sourceId: string; bases: StaffPdfBase[]; layouts: StaffPdfLayoutView[]; now?: number;
}): StaffWorkbookConversion {
  const { columns, bases, layouts } = input, match = exactWorkbookBaseMatcher(bases);
  const expanded = expandStaffPdfQuantities(input.rows, columns.quantidade_itens, input.firstRow);
  const sourceId = input.sourceId;
  const optional = (['prazo_envio', 'quantidade_itens', 'origem'] as const).filter(key => columns[key] >= 0);
  const rows = [['pedido_plataforma', 'barcode', 'af_clean', 'nome', ...optional]];
  const models: StaffWorkbookConversion['models'] = {}, rejected: StaffWorkbookConversion['rejected'] = [];
  const categories = new Map<string, { category: string; quantity: number }>();
  const categoryOf = (base: StaffPdfBase) => (base.category || (base.source === 'catalog' ? 'Produtos' : UNCATEGORIZED_PDFS)).normalize('NFC').trim();
  for (const base of bases) { const category = categoryOf(base); categories.set(category.toLocaleLowerCase('pt-BR'), { category, quantity: 0 }); }
  const resolved = new Map<string, { baseId: string; layoutId: string }>();
  let position = 0;
  // Keep physical row/unit identities stable when converting the same workbook again.
  for (const [originalIndex, raw] of input.rows.entries()) {
    const quantity = columns.quantidade_itens < 0 ? 1 : Number((raw[columns.quantidade_itens]?.trim() || '1').replace(',', '.'));
    for (let unit = 0; unit < quantity; unit++) {
      const row = expanded[position++], index = rows.length;
      const sku = row[columns.modelo] ?? '', base = match(sku);
      rows.push([row[input.orderColumn] ?? '', row[columns.barcode] ?? '', sku, row[columns.nome] ?? '', ...optional.map(key => row[columns[key]] ?? '')]);
      if (!base) { rejected.push({ index, id: `${sourceId}:${input.firstRow + originalIndex}:${unit}` }); continue; }
      const identity = JSON.stringify([base.id, sku]);
      if (!resolved.has(identity)) resolved.set(identity, { baseId: base.id, layoutId: resolveStaffPdfCsvModel(sku, [base], layouts)?.layoutId ?? '' });
      models[index] = resolved.get(identity)!;
      categories.get(categoryOf(base).toLocaleLowerCase('pt-BR'))!.quantity++;
    }
  }
  return { sourceId, workbookId: input.workbookId, name: input.name + '.csv', rows, models, rejected,
    report: { name: input.name, createdAt: input.now ?? Date.now(), matched: expanded.length - rejected.length, unmatched: rejected.length,
      categories: [...categories.values()].sort((a, b) => compareStaffPdfNames(a.category, b.category)) } };
}

export const workbookReportDate = (timestamp: number) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(timestamp));
export function workbookManualRouting(conversion: StaffWorkbookConversion): ManualWorksheetOrder[] {
  const rows = conversion.rows.slice(1).map((row, index) => ({ row, index: index + 1 }));
  const headers = conversion.rows[0], manual = new Set(conversion.rejected.map(row => row.index));
  const rejectedCodes = new Set(rows.filter(row => manual.has(row.index)).map(({ row }) => labelBarcode(row[1] ?? '')));
  const parsed = readProductionCsv(rows, { reference: 0, template: 2, marketplace: headers.indexOf('origem'), deadline: headers.indexOf('prazo_envio') }, row => row[1] ?? '');
  return parsed.orders.map(order => ({ barcode: order.barcode, dueDay: order.dueDay, matched: !rejectedCodes.has(order.barcode), ...(order.marketplace ? { marketplace: order.marketplace } : {}) }));
}
