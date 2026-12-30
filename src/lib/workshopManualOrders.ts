export const MANUAL_ORDERS = '_workshopManualOrders';
import { labelBarcode } from './staffLabelTracking.js';
import type { LabelArchiveHeader, ImportedLabel, LabelCategoryDirectory } from './staffLabelImport.js';
import { compareStaffPdfNames, STAFF_PDF_MAX_PAGES } from './staffPdf.js';
import type { WorksheetOrder, WorksheetSelection, WorksheetRoute, WorksheetClearTarget, WorksheetClearResult } from './workshopWorksheet.js';
import { matchesDeadlineRange, type ManualDeadlineRange } from './manualDeadlineRange.js';
import type { StaffPdfMarketplace } from './staffPdfMarketplace.js';

/** The complete tracking code identifies the shipping label; SKU is never an order identifier. */
export interface ManualLabelLink { importId: string; revision: string; number: number; barcode: string; unitCount?: number }
/** Count physical units from the declaration, not distinct SKUs or rows. Never assume one. */
export function manualLabelUnitCount(label: Pick<ImportedLabel, 'products' | 'issue' | 'warning'>): number | null {
  if (label.issue || label.warning || !Array.isArray(label.products) || !label.products.length ||
    label.products.some(product => !Number.isSafeInteger(product.quantity) || product.quantity! < 1 || product.quantity! > 10000)) return null;
  return label.products.reduce((sum, product) => sum + product.quantity!, 0);
}
export function manualMinimumPages(unitCount: number): number {
  if (!Number.isSafeInteger(unitCount) || unitCount < 1) throw new Error('Quantidade da etiqueta indisponível. Releia a quantidade do PDF antes de editar.');
  const pages = unitCount * 2;
  if (pages > STAFF_PDF_MAX_PAGES) throw new Error(`Este pedido exige ${pages} páginas, acima do limite atual de ${STAFF_PDF_MAX_PAGES} páginas por trabalho. Não é possível gerar um pedido incompleto.`);
  return pages;
}
export function assertManualMinimumPages(unitCount: number, pageCount: number) {
  const minimum = manualMinimumPages(unitCount);
  if (!Number.isSafeInteger(pageCount) || pageCount < minimum)
    throw new Error(`Este pedido possui ${unitCount} unidade(s) e exige no mínimo ${minimum} páginas (capa e contracapa por unidade). Revise a edição antes de concluir.`);
}
export function manualLabelLink(value: unknown): ManualLabelLink {
  const input = value as ManualLabelLink;
  if (!input || !/^[a-f0-9]{64}$/.test(input.importId) || !/^[a-f0-9]{32}$/.test(input.revision) ||
    !Number.isSafeInteger(input.number) || input.number < 1 || input.number > 100000 ||
    typeof input.barcode !== 'string' || !input.barcode || labelBarcode(input.barcode) !== input.barcode)
    throw new Error('Vínculo da etiqueta inválido. Abra novamente o pedido manual.');
  if (input.unitCount !== undefined) manualMinimumPages(input.unitCount);
  return { importId: input.importId, revision: input.revision, number: input.number, barcode: input.barcode, ...(input.unitCount === undefined ? {} : { unitCount: input.unitCount }) };
}
export interface ManualLabelEntry { key: string; header: LabelArchiveHeader; label: ImportedLabel; title: string }
export interface ManualOrderStatus {
  marketplace?: StaffPdfMarketplace;
  /** Original worksheet identities, shown separately from the PDF declaration. */
  worksheetProducts?: { sku: string; variation?: string }[];
  route?: WorksheetRoute;
  /** Manual work eligible for the pending list, including an open manual batch. */
  manualPending?: boolean;
  inWorksheet: boolean; done: boolean; review?: boolean; inBatch?: boolean; dueDay: string | null;
  completedAt?: number; batchId?: string; documentId?: string; packedDay?: string | null; canMarkPacked?: boolean;
}
// matched is retained for older clients; every submitted row establishes worksheet membership.
export interface ManualWorksheetOrder { barcode: string; matched: boolean; dueDay: string | null; marketplace?: StaffPdfMarketplace }
export interface ImportDraftClearResult { removed: string[]; skipped: { barcode: string; reason: string }[] }
export interface ObservationManualWork { link: ManualLabelLink; unitTitles: string[]; marketplace?: StaffPdfMarketplace }
export interface StaffManualOrdersApi {
  clearImportDraft?(sourceId: string, preserve: string[], legacyOrders?: import('./workshopProduction.js').ProductionImportOrder[]): Promise<ImportDraftClearResult>;
  moveObservationToManual?(label: ManualLabelLink): Promise<ObservationManualWork>;
  mark?(label: ManualLabelLink, stage: 'done' | 'packed'): Promise<void>;
  markMany?(labels: ManualLabelLink[], stage: 'done' | 'packed'): Promise<{ barcode: string; error?: string }[]>;
  lookup(barcodes: string[]): Promise<Record<string, ManualOrderStatus>>;
  importSharedWorksheet?(sourceId: string, orders: WorksheetOrder[], progress?: (completed: number) => void): Promise<void>;
  watchPacked?(barcodes: string[], next: (packed: ReadonlySet<string>) => void, error: (error: Error) => void): () => void;
  watchWorksheetChanges?(refresh: (change?: { labels: boolean; library: boolean }) => void): () => void;
  listSharedWorksheet?(): Promise<WorksheetSelection[]>;
  clearSharedWorksheet?(orders: WorksheetClearTarget[]): Promise<WorksheetClearResult>;
  recordWorksheet(sourceId: string, orders: ManualWorksheetOrder[]): Promise<void>;
}
export function isManualPending(status: ManualOrderStatus): boolean {
  return !status.done && !status.packedDay && (status.manualPending ?? (status.route ? status.route === 'manual' : !status.inWorksheet && !status.inBatch));
}
export function manualOrderStage(entry: ManualLabelEntry, statuses: Record<string, ManualOrderStatus>, queued: ReadonlySet<string> = new Set()): 'todo' | 'done' | 'review' | 'unknown' | 'excluded' {
  const code = entry.label.tracking?.barcode;
  if (!code) return 'unknown';
  const status = statuses[code]; if (!status) return 'unknown';
  if (status.done) return 'done';
  if (!isManualPending(status)) return 'excluded';
  return status.inBatch || queued.has(code) || (status.manualPending === undefined && (status.review || status.inWorksheet)) ? 'review' : 'todo';
}
export const manualLabelKey = (importId: string, revision: string, number: number) => JSON.stringify([importId, revision, number]);
export function manualLabelEntries(imports: { header: LabelArchiveHeader; pages: ImportedLabel[] }[]): ManualLabelEntry[] {
  return imports.flatMap(({ header, pages }) => header.state !== 'ready' || header.closedAt ? [] : pages.filter(page => !page.excluded && Number.isSafeInteger(page.number)).map(label => ({
    key: manualLabelKey(header.id, header.revision, label.number!), header, label,
    title: label.products.map(p => [p.description || p.sku, p.variation].filter(Boolean).join(' · ')).join(' / ') || `Etiqueta ${label.number}`,
  }))).sort((a, b) => compareStaffPdfNames(a.title, b.title) || compareStaffPdfNames(a.label.tracking?.barcode ?? '', b.label.tracking?.barcode ?? '') || a.key.localeCompare(b.key));
}
export type ManualCategorySort = 'name-asc' | 'name-desc' | 'count-asc' | 'count-desc';
export type ManualCategoryFilter = ManualCategorySort | 'done' | 'todo' | 'packed';
export function manualCategories(directory: LabelCategoryDirectory, entries: ManualLabelEntry[], sort: ManualCategorySort, includeUncategorized = false) {
  const groups = directory.categories.map(category => ({ ...category, entries: entries.filter(entry => entry.label.products.some(product => directory.assignments[product.key] === category.id)) }));
  if (includeUncategorized) {
    const known = new Set(directory.categories.map(category => category.id));
    const unclassified = entries.filter(entry => !entry.label.products.some(product => known.has(directory.assignments[product.key])));
    if (unclassified.length) groups.push({ id: 'manual:uncategorized', name: 'Sem categoria', entries: unclassified });
  }
  const alphabetic = (a: typeof groups[number], b: typeof groups[number]) => compareStaffPdfNames(a.name, b.name);
  return groups.sort((a, b) => sort === 'count-asc' ? a.entries.length - b.entries.length || alphabetic(a, b)
    : sort === 'count-desc' ? b.entries.length - a.entries.length || alphabetic(a, b)
    : (sort === 'name-desc' ? -1 : 1) * alphabetic(a, b));
}
export function filteredManualCategories(directory: LabelCategoryDirectory, entries: ManualLabelEntry[], statuses: Record<string, ManualOrderStatus>, filter: ManualCategoryFilter, range: ManualDeadlineRange | null, queued: ReadonlySet<string> = new Set(), sort?: ManualCategorySort) {
  const visible = entries.filter(entry => {
    const stage = manualOrderStage(entry, statuses, queued);
    return (filter === 'packed' ? Boolean(statuses[entry.label.tracking?.barcode ?? '']?.packedDay) : filter === 'done' ? stage === 'done' : stage === 'todo' || stage === 'review') &&
      matchesDeadlineRange(statuses[entry.label.tracking?.barcode ?? '']?.dueDay, range);
  });
  return manualCategories(directory, visible, sort ?? (filter === 'done' || filter === 'todo' || filter === 'packed' ? 'name-asc' : filter), true);
}
export const manualSearchText = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
export type ManualLabelSort = 'name-asc' | 'deadline-asc' | 'deadline-desc';
export function filterManualLabels(entries: ManualLabelEntry[], deadlines: Record<string, string | null>, query: string, day: string, sort: ManualLabelSort, statuses: Record<string, ManualOrderStatus> = {}) {
  const deadline = (entry: ManualLabelEntry) => deadlines[entry.label.tracking?.barcode ?? ''] || null;
  return entries.filter(entry => (!day || deadline(entry) === day) && manualSearchText([entry.title, entry.label.tracking?.barcode, ...entry.label.products.flatMap(p => [p.sku, p.variation]), ...(statuses[entry.label.tracking?.barcode ?? '']?.worksheetProducts ?? []).flatMap(p => [p.sku, p.variation])].join(' ')).includes(manualSearchText(query)))
    .sort((a, b) => {
      if (sort !== 'name-asc') {
        const left = deadline(a), right = deadline(b);
        if (!left || !right) { if (left !== right) return left ? -1 : 1; }
        else { const difference = left.localeCompare(right) * (sort === 'deadline-desc' ? -1 : 1); if (difference) return difference; }
      }
      return compareStaffPdfNames(a.title, b.title) || compareStaffPdfNames(a.label.tracking?.barcode ?? '', b.label.tracking?.barcode ?? '') || a.key.localeCompare(b.key);
    });
}
