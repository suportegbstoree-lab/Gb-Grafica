import AdminHelp from './AdminHelp';
import React from "react";
import { staffTrackingBarcode } from "../lib/staffPdfBarcode";
import type { StaffPdfLibrary } from "../services/staffPdfService";
import {
  decodeStaffPdfCsv,
  createStaffSkuMatcher,
  staffPdfBarcodeColumn,
  staffSheetColumn,
  defaultStaffPdfCsvColumns,
  expandStaffPdfQuantities,
  formatStaffPdfPersonName,
  isStaffPdfFiscalOriginHeader,
  readStaffPdfCsv,
  resolveStaffPdfCsvModel,
  staffPdfNameColumn,
  staffPdfDeadlineColumn,
  staffPdfObservationColumn,
  staffPdfBuyerNoteColumn,
  staffPdfMarketplaceColumn,
  staffPdfDeadline,
  staffPdfQuantityColumn,
} from "../lib/staffPdfCsv";
import {
  STAFF_PDF_MARKETPLACE_LABELS,
  staffPdfMarketplace,
  type StaffPdfMarketplace,
} from "../lib/staffPdfMarketplace";
import { excelColumn, selectedColumnsCsv } from "../lib/spreadsheetCsv";
import { downloadPersonalization } from "../services/personalizationExport";
import { layoutFont } from "../lib/staffPdf";
import type { PersonalizationFont } from "../lib/textCustomization";
import StaffPdfObservations from "./StaffPdfObservations";
import StaffPdfImportTable from "./StaffPdfImportTable";
import StaffPdfMarketplaceSelect from "./StaffPdfMarketplaceSelect";
import StaffSpreadsheetCsv, { type StaffWorkbookDraft } from "./StaffSpreadsheetCsv";
import StaffSpreadsheetPicker from "./StaffSpreadsheetPicker";
import StaffPdfWorkbookReport from './StaffPdfWorkbookReport';
import { restoreWorkbookRows, workbookManualRouting, type StaffWorkbookConversion, type StaffWorkbookReport } from '../lib/staffWorkbookConversion';
import ConfirmDialog from "./ConfirmDialog";
import type { ObservationManualWork, StaffManualOrdersApi } from '../lib/workshopManualOrders';
import { useStaffPdfDraft } from "../services/staffPdfLocalState";
import type { LabelCategoryApi } from "../lib/staffLabelImport";
import { labelBarcode, type LabelMatches, type LabelOrderMatch } from "../lib/staffLabelTracking";
import { useStaffLabelMatches } from "../services/useStaffLabelMatches";
import StaffLabelMatchStatus from "./StaffLabelMatchStatus";
import { worksheetReview, worksheetUnitIdentity, type WorksheetSelection } from "../lib/workshopWorksheet";
import { readProductionCsv, type ProductionUnit, type WorkshopProductionApi } from '../lib/workshopProduction';

export interface StaffPdfCsvOrder {
  baseId: string;
  layoutId: string;
  text: string;
  barcode: string;
  marketplace?: StaffPdfMarketplace;
  csvRow: {
    production?: ProductionUnit;
    sharedWorksheet?: true;
    labelMatch?: LabelOrderMatch;
    sourceId: string;
    index: number;
    textColumn?: number;
    textIsName?: boolean;
    observation?: string;
    marketplacePending?: true;
    textWarnings?: { blank: string; filled: string };
  };
  csvWarning: string;
}
export interface StaffPdfCsvImportHandle {
  marketplaceReady: boolean;
  reviewWorksheet(orders: WorksheetSelection[], days: string[], name: string, excluded: ReadonlySet<string>, confirmReplace: () => Promise<boolean>): Promise<boolean>;
  readMarketplace(row: StaffPdfCsvOrder["csvRow"]): { channel?: StaffPdfMarketplace; invalid?: true } | undefined;
  updateMarketplace(row: StaffPdfCsvOrder["csvRow"], channel: StaffPdfMarketplace): Promise<void>;
  updateText(row: StaffPdfCsvOrder["csvRow"], text: string): void;
  isNameColumn(row: StaffPdfCsvOrder["csvRow"]): boolean;
}
export interface StaffPdfCsvNamePaste {
  column: number;
  text: string;
  mappedTextColumn: number;
  textWarnings: (
    column: number,
  ) => NonNullable<StaffPdfCsvOrder["csvRow"]["textWarnings"]>;
}
const input = "ui-field min-w-0 w-full border border-gray-700 bg-black";
interface ObservedOrder {
  sharedWorksheet?: true;
  production?: ProductionUnit;
  id: string;
  sourceId: string;
  sourceName: string;
  separator?: string;
  index: number;
  headers: string[];
  columns: ReturnType<typeof defaultStaffPdfCsvColumns>;
  barcodeColumn: number;
  quantityColumn: number;
  cells: string[];
  note: string;
  model?: { baseId: string; layoutId: string };
  manualSent?: true;
}
const observationHeader = "observacoes";

interface CsvDraft {
  workbookReport?: StaffWorkbookReport;
  barcodeColumn?: number;
  labelMatches?: LabelMatches;
  labelCheckedAt?: number;
  labelIncomplete?: true;
  observations?: ObservedOrder[];
  source?: {
    sharedWorksheet?: true;
    productionUnits?: Record<number, ProductionUnit>;
    id: string;
    name: string;
    rows: (string[] | null)[];
    width: number;
    separator: string;
    quantityColumn?: number;
    ignoredColumns?: number[];
    workbookId?: string;
    manualRows?: { index: number; row: string[] }[];
  };
  hasHeader: boolean;
  marketplaceOverride?: number;
  columns: ReturnType<typeof defaultStaffPdfCsvColumns>;
  overrides: Record<number, { baseId: string; layoutId: string }>;
  codes: Record<number, string>;
  added: number[];
}
const emptyDraft: CsvDraft = {
  hasHeader: true,
  columns: { text: -1, template: -1, reference: -1, marketplace: -1 },
  overrides: {},
  codes: {},
  added: [],
};

function blankWarning(fields: string[]) {
  const shown = fields.slice(0, 8).map((header) => header.slice(0, 80));
  return (
    shown.join(", ") +
    (fields.length > shown.length
      ? ` e mais ${fields.length - shown.length} coluna(s)`
      : "")
  );
}

function formatNameCell(cells: string[], column: number) {
  const value = cells[column];
  if (!value) return cells;
  const formatted = formatStaffPdfPersonName(value);
  if (formatted === value) return cells;
  const updated = [...cells];
  updated[column] = formatted;
  return updated;
}

export default function StaffPdfCsvImport({
  ref,
  data,
  fonts,
  busy,
  visible,
  observationsVisible,
  fallback,
  onAdd,
  onReviewQueue,
  onFreeEdit,
  onReviseRow,
  onDeleteRows,
  onMarketplace,
  reviewRequest,
  storageOwner,
  queuedRows,
  lockedOrigins,
  labels,
  production,
  manualOrders,
  queuedBarcodes = [],
  onLabelMatches,
  hideWorkbook = false,
  sharedOrders = [], sharedLoading = false, sharedError = "",
}: {
  hideWorkbook?: boolean;
  sharedOrders?: WorksheetSelection[]; sharedLoading?: boolean; sharedError?: string;
  ref?: React.Ref<StaffPdfCsvImportHandle>;
  data: StaffPdfLibrary;
  fonts: PersonalizationFont[];
  busy: boolean;
  visible: boolean;
  observationsVisible: boolean;
  fallback: { baseId: string; layoutId: string };
  onAdd: (orders: StaffPdfCsvOrder[]) => Promise<void>;
  onReviewQueue: () => void;
  onFreeEdit?: (work: ObservationManualWork, title: string, notes: string[], onQueued: () => Promise<void>) => Promise<void>;
  onReviseRow: (
    row: StaffPdfCsvOrder["csvRow"],
    replacement?: StaffPdfCsvOrder,
    pastedName?: StaffPdfCsvNamePaste,
  ) => Promise<boolean>;
  onDeleteRows: (rows: StaffPdfCsvOrder["csvRow"][]) => Promise<void>;
  onMarketplace: (row: StaffPdfCsvOrder["csvRow"], marketplace: StaffPdfMarketplace) => Promise<void>;
  reviewRequest: number;
  storageOwner?: string;
  queuedRows: ReadonlySet<string>;
  lockedOrigins: ReadonlySet<string>;
  labels?: LabelCategoryApi;
  production?: WorkshopProductionApi;
  manualOrders?: StaffManualOrdersApi;
  queuedBarcodes?: string[];
  onLabelMatches?: (matches:LabelMatches,checkedAt:number,incomplete:boolean)=>Promise<void>;
}) {
  const csv = useStaffPdfDraft(storageOwner, "csv", emptyDraft);
  const workbook = useStaffPdfDraft<StaffWorkbookDraft | null>(storageOwner, "workbook", null);
  const { source, hasHeader, columns, overrides, codes } = csv.value;
  const storedObservations = csv.value.observations ?? [];
  const observationCode = (order: ObservedOrder) => labelBarcode(order.production?.barcode || order.cells[order.barcodeColumn] || "");
  const observationCodes = JSON.stringify([...new Set(storedObservations.map(observationCode).filter(Boolean))].sort());
  const [packedObservations, setPackedObservations] = React.useState<ReadonlySet<string>>(new Set());
  const [observationError, setObservationError] = React.useState("");
  React.useEffect(() => {
    if (!manualOrders || !csv.ready || !(visible || observationsVisible)) return;
    const codes: string[] = JSON.parse(observationCodes);
    if (!codes.length) return;
    let live = true;
    const publish = (packed: ReadonlySet<string>) => { if (live) { setPackedObservations(packed); setObservationError(""); } };
    const failed = (error: Error) => { if (live) setObservationError(error.message); };
    if (manualOrders.watchPacked) {
      const stop = manualOrders.watchPacked(codes, publish, failed);
      return () => { live = false; stop(); };
    }
    let generation = 0;
    const refresh = () => {
      const current = ++generation;
      void manualOrders.lookup(codes).then(statuses => { if (current === generation) publish(new Set(codes.filter(code => statuses[code]?.packedDay))); }, failed);
    };
    refresh();
    const stop = manualOrders.watchWorksheetChanges?.(refresh);
    window.addEventListener("gb:manual-orders-updated", refresh);
    return () => { live = false; stop?.(); window.removeEventListener("gb:manual-orders-updated", refresh); };
  }, [manualOrders, csv.ready, visible, observationsVisible, observationCodes]);
  // Preserve notes in the draft for audit/undo; the active observation list and exports exclude packed orders.
  const observations = storedObservations.filter(order => !order.manualSent && !packedObservations.has(observationCode(order)));
  const [observedEditor, setObservedEditor] = React.useState<{ id: string; edit: boolean }>();
  const observed = observations.find(order => order.id === observedEditor?.id);
  React.useEffect(() => {
    if (observedEditor && storedObservations.some(order => order.id === observedEditor.id && packedObservations.has(observationCode(order)))) setObservedEditor(undefined);
  }, [observedEditor, packedObservations, observationCodes]);
  const observationColumn = observed ? staffPdfObservationColumn(observed.headers) : -1;
  const noteColumn = observationColumn >= 0 ? observationColumn : observed?.headers.length ?? 0;
  const [table, setTable] = React.useState(false),
    [page, setPage] = React.useState(0),
    [message, setMessage] = React.useState(""),
    [error, setError] = React.useState(""),
    [reading, setReading] = React.useState(false);
  const lastReview = React.useRef(0);
  React.useEffect(() => {
    if (reviewRequest !== lastReview.current && source) {
      lastReview.current = reviewRequest;
      setTable(true);
    }
  }, [reviewRequest, source]);
  const [routingError, setRoutingError] = React.useState('');
  const failedRouting = React.useRef<{ sourceId: string; orders: Parameters<StaffManualOrdersApi['recordWorksheet']>[1] } | undefined>(undefined);
  const discardedSources = React.useRef(new Set<string>()), productionWrites = React.useRef<Promise<void>>(Promise.resolve());
  const routingWrites = React.useRef<Promise<void>>(Promise.resolve()), routingLive = React.useRef(true);
  React.useEffect(() => { routingLive.current = true; return () => { routingLive.current = false; }; }, []);
  function saveRouting(sourceId: string, orders: Parameters<StaffManualOrdersApi['recordWorksheet']>[1]) {
    const write = routingWrites.current.catch(() => {}).then(async () => { if (!discardedSources.current.has(sourceId)) await manualOrders?.recordWorksheet(sourceId, orders); });
    routingWrites.current = write;
    return write.then(() => { failedRouting.current = undefined; window.dispatchEvent(new Event('gb:manual-orders-updated')); }, error => { failedRouting.current = { sourceId, orders }; throw error; });
  }
  function retryRouting() {
    const failed = failedRouting.current;
    if (!failed) return;
    setRoutingError('');
    void saveRouting(failed.sourceId, failed.orders).catch(error => { if (routingLive.current) setRoutingError(error.message || 'Não foi possível atualizar a separação das etiquetas.'); });
  }
  const block = busy || reading || !csv.ready || !workbook.ready;
  const resolveModel = React.useMemo(() => {
    const models = new Map<string, ReturnType<typeof resolveStaffPdfCsvModel>>(), cleanSku = createStaffSkuMatcher(data.layouts);
    return (name: string) => {
      if (!models.has(name)) {
        models.set(name, resolveStaffPdfCsvModel(name, data.bases, data.layouts) ?? resolveStaffPdfCsvModel(cleanSku(name), data.bases, data.layouts));
      }
      return models.get(name);
    };
  }, [data.bases, data.layouts, source?.id]);
  async function reviewWorksheet(orders: WorksheetSelection[], days: string[], name: string, excluded: ReadonlySet<string>, confirmReplace: () => Promise<boolean>) {
    if (block) throw new Error("Aguarde a recuperação da revisão CSV.");
    const skip = new Set(excluded);
    for (const order of storedObservations) if (order.production) skip.add(worksheetUnitIdentity(order.production.barcode, order.production.unitKey));
    const { rows, units, models } = worksheetReview(orders, days, skip);
    if (rows.length < 2) throw new Error("Nenhum pedido pendente para revisão nos prazos selecionados.");
    // A review is a local draft, not a new import into production. Never replace
    // unfinished edits silently; the shared worksheet and the queue remain intact.
    if (source && pending.length && !await confirmReplace())
      return false;
    const headers = rows[0];
    await csv.save(current => ({
      ...emptyDraft, observations: current.observations, workbookReport: current.workbookReport,
      hasHeader: true, columns: defaultStaffPdfCsvColumns(headers), overrides: models,
      source: { id: crypto.randomUUID(), name, rows, width: headers.length, separator: ",",
        quantityColumn: staffPdfQuantityColumn(headers), sharedWorksheet: true, productionUnits: units },
    }));
    setPage(0); setMessage(`${rows.length - 1} unidade(s) dos prazos selecionados encaminhada(s) para revisão.`); setError("");
    setTable(true);
    return true;
  }
  async function useCsv(input: string, name: string, separator?: string, workbookId?: string) {
    const parsed = readStaffPdfCsv(input, separator);
    const [header, ...records] = parsed.rows;
    const columns = defaultStaffPdfCsvColumns(header);
    const quantityColumn = staffPdfQuantityColumn(header);
    const rows = [header, ...expandStaffPdfQuantities(records, quantityColumn)];
    const source = {
      id: crypto.randomUUID(),
      name,
      rows,
      width: Math.max(...rows.map((row) => row.length)),
      separator: parsed.separator,
      quantityColumn,
      workbookId,
    };
    await csv.save((current) => ({
      ...emptyDraft, source, columns, observations: current.observations, workbookReport: current.workbookReport,
      hasHeader: quantityColumn >= 0 || Object.values(columns).some((value) => value >= 0),
    }));
    setPage(0);
    setMessage("");
    setError("");
  }
  async function useWorkbook(conversion: StaffWorkbookConversion, review: boolean) {
    if ([...queuedRows, ...lockedOrigins].some(key => key.startsWith(conversion.sourceId + ':')) || source?.id === conversion.sourceId && csv.value.added.length)
      throw new Error('Este XLSX já possui pedidos enviados à fila. Revise a importação atual para evitar duplicar os pedidos.');
    const headers = conversion.rows[0], columns = defaultStaffPdfCsvColumns(headers), barcodeColumn = staffPdfBarcodeColumn(headers), quantityColumn = staffPdfQuantityColumn(headers);
    await csv.save(current => {
      if (!review) return { ...current, workbookReport: conversion.report };
      return { ...emptyDraft, hasHeader: true, observations: current.observations, workbookReport: conversion.report, columns, overrides: conversion.models,
        source: { id: conversion.sourceId, name: conversion.name, separator: ',', quantityColumn, workbookId: conversion.workbookId,
          width: headers.length, rows: conversion.rows.map(row => [...row]) } };
    });
    if (!review && manualOrders) {
      setRoutingError('');
      void saveRouting(conversion.sourceId, workbookManualRouting(conversion)).catch(error => { if (routingLive.current) setRoutingError(error.message || 'Não foi possível atualizar a separação das etiquetas.'); });
    }
    if (review) { setPage(0); setTable(false); }
    setMessage(`${conversion.rows.length - 1} unidade(s) convertida(s). Todas as linhas foram mantidas no CSV para revisão.`);
    setError('');
  }
  React.useEffect(() => {
    if (!csv.ready || !source?.workbookId || !source.manualRows?.length) return;
    void csv.save(current => {
      if (current.source?.id !== source.id) return current;
      const observed = new Set((current.observations ?? []).filter(row => row.sourceId === source.id).map(row => row.index));
      return { ...current, source: restoreWorkbookRows(current.source, observed) };
    });
  }, [csv.ready, source?.id, source?.manualRows]);
  const headerIndex = source?.rows.findIndex((row) => row !== null) ?? -1;
  const quantityColumn = hasHeader ? source?.quantityColumn ?? -1 : -1;
  const headers = source
    ? Array.from(
        { length: source.width },
        (_, index) =>
          (hasHeader && source.rows[headerIndex]?.[index]?.trim()) ||
          `Coluna ${excelColumn(index)}`,
      )
    : [];
  const nameColumn = staffPdfNameColumn(headers);
  const marketplaceColumn = csv.value.marketplaceOverride ?? staffPdfMarketplaceColumn(headers, columns.marketplace);
  function rowLink(index: number): StaffPdfCsvOrder["csvRow"] {
    return { sourceId: source!.id, index, ...(source?.sharedWorksheet && source.productionUnits?.[index]
      ? { sharedWorksheet: true as const, production: source.productionUnits[index] } : {}) };
  }
  function rowKey(index: number) {
    const row = rowLink(index);
    return row.sharedWorksheet && row.production ? worksheetUnitIdentity(row.production.barcode, row.production.unitKey) : row.sourceId + ":" + index;
  }
  function updateMarketplace({ sourceId, index, sharedWorksheet, production }: StaffPdfCsvOrder["csvRow"], channel: StaffPdfMarketplace) {
    return csv.save(current => {
      const active = current.source;
      const row = active?.rows[index];
      if (active?.id !== sourceId || !row || Boolean(active.sharedWorksheet) !== Boolean(sharedWorksheet) ||
          (sharedWorksheet && (!production || active.productionUnits?.[index]?.unitKey !== production.unitKey || active.productionUnits?.[index]?.barcode !== production.barcode)) ||
          (hasHeader && index === headerIndex) || lockedOrigins.has(rowKey(index))) return current;

      const mapped = marketplaceColumn >= 0 && !isStaffPdfFiscalOriginHeader(headers[marketplaceColumn] ?? "")
        ? marketplaceColumn
        : staffPdfMarketplaceColumn(headers);
      const column = mapped >= 0 ? mapped : active.width;
      const rows = [...active.rows];
      if (mapped < 0 && hasHeader) {
        const header = [...(rows[headerIndex] ?? [])];
        header[column] = "origem";
        rows[headerIndex] = header;
      }
      const cells = [...row];
      cells[column] = STAFF_PDF_MARKETPLACE_LABELS[channel];
      rows[index] = cells;
      return {
        ...current,
        marketplaceOverride: column,
        source: { ...active, rows, width: Math.max(active.width, column + 1) },
      };
    });
  }
  async function chooseMarketplace(row: StaffPdfCsvOrder["csvRow"], channel: StaffPdfMarketplace) {
    try {
      await updateMarketplace(row, channel);
      if (queuedRows.has(rowKey(row.index))) await onMarketplace(row, channel);
    } catch (failure) {
      setError((failure as Error).message);
    }
  }
  React.useImperativeHandle(ref, () => ({
    marketplaceReady: csv.ready,
    reviewWorksheet,
    readMarketplace({ sourceId, index }) {
      if (source?.id !== sourceId || (hasHeader && index === headerIndex)) return;
      const cells = source.rows[index];
      if (!cells) return;
      if (marketplaceColumn < 0) return csv.value.marketplaceOverride === -1 ? {} : undefined;
      const channel = staffPdfMarketplace(cells[marketplaceColumn] ?? "");
      return channel ? { channel } : { invalid: true };
    },
    updateMarketplace,
    isNameColumn: (row) => nameColumn >= 0 && row.sourceId === source?.id && row.textColumn === nameColumn,
    updateText({ sourceId, index, textColumn, sharedWorksheet, production }, text) {
      if (textColumn === undefined) return;
      void csv.save((current) => {
        const source = current.source;
        const row = source?.rows[index];
        if (source?.id !== sourceId || !row || textColumn >= source.width ||
            Boolean(source.sharedWorksheet) !== Boolean(sharedWorksheet) ||
            (sharedWorksheet && (!production || source.productionUnits?.[index]?.unitKey !== production.unitKey || source.productionUnits?.[index]?.barcode !== production.barcode)))
          return current;
        const cells = [...row];
        cells[textColumn] = text;
        const rows = [...source.rows];
        rows[index] = cells;
        return { ...current, source: { ...source, rows } };
      });
    },
  }));
  React.useEffect(() => {
    if (!source?.ignoredColumns || !hasHeader) return;
    void csv.save((current) => {
      if (current.source?.id !== source.id || !current.source.ignoredColumns) return current;
      const { ignoredColumns, ...restored } = current.source;
      const header = restored.rows[headerIndex] || [];
      const model = header.findIndex((cell) => cell.trim().toLowerCase() === "modelo");
      // Older XLSX drafts kept their SKU in modelo while af_clean was blank.
      if (restored.workbookId && model >= 0 && ignoredColumns.length) {
        restored.rows = restored.rows.map((row, index) => {
          if (!row || index === headerIndex || !row[model]) return row;
          const cells = [...row];
          for (const column of ignoredColumns) cells[column] ||= row[model];
          return cells;
        });
      }
      return { ...current, source: restored };
    });
  }, [source, hasHeader, headerIndex]);
  const sharedRows = React.useMemo(() => {
    const map = new Map<string, { version: number; model?: WorksheetSelection['items'][number]; template: string; reason?: string }>();
    for (const order of sharedOrders) {
      if (order.route !== 'automatic') continue;
      const recipes = new Map(order.items.map(item => [item.unitKey, item]));
      for (const item of order.items) {
        const model = recipes.get(item.unitKey);
        map.set(worksheetUnitIdentity(order.barcode, item.unitKey), { version: order.version, model, template: model?.modelName || item.variation?.trim() || item.sku, reason: "resolutionIssue" in item ? item.resolutionIssue as string | undefined : undefined });
      }
    }
    return map;
  }, [sharedOrders]);
  function sharedModel(index: number) {
    const unit = source?.productionUnits?.[index];
    if (!unit) return;
    const row = sharedRows.get(worksheetUnitIdentity(unit.barcode, unit.unitKey));
    if (row?.version === unit.worksheetVersion) return row;
  }
  const effectiveOverrides = source?.sharedWorksheet ? Object.fromEntries(Object.keys(source.productionUnits ?? {}).flatMap(key => {
    const model = sharedModel(Number(key))?.model;
    return model ? [[key, { baseId: model.baseId, layoutId: model.layoutId }]] : [];
  })) : overrides;
  const imported = React.useMemo(() =>
    source?.rows.flatMap((row, index) =>
      row && !(hasHeader && index === headerIndex) && (!source.sharedWorksheet || !!sharedModel(index)?.model)
        ? [{ row: formatNameCell(source.sharedWorksheet && sharedModel(index) && columns.template >= 0
          ? row.map((cell, column) => column === columns.template ? sharedModel(index)!.template : cell) : row, nameColumn), index }]
        : [],
    ) ?? [], [source, hasHeader, headerIndex, nameColumn, sharedRows, columns.template]);
  const origins = React.useMemo(() => {
    if (marketplaceColumn < 0) return;
    const counts = { tiktok: 0, shopee: 0, unknown: 0 };
    for (const { row } of imported) {
      const channel = staffPdfMarketplace(row[marketplaceColumn] ?? "");
      counts[channel ?? "unknown"]++;
    }
    return counts;
  }, [imported, marketplaceColumn]);
  const added = new Set(csv.value.added);
  const pending = imported.filter(({ index }) =>
    !added.has(index) && !queuedRows.has(rowKey(index)) && !lockedOrigins.has(rowKey(index)),
  );
  const transferred = imported.length > 0 && pending.length === 0;
  const handedOffWorkbook = !busy && transferred && source?.workbookId;
  React.useEffect(() => {
    if (handedOffWorkbook && workbook.value?.id === handedOffWorkbook) {
      void workbook.save((current) => current?.id === handedOffWorkbook ? null : current);
    }
  }, [handedOffWorkbook, workbook.value?.id]);
  const barcodeIndex = csv.value.barcodeColumn ?? (hasHeader ? staffPdfBarcodeColumn(headers) : -1);
  const getBarcode = (row: string[], index: number) =>
    (codes[index] ?? row[barcodeIndex] ?? "").trim();
  const productionData = React.useMemo(() => source?.sharedWorksheet
    ? { orders: [], units: source.productionUnits ?? {}, missingBarcode: 0, missingDeadline: 0 }
    : readProductionCsv([
    ...imported,
    ...(source?.manualRows ?? []),
    ...storedObservations.filter(order => order.sourceId === source?.id).map(order => ({ index: order.index, row: order.cells })),
  ].sort((a, b) => a.index - b.index), {
    reference: columns.reference, template: columns.template, marketplace: marketplaceColumn,
    deadline: staffPdfDeadlineColumn(headers), buyerNote: staffPdfBuyerNoteColumn(headers),
  }, getBarcode, source?.productionUnits), [source, imported, columns, marketplaceColumn, barcodeIndex, codes, storedObservations]);
  const productionSignature = JSON.stringify(productionData.orders);
  const worksheetRouting = React.useMemo(() => productionData.orders.map(order => ({
    barcode: order.barcode, dueDay: order.dueDay, matched: true,
    ...(order.marketplace ? { marketplace: order.marketplace } : {}),
  })), [productionSignature]);
  const routingSignature = JSON.stringify(worksheetRouting);
  React.useEffect(() => {
    if (!source || source.sharedWorksheet || discardedSources.current.has(source.id) || !csv.ready || !manualOrders || !worksheetRouting.length) return;
    let live = true; setRoutingError('');
    const timer = setTimeout(() => {
      void saveRouting(source.id, worksheetRouting).catch(error => { if (live) setRoutingError(error.message || 'Não foi possível atualizar a separação das etiquetas.'); });
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [manualOrders, source?.id, csv.ready, routingSignature]);

  const [productionStatus, setProductionStatus] = React.useState(''), [productionError, setProductionError] = React.useState('');
  const [productionRetry, setProductionRetry] = React.useState(0);
  React.useEffect(() => {
    if (!source || source.sharedWorksheet || !csv.ready || !production) return;
    if (JSON.stringify(source.productionUnits ?? {}) !== JSON.stringify(productionData.units))
      void csv.save(current => current.source?.id === source.id ? {
        ...current, source: { ...current.source, productionUnits: productionData.units },
      } : current);
  }, [production, source, csv.ready, productionSignature]);
  React.useEffect(() => {
    if (!source || source.sharedWorksheet || discardedSources.current.has(source.id) || !csv.ready || !production || !productionData.orders.length) return;
    let live = true;
    setProductionError(''); setProductionStatus('Sincronizando pedidos com o painel de produção…');
    const timer = setTimeout(() => {
      const write = productionWrites.current.catch(() => {}).then(async () => {
        if (!discardedSources.current.has(source.id)) await production.importOrders(productionData.orders, source.id);
      });
      productionWrites.current = write;
      void write.then(() => {
        if (live) setProductionStatus(`${productionData.orders.length} pedido(s) sincronizado(s) com o painel de produção.`);
      }).catch(failure => {
        if (live) { setProductionStatus(''); setProductionError(failure.message || 'Não foi possível sincronizar a produção.'); }
      });
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [production, source?.id, csv.ready, productionSignature, productionRetry]);
  React.useEffect(() => {
    const retry = () => setProductionRetry(value => value + 1);
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, []);
  const workbookCodes=React.useMemo(()=>{
    const draft=workbook.value,sheet=draft?.book.sheets[draft.sheet];
    if(!draft || !sheet) return [];
    const column=staffSheetColumn(draft.mapping.barcode??"",sheet.columns,sheet.rows[0]??[]);
    return column<0?[]:sheet.rows.slice(Math.max(0,draft.start-1)).map(row=>row[column]??"");
  },[workbook.value]);
  const matching = useStaffLabelMatches(labels,JSON.stringify([source?.id,workbook.value?.id]),[
    ...imported.map(({row,index})=>getBarcode(row,index)),
    ...workbookCodes,
    ...observations.map(order=>order.cells[order.barcodeColumn]??""),
    ...queuedBarcodes,
  ],csv.ready && workbook.ready && !source?.sharedWorksheet && (visible || observationsVisible),async (matches,checkedAt,incomplete)=>{
    await csv.save(current=>({...current,labelMatches:matches,labelCheckedAt:checkedAt,labelIncomplete:incomplete?true:undefined}));
    await onLabelMatches?.(matches,checkedAt,incomplete);
  });
  function labelMatch(barcode:string):LabelOrderMatch|undefined {
    const code=labelBarcode(barcode);
    if (source?.sharedWorksheet) {
      const order = sharedOrders.find(order => order.barcode === code);
      if (order) return { barcode: code, labels: order.labelMatches ?? [], checkedAt: 1 };
      return;
    }
    const found=csv.value.labelMatches?.[code];
    return code && found && csv.value.labelCheckedAt
      ? {barcode:code,labels:found,checkedAt:csv.value.labelCheckedAt,...(csv.value.labelIncomplete?{incomplete:true}:{})}:undefined;
  }
  const lastPage = Math.max(0, Math.ceil(pending.length / 50) - 1);
  const pageIndex = Math.min(page, lastPage);
  function rowWarnings(row: string[], barcode: string, textColumn: number) {
    const missingFields = (blankText: boolean) =>
      headers.filter(
        (_, column) => column !== marketplaceColumn && (!source?.sharedWorksheet || column !== staffPdfBuyerNoteColumn(headers)) && (
          column === textColumn ? blankText : !(column === barcodeIndex ? barcode : row[column]?.trim())
        ),
      );
    return {
      blank: blankWarning(missingFields(true)),
      filled: blankWarning(missingFields(false)),
    };
  }
  function inspectRow(
    row: string[],
    index: number,
    barcode: string,
    override?: { baseId: string; layoutId: string },
  ) {
    const text = (row[columns.text] || "").replace(/\r\n?/g, "\n").trim();
    const template = row[columns.template]?.trim() || "";
    const model =
      source?.sharedWorksheet ? override : override ??
      (template
        ? resolveModel(template)
        : fallback);
    const base = data.bases.find((base) => base.id === model?.baseId);
    const mold = data.layouts.find((mold) => mold.id === model?.layoutId);
    const reference = row[columns.reference]?.trim() || String(index + 1);
    const textWarnings = rowWarnings(row, barcode, columns.text);
    const origin = row[marketplaceColumn]?.trim() ?? "";
    const marketplace = staffPdfMarketplace(origin);
    return {
      origin,
      marketplace,
      index,
      template,
      reference,
      baseId: base?.id || "",
      layoutId: mold?.id || "",
      text,
      barcode,
      csvRow: {
        production: productionData.units[index],
        labelMatch:labelMatch(barcode),
        ...rowLink(index),
        textColumn: columns.text,
        ...(nameColumn >= 0 && columns.text === nameColumn ? { textIsName: true } : {}),
        ...(marketplaceColumn >= 0 && !marketplace ? { marketplacePending: true as const } : {}),
        textWarnings,
      },
      csvWarning: textWarnings[text ? "filled" : "blank"],
      missingFont:
        mold?.layout.font_name && !layoutFont(mold.layout, fonts)
          ? mold.layout.font_name
          : "",
      issue:
        source?.sharedWorksheet && (!model || !source.productionUnits?.[index])
          ? sharedLoading ? "Aguardando classificação…"
            : sharedError ? "Consulta de vínculos indisponível."
            : sharedModel(index)?.reason || "Pedido indisponível ou atualizado. Confira os prazos em Fazer planilha."
          : columns.text < 0
          ? "Escolha a coluna de texto."
          : text.length > 500
            ? "O texto excede 500 caracteres."
            : !base || !mold
              ? "Confira a base e o molde."
              : barcode && !staffTrackingBarcode(barcode)
                ? "Informe um número de rastreio válido."
                : "",
    };
  }
  const preview = pending
    .slice(pageIndex * 50, (pageIndex + 1) * 50)
    .map(({ row, index }) =>
      inspectRow(row, index, getBarcode(row, index), effectiveOverrides[index]),
    );
  async function addOrders() {
    setError("");
    let models = effectiveOverrides;
    if (source?.sharedWorksheet) {
      if (sharedLoading || sharedError || !manualOrders?.listSharedWorksheet) return false;
      try {
        const latest = await manualOrders.listSharedWorksheet();
        const byUnit = new Map(latest.filter(order => order.route === 'automatic').flatMap(order => order.items.map(item =>
          [worksheetUnitIdentity(order.barcode, item.unitKey), { ...item, version: order.version }] as const)));
        models = Object.fromEntries(Object.entries<ProductionUnit>(source.productionUnits ?? {}).flatMap(([index, unit]) => {
          const model = byUnit.get(worksheetUnitIdentity(unit.barcode, unit.unitKey));
          return model && model.version === unit.worksheetVersion ? [[index, { baseId: model.baseId, layoutId: model.layoutId }]] : [];
        }));
      } catch (error) { setError((error as Error).message); return false; }
    }
    const orders = pending
      .map(({ row, index }) => inspectRow(row, index, getBarcode(row, index), models[index]))
      .filter((row) => !row.issue);
    if (!orders.length) {
      setError("Revise os pedidos pendentes antes de adicionar à fila.");
      return false;
    }
    try {
      await onAdd(orders);
      await csv.save((current) => ({
        ...current,
        added: [...new Set([...current.added, ...orders.map((row) => row.index)])],
      }));
      setMessage(`${orders.length} pedido(s) adicionado(s) à fila principal.`);
      return true;
    } catch (error) {
      setError((error as Error).message);
      return false;
    }
  }
  async function deleteRows(indices: number[]) {
    if (!source || block) throw new Error("Aguarde a operação atual.");
    const selected = new Set(indices);
    if (!selected.size || indices.some(index => !source.rows[index]))
      throw new Error("A seleção mudou. Atualize a planilha.");
    await onDeleteRows(indices.map(rowLink));
    await csv.save(current => {
      if (current.source?.id !== source.id) return current;
      const overrides = { ...current.overrides }, codes = { ...current.codes };
      for (const index of selected) { delete overrides[index]; delete codes[index]; }
      return { ...current, source: { ...current.source, rows: current.source.rows.map((row, index) => selected.has(index) ? null : row) },
        overrides, codes, added: current.added.filter(index => !selected.has(index)) };
    });
    setMessage(`${selected.size} linha(s) excluída(s) da importação.`);
  }
  async function reviseRow(
    index: number,
    revision: string[] | null,
    pastedColumn?: number,
  ) {
    if (!source || block) throw new Error("Aguarde a operação atual.");
    if (source.sharedWorksheet && revision && imported.find(item => item.index === index)?.row.some((cell, column) =>
      column !== nameColumn && column !== marketplaceColumn && column !== columns.template && cell !== revision[column]))
      throw new Error("Para alterar os dados do pedido compartilhado, corrija a planilha de origem. Nesta revisão, ajuste o nome ou a plataforma.");
    const cells = revision && formatNameCell(revision, nameColumn);
    if (cells && source.sharedWorksheet && columns.template >= 0)
      cells[columns.template] = sharedModel(index)?.template ?? source.rows[index]?.[columns.template] ?? '';
    const sameModel =
      cells &&
      cells[columns.template] === source.rows[index]?.[columns.template];
    const barcode =
      cells?.[barcodeIndex < 0 ? source.width : barcodeIndex]?.trim() || "";
    const pastedName =
      cells && pastedColumn !== undefined
        ? {
            column: pastedColumn,
            text: cells[pastedColumn],
            mappedTextColumn: columns.text,
            textWarnings: (column: number) =>
              rowWarnings(cells, barcode, column),
          }
        : undefined;
    const order =
      cells && !pastedName
        ? inspectRow(
            cells,
            index,
            barcode,
            source.sharedWorksheet ? effectiveOverrides[index] : sameModel ? overrides[index] : undefined,
          )
        : undefined;
    const updated = await onReviseRow(
      rowLink(index),
      order && !order.issue ? order : undefined,
      pastedName,
    );
    await csv.save((current) => {
      if (current.source?.id !== source.id) return current;
      const rows = current.source.rows.map((row, i) => {
        if (i !== index) return row;
        if (pastedName && row) {
          const next = [...row];
          next[pastedName.column] = pastedName.text;
          return next;
        }
        return cells?.slice(0, source.width) ?? null;
      });
      const overrides = { ...current.overrides };
      const codes = { ...current.codes };
      if (!pastedName) {
        if (!sameModel) delete overrides[index];
        delete codes[index];
        if (cells && barcodeIndex < 0) codes[index] = cells[source.width] ?? "";
      }
      const added = new Set(current.added);
      if (updated) added.add(index);
      else added.delete(index);
      return { ...current, source: { ...current.source, rows }, overrides, codes, added: [...added] };
    });
    setMessage(
      cells
        ? updated
          ? "Linha e pedido na fila atualizados."
          : "Linha corrigida. Confira o pedido na lista de pendentes."
        : "Linha excluída da importação.",
    );
  }
  async function addObservation(index: number, note: string) {
    const row = source?.rows[index];
    if (!source || !row || block) throw new Error("O pedido não está disponível para observação.");
    if (observations.length >= 10000) throw new Error("Exporte os pedidos em observação antes de adicionar mais.");
    const cells = [...formatNameCell(row, nameColumn)];
    const barcodeColumn = barcodeIndex < 0 ? source.width : barcodeIndex;
    cells[barcodeColumn] = getBarcode(row, index);
    const order: ObservedOrder = {
      production: productionData.units[index],
      ...(source.sharedWorksheet ? { sharedWorksheet: true as const } : {}),
      id: `${source.id}:${index}`, sourceId: source.id, sourceName: source.name, separator: source.separator, index,
      headers: barcodeIndex < 0 ? [...headers, "barcode"] : headers,
      columns: { ...columns, marketplace: marketplaceColumn },
      barcodeColumn, quantityColumn, cells, note, model: effectiveOverrides[index],
    };
    await onReviseRow(rowLink(index));
    await csv.save(current => {
      if (current.source?.id !== source.id || !current.source.rows[index]) return current;
      const rows = [...current.source.rows];
      rows[index] = null;
      return {
        ...current, source: { ...current.source, rows },
        added: current.added.filter(rowIndex => rowIndex !== index),
        observations: [...(current.observations ?? []), order],
      };
    });
  }
  function updateObservation(id: string, change?: ObservedOrder) {
    return csv.save(current => ({
      ...current,
      observations: (current.observations ?? []).flatMap(order =>
        order.id === id ? (change ? [change] : []) : [order]),
    }));
  }
  async function editObservations(ids: string[]) {
    if (!manualOrders?.moveObservationToManual || !labels || !onFreeEdit) throw new Error("Edição livre vinculada indisponível.");
    const selected = observations.filter(order => ids.includes(order.id));
    const code = selected[0] && observationCode(selected[0]);
    if (!code || selected.length !== ids.length || selected.some(order => observationCode(order) !== code))
      throw new Error("O grupo mudou. Atualize os pedidos em observação.");
    if (queuedBarcodes.some(barcode => labelBarcode(barcode) === code))
      throw new Error("Este pedido já está na fila principal. Retire-o da fila antes de encaminhar à edição livre.");
    const matches = (await labels.matchBarcodes([code]))[code] ?? [];
    if (matches.length !== 1) throw new Error(matches.length ? "Há mais de uma etiqueta ativa para este rastreio. Resolva a duplicidade antes de editar." : "Importe a etiqueta deste pedido antes de enviar à edição livre.");
    const { importId, revision, number } = matches[0];
    const work = await manualOrders.moveObservationToManual({ importId, revision, number, barcode: code });
    window.dispatchEvent(new Event("gb:manual-orders-updated"));
    const title = selected[0].cells[selected[0].columns.reference] || code;
    const notes = [...new Set<string>(selected.map(order => order.note).filter(Boolean))];
    await onFreeEdit(work, title, notes, async () => {
      await csv.save(current => ({ ...current, observations: (current.observations ?? []).map(order =>
        observationCode(order) === code ? { ...order, manualSent: true as const } : order) }));
    });
  }
  async function queueObservation(id: string) {
    const order = observations.find(item => item.id === id);
    if (!order) throw new Error("Pedido em observação não encontrado.");
    const code = observationCode(order);
    if (code && manualOrders && (await manualOrders.lookup([code]))[code]?.packedDay)
      throw new Error("Este pedido já foi embalado. Atualize a lista de observações.");
    const { headers, columns, cells, barcodeColumn } = order;
    const text = (cells[columns.text] || "").replace(/\r\n?/g, "\n").trim();
    const barcode = cells[barcodeColumn]?.trim() || "";
    const template = cells[columns.template]?.trim() || "";
    let model = order.model ?? (template ? resolveModel(template) : fallback);
    if (order.sharedWorksheet) {
      const latest = await manualOrders?.listSharedWorksheet?.();
      const shared = latest?.find(item => item.barcode === order.production?.barcode && item.version === order.production?.worksheetVersion && item.route === 'automatic');
      model = shared?.items.find(item => item.unitKey === order.production?.unitKey);
    }
    if (columns.text < 0 || text.length > 500 || !model?.baseId || !model.layoutId ||
      (barcode && !staffTrackingBarcode(barcode))) {
      throw new Error("Revise o campo de texto, o modelo e o rastreio do pedido antes de enviar.");
    }
    const column = columns.marketplace ?? staffPdfMarketplaceColumn(headers);
    const marketplace = staffPdfMarketplace(cells[column] ?? "");
    const warnings = (blank: boolean) => blankWarning(headers.filter((_, index) =>
      index !== column && (index === columns.text ? blank : !cells[index]?.trim()),
    ));
    await onAdd([{
      ...model, text, barcode, marketplace,
      csvRow: {
        production: order.production,
        ...(order.sharedWorksheet ? { sharedWorksheet: true as const } : {}),
        labelMatch:labelMatch(barcode),
        sourceId: order.sourceId, index: order.index, textColumn: columns.text,
        textIsName: columns.text === staffPdfNameColumn(headers),
        observation: order.note,
        ...(column >= 0 && !marketplace ? { marketplacePending: true as const } : {}),
        textWarnings: { blank: warnings(true), filled: warnings(false) },
      },
      csvWarning: warnings(!text),
    }]);
    await updateObservation(id);
    onReviewQueue();
  }
  function observationDeadline(order: ObservedOrder) {
    return order.cells[staffPdfDeadlineColumn(order.headers)] || "";
  }
  function exportObservations(entries = observations) {
    const named = new Map<string, string>();
    const columns = (headers: string[]) => {
      const seen = new Map<string, number>();
      return headers.map(header => {
        const normalized = header.trim().toLocaleLowerCase("pt-BR");
        const count = (seen.get(normalized) ?? 0) + 1;
        seen.set(normalized, count);
        return `${normalized}:${count}`;
      });
    };
    for (const order of entries) {
      const noteColumn = staffPdfObservationColumn(order.headers);
      columns(order.headers).forEach((key, index) => {
        if (index !== noteColumn && !named.has(key)) named.set(key, order.headers[index]);
      });
    }
    const sorted = [...entries].sort((a, b) =>
      (staffPdfDeadline(observationDeadline(a)) ?? Infinity) - (staffPdfDeadline(observationDeadline(b)) ?? Infinity),
    );
    const rows = [[...named.values(), observationHeader], ...sorted.map(order => {
      const cells = new Map(columns(order.headers).map((key, index) => [key, order.cells[index]]));
      return [...[...named.keys()].map(key => cells.get(key) ?? ""), order.note];
    })];
    const delimiters = new Set(entries.map(entry => entry.separator ?? ","));
    const separator = delimiters.size === 1 ? entries[0].separator ?? "," : ",";
    if (rows[0].length * Math.max(0, rows.length - 1) > 10 * 1024 * 1024)
      throw new Error("O CSV de observações excede o limite de colunas e linhas para exportar.");
    const content = selectedColumnsCsv(rows, rows[0].map((_, index) => index), separator);
    downloadPersonalization(new Blob([content], { type: "text/csv;charset=utf-8" }), "pedidos-em-observacao.csv");
  }
  function downloadReviewed() {
    if (!source) return;
    const includeBarcode =
      barcodeIndex < 0 &&
      imported.some(({ row, index }) => getBarcode(row, index));
    const width = source.width + (includeBarcode ? 1 : 0);
    if (width * imported.length > 10 * 1024 * 1024)
      throw new Error(
        "O CSV revisado excede o limite de colunas e linhas para exportar.",
      );
    const rows = source.rows.flatMap((row, index) => {
      if (!row || (source.sharedWorksheet && !(hasHeader && index === headerIndex) && !sharedModel(index)?.model)) return [];
      const cells = row.slice();
      if (hasHeader && index === headerIndex) {
        if (includeBarcode) cells[source.width] = "barcode";
      } else {
        if (barcodeIndex >= 0 || includeBarcode) {
          cells[barcodeIndex < 0 ? source.width : barcodeIndex] = getBarcode(
            row,
            index,
          );
        }
        if (source.sharedWorksheet && columns.template >= 0) {
          const latest = sharedModel(index);
          if (latest) cells[columns.template] = latest.template;
        }
        return [formatNameCell(cells, nameColumn)];
      }
      return [cells];
    });
    const csv = selectedColumnsCsv(
      rows,
      Array.from({ length: width }, (_, index) => index),
      source.separator,
    );
    downloadPersonalization(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
      `${source.name.replace(/\.csv$/i, "")}-revisado.csv`,
    );
  }
  const [clearCsvConfirm, setClearCsvConfirm] = React.useState(false);
  async function clearSources(ids: string[], clearWorkbookId?: string) {
    setReading(true); setError("");
    try {
      const unique = [...new Set(ids)];
      const skip = new Set<string>(queuedBarcodes.map(labelBarcode).filter(Boolean));
      for (const order of storedObservations) { const code = observationCode(order); if (code) skip.add(code); }
      for (const { index, row } of imported) {
        if (added.has(index) || lockedOrigins.has(rowKey(index)) || queuedRows.has(rowKey(index))) {
          const code = labelBarcode(getBarcode(row, index)); if (code) skip.add(code);
        }
      }
      let removed = 0, preserved = 0;
      for (const id of unique) {
        if (source?.id === id && source.sharedWorksheet) continue; // local review, not a new import
        if (!manualOrders?.clearImportDraft) {
          if (manualOrders || production) throw new Error("Atualize o servidor antes de limpar os dados compartilhados.");
          continue;
        }
        discardedSources.current.add(id);
        await Promise.allSettled([routingWrites.current, productionWrites.current]);
        const result = await manualOrders.clearImportDraft(id, [...skip], source?.id === id ? productionData.orders : []);
        removed += result.removed.length; preserved += result.skipped.length;
      }
      await csv.save(current => {
        const next = current.source && unique.includes(current.source.id) ?
          { ...emptyDraft, observations: current.observations, ...(current.workbookReport && !clearWorkbookId ? { workbookReport: current.workbookReport } : {}) } : current;
        return clearWorkbookId ? { ...next, workbookReport: undefined } : next;
      });
      await workbook.save(current => {
        if (!current) return current;
        if (current.id === clearWorkbookId) return null;
        const sourceIds = Object.fromEntries(Object.entries(current.sourceIds ?? {}).filter(([, id]) => !unique.includes(id)));
        return Object.keys(sourceIds).length === Object.keys(current.sourceIds ?? {}).length ? current : { ...current, sourceIds };
      });
      if (failedRouting.current && unique.includes(failedRouting.current.sourceId)) failedRouting.current = undefined;
      setRoutingError(""); setProductionStatus(""); setProductionError(""); setTable(false); setPage(0);
      setMessage(`Importação limpa. ${removed} pedido(s) removido(s) da produção; ${preserved} preservado(s) por vínculo, progresso ou origem não confirmada.`);
      window.dispatchEvent(new Event("gb:manual-orders-updated"));
    } finally { setReading(false); }
  }
  async function clearWorkbook(draft: StaffWorkbookDraft) {
    const ids = Object.values(draft.sourceIds ?? {});
    if (source?.workbookId === draft.id) ids.push(source.id);
    await clearSources(ids, draft.id);
  }
  return (
    <section className="space-y-4">
      <div hidden={!visible} className="space-y-4">
      {!hideWorkbook && <StaffSpreadsheetCsv onConvert={useWorkbook} library={data}
        draft={workbook.value} save={workbook.save} disabled={block} onClear={clearWorkbook} />}
      {routingError && <p role="alert" className="text-sm text-amber-200">{routingError} A planilha foi mantida. <button type="button" className="underline" onClick={retryRouting}>Tentar atualizar etiquetas</button></p>}
      {csv.value.workbookReport && <StaffPdfWorkbookReport report={csv.value.workbookReport} disabled={block} onName={name => void csv.save(current => current.workbookReport ? { ...current, workbookReport: { ...current.workbookReport, name } } : current)} />}
      {labels && !source && workbook.value && <section aria-label="Correspondência de etiquetas" className="space-y-2 rounded-lg border border-gray-700 p-3">
        <h4 className="text-sm font-semibold">Etiquetas dos pedidos</h4>
        <p role="status" className="text-sm text-gray-300">{matching.working ||
          `${workbookCodes.filter(code=>labelMatch(code)?.labels.length).length} de ${workbookCodes.length} registro(s) com etiqueta localizada.`}</p>
        {matching.error && <p role="alert" className="text-sm text-amber-300">{matching.error}</p>}
        <button type="button" className="ui-button ui-button--secondary" disabled={!!matching.working}
          onClick={matching.retry}>Atualizar vínculos com etiquetas</button>
      </section>}
      <section className="space-y-4 rounded-2xl border border-gray-800 p-5">
        {production && source && !source.sharedWorksheet && <div role="region" aria-label="Sincronização da produção" className="space-y-2 text-sm text-gray-400">
          {productionStatus && <p role="status">{productionStatus}</p>}
          {productionData.missingBarcode > 0 && <p>{productionData.missingBarcode} linha(s) sem rastreio válido não podem ser identificadas no painel de produção.</p>}
          {productionData.missingDeadline > 0 && <p>{productionData.missingDeadline} linha(s) sem prazo válido. Esses pedidos não são classificados como pedidos de hoje ou atrasados.</p>}
          {productionError && <p role="alert" className="text-amber-200">{productionError} A geração de PDFs continua disponível. <button type="button" className="underline" onClick={() => setProductionRetry(value => value + 1)}>Tentar sincronizar produção</button></p>}
        </div>}
        <div>
          <h3 className="text-lg font-bold">Importar pedidos do CSV</h3>
          <p className="text-sm text-gray-400">
            Cada registro usa o texto e o modelo da planilha para montar um
            pedido na fila principal.
          </p>
        </div>
        <StaffSpreadsheetPicker format="CSV" disabled={block} onFile={async (file) => {
          setReading(true);
          setError("");
          try {
            if (file.size > 10 * 1024 * 1024)
              throw new Error("Envie um CSV de até 10 MB.");
            await useCsv(decodeStaffPdfCsv(new Uint8Array(await file.arrayBuffer())), file.name);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setReading(false);
          }
        }} />
        {(error || csv.error || workbook.error) && (
          <p role="alert" className="text-red-300">
            {error || csv.error || workbook.error}
          </p>
        )}
        {message && (
          <p role="status" className="text-green-300">
            {message}
          </p>
        )}
        {source && (
          <fieldset disabled={block} className="min-w-0 space-y-4">
            <legend className="mb-2 break-all text-sm font-bold">
              {source.name}
            </legend>
            {source.sharedWorksheet && <p className="text-sm text-gray-400">Prazos selecionados da planilha compartilhada. Somente pedidos com base e molde disponíveis. Excluir linhas desta revisão não exclui pedidos da planilha compartilhada.</p>}
            <button
              type="button"
              className="ui-button ui-button--secondary"
              onClick={() => setTable(true)}
            >
              Visualizar planilha importada
            </button>
            <button type="button" className="ui-button ui-button--secondary ml-2"
              onClick={() => setClearCsvConfirm(true)}>Limpar importação CSV</button>
            {!source.sharedWorksheet && <button type="button" className="ui-button ui-button--secondary ml-2"
              onClick={() => {
                try { downloadReviewed(); }
                catch (failure) { setError((failure as Error).message); }
              }}>Baixar CSV revisado</button>}
            {labels && <section aria-label="Correspondência de etiquetas" className="space-y-2 rounded-lg border border-gray-700 p-3">
              <h4 className="text-sm font-semibold">Etiquetas dos pedidos</h4>
              <p role="status" className="text-sm text-gray-300">
                {matching.working || `${imported.filter(({row,index})=>labelMatch(getBarcode(row,index))?.labels.length).length} de ${imported.length} pedido(s) com etiqueta localizada.`}
              </p>
              <p className="text-xs text-gray-400">A correspondência é feita pelo rastreio.</p>
              {matching.error && <p role="alert" className="text-sm text-amber-300">{matching.error}</p>}
              {!source.sharedWorksheet && <button type="button" className="ui-button ui-button--secondary" disabled={!!matching.working}
                onClick={matching.retry}>Atualizar vínculos com etiquetas</button>}
            </section>}
            {origins ? (
              <p className="text-xs text-gray-300">
                TikTok: {origins.tiktok} · Shopee: {origins.shopee} · Origem a revisar: {origins.unknown}
              </p>
            ) : (
              <p className="text-xs text-gray-400">
                No UpSeller, use a coluna Plataformas. Se a planilha não tiver a origem, você pode escolher TikTok ou Shopee em cada pedido.
              </p>
            )}
            {transferred ? (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span>Planilha enviada à fila para revisão.</span>
                <button type="button" className="ui-button ui-button--secondary"
                  onClick={onReviewQueue}>Revisar fila principal</button>
              </div>
            ) : null}
            {!source.sharedWorksheet && <AdminHelp title="Ajustar colunas da planilha" open={columns.text < 0 || (columns.template < 0 && !fallback.baseId)}>
            <label className="block max-w-md text-sm">
              Coluna de rastreio / código de barras
              <select className={input} value={csv.value.barcodeColumn ?? -2} onChange={event=>{
                const column=Number(event.target.value);
                void csv.save(current=>({...current,barcodeColumn:column===-2?undefined:column}));
              }}>
                <option value={-2}>Detectar pelo cabeçalho</option>
                <option value={-1}>Sem coluna de rastreio</option>
                {headers.map((header,index)=><option key={index} value={index}>{header}</option>)}
              </select>
            </label>
            <label className="block max-w-md text-sm">
              Coluna da origem do pedido
              <select className={input} value={marketplaceColumn}
                onChange={event => {
                  const marketplaceOverride = Number(event.target.value);
                  void csv.save(current => ({ ...current, marketplaceOverride }));
                }}>
                <option value={-1}>Sem separação por origem</option>
                {headers.map((header, index) => <option key={index} value={index}>{header}</option>)}
              </select>
            </label>
            {!transferred && <>
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={hasHeader}
                onChange={(e) => {
                  const checked = e.target.checked;
                  void csv.save((current) => ({
                    ...current, hasHeader: checked,
                    columns: checked
                      ? defaultStaffPdfCsvColumns(source.rows[headerIndex] || [])
                      : current.columns,
                  }));
                }}
              />
              A primeira linha é o cabeçalho
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              {(["text", "template", "reference"] as const).map((field) => (
                <label key={field} className="text-sm">
                  {
                    {
                      text: "Coluna do texto",
                      template: "Coluna do modelo",
                      reference: "Coluna da referência",
                    }[field]
                  }
                  <select
                    className={input}
                    value={columns[field]}
                    onChange={(e) => {
                      const column = Number(e.target.value);
                      void csv.save((current) => ({
                        ...current, columns: { ...current.columns, [field]: column },
                      }));
                    }}
                  >
                    <option value={-1}>
                      {field === "template"
                        ? "Usar base e molde do pedido aberto"
                        : "Selecione a coluna"}
                    </option>
                    {headers.map((header, index) => (
                      <option key={index} value={index}>
                        {header}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <p className="text-xs text-gray-400">
              Confira a coluna dos nomes, a base de cada pedido e o rastreio antes de adicionar à fila.
            </p>
            </>}
            </AdminHelp>}
            {!source.sharedWorksheet && !transferred && <>
            {!!preview.length && (
              <div className="max-h-[30rem] overflow-auto rounded-lg border border-gray-800">
                <table className="w-full min-w-[44rem] table-fixed text-left text-sm">
                  <thead className="sticky top-0 bg-gray-950">
                    <tr>
                      <th className="w-28 p-2">Registro</th>
                      <th className="p-2">Origem</th>
                      <th className="p-2">Texto</th>
                      <th className="p-2">Base</th>
                      <th className="p-2">Molde</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.map((row) => (
                      <tr
                        key={row.index}
                        className="border-t border-gray-800 align-top"
                      >
                        <td className="break-words p-2">
                          #{row.index + 1}
                          <br />
                          {row.reference}
                        </td>
                        <td className="break-words p-2">
                          <StaffPdfMarketplaceSelect label={"Origem do registro " + (row.index + 1)}
                            value={row.marketplace} pending={row.csvRow.marketplacePending}
                            onChange={channel => void chooseMarketplace(row.csvRow, channel)} />
                          {row.origin && (!row.marketplace || row.origin !== STAFF_PDF_MARKETPLACE_LABELS[row.marketplace]) &&
                            <div className="text-xs text-gray-400">{row.origin.slice(0, 160)}</div>}
                        </td>
                        <td className="whitespace-pre-wrap break-words p-2">
                          {row.text || "—"}
                          <label className="mt-2 block text-xs">
                            Rastreio
                            <input
                              className={input}
                              maxLength={80}
                              value={codes[row.index] ?? row.barcode}
                              aria-label={`Rastreio do registro ${row.index + 1}`} disabled={source.sharedWorksheet}
                              onChange={(e) => {
                                const code = e.target.value;
                                void csv.save((current) => ({
                                  ...current, codes: { ...current.codes, [row.index]: code },
                                }));
                              }}
                            />
                          </label>
                          {labels && <StaffLabelMatchStatus barcode={row.barcode} match={labelMatch(row.barcode)}/>}
                          {row.issue && (
                            <p className="text-xs text-amber-300">
                              {row.issue}
                            </p>
                          )}
                          {row.csvWarning && (
                            <p className="text-xs text-amber-300">
                              Campos em branco: {row.csvWarning}.
                            </p>
                          )}
                          {row.missingFont && (
                            <p className="text-xs text-amber-300">
                              Fonte {row.missingFont} não encontrada. Será usada
                              a fonte padrão do sistema.
                            </p>
                          )}
                        </td>
                        <td className="p-2">
                          <select
                            className={input}
                            aria-label={`Base do registro ${row.index + 1}`} disabled={source.sharedWorksheet}
                            value={row.baseId}
                            onChange={(e) => {
                              const id = e.target.value;
                              const base = data.bases.find(
                                (item) => item.id === id,
                              );
                              const layout =
                                base &&
                                resolveStaffPdfCsvModel(
                                  base.name,
                                  [base],
                                  data.layouts,
                                );
                              void csv.save((current) => ({ ...current, overrides: {
                                ...current.overrides,
                                [row.index]: {
                                  baseId: id,
                                  layoutId: layout?.layoutId || "",
                                },
                              } }));
                            }}
                          >
                            <option value="">
                              {row.template || "Selecione a base"}
                            </option>
                            {data.bases.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-2">
                          <select
                            className={input}
                            aria-label={`Molde do registro ${row.index + 1}`} disabled={source.sharedWorksheet}
                            value={row.layoutId}
                            onChange={(e) => {
                              const layoutId = e.target.value;
                              void csv.save((current) => ({ ...current, overrides: {
                                ...current.overrides,
                                [row.index]: {
                                  baseId: row.baseId,
                                  layoutId,
                                },
                              } }));
                            }}
                          >
                            <option value="">Selecione o molde</option>
                            {data.layouts.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span>{pending.length} pendente(s)</span>
              {lastPage > 0 && (
                <>
                  <button
                    type="button"
                    disabled={!pageIndex}
                    onClick={() => setPage(pageIndex - 1)}
                  >
                    Anteriores
                  </button>
                  <span>
                    {pageIndex + 1} de {lastPage + 1}
                  </span>
                  <button
                    type="button"
                    disabled={pageIndex === lastPage}
                    onClick={() => setPage(pageIndex + 1)}
                  >
                    Próximos
                  </button>
                </>
              )}
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={!pending.length || Boolean(source.sharedWorksheet && !pending.some(({ row, index }) => !inspectRow(row, index, getBarcode(row, index), effectiveOverrides[index]).issue))}
                className="ui-button ui-button--primary disabled:opacity-40"
                onClick={() => void addOrders()}
              >
                Enviar todos os pedidos válidos à fila
              </button>
              <button
                type="button"
                className="ui-button ui-button--secondary"
                onClick={onReviewQueue}
              >
                Revisar fila principal
              </button>
            </div>
            </>}
          </fieldset>
        )}
      </section>
      </div>
      {clearCsvConfirm && <ConfirmDialog title="Limpar importação CSV"
        message={source?.sharedWorksheet ? "Limpar apenas esta revisão local? Os pedidos da planilha compartilhada e a fila serão mantidos." : "Limpar este CSV e remover do painel os pedidos ainda não iniciados pertencentes a esta importação? Etiquetas, observações, outros arquivos e lotes serão preservados."}
        danger busy={reading} confirmLabel="Limpar importação" onCancel={() => setClearCsvConfirm(false)}
        onConfirm={() => { if (source && !reading) void clearSources([source.id]).then(() => setClearCsvConfirm(false), failure => { setError((failure as Error).message); setClearCsvConfirm(false); }); }} />}
      {observationsVisible && observationError && <p role="alert" className="text-amber-200 text-sm">{observationError}</p>}
      {observationsVisible && <StaffPdfObservations
        disabled={block}
        orders={observations.map(order => ({
          id: order.id,
          reference: order.cells[order.columns.reference] || String(order.index + 1),
          barcode: order.cells[order.barcodeColumn] || "",
          template: order.cells[order.columns.template] || "",
          name: order.cells[staffPdfNameColumn(order.headers)] || "",
          deadline: observationDeadline(order),
          note: order.note,
        }))}
        onOpen={(id, edit) => setObservedEditor({ id, edit })}
        onRemove={updateObservation}
        onQueue={queueObservation}
        onFreeEdit={onFreeEdit && manualOrders?.moveObservationToManual ? editObservations : undefined}
        onExport={() => exportObservations()}
      />}
      {observationsVisible && observed && <StaffPdfImportTable
        title="Pedido em observação"
        name={observed.sourceName}
        initiallyEditing={observedEditor?.edit}
        headers={observationColumn >= 0 ? observed.headers : [...observed.headers, observationHeader]}
        barcodeColumn={observed.barcodeColumn}
        quantityColumn={observed.quantityColumn}
        editableColumns={observed.sharedWorksheet ? [staffPdfNameColumn(observed.headers), observed.columns.marketplace, noteColumn] : undefined}
        nameColumn={staffPdfNameColumn(observed.headers)}
        rows={[{ index: observed.index, cells: Array.from({ length: Math.max(observed.headers.length, noteColumn + 1) }, (_, i) => i === noteColumn ? observed.note : observed.cells[i] || "") }]}
        onRevise={async (_index, cells) => {
          if (!cells) { await updateObservation(observed.id); setObservedEditor(undefined); return; }
          const note = cells[noteColumn]?.trim();
          if (!note || note.length > 2000) throw new Error("Informe uma observação de até 2000 caracteres.");
          const next = formatNameCell(cells.slice(0, observed.headers.length), staffPdfNameColumn(observed.headers));
          await updateObservation(observed.id, {
            ...observed, cells: next, note,
            model: next[observed.columns.template] === observed.cells[observed.columns.template] ? observed.model : undefined,
          });
        }}
        onClose={() => setObservedEditor(undefined)}
        onDownload={() => exportObservations([observed])}
      />}
      {visible && table && source && (
        <StaffPdfImportTable
          name={source.name}
          downloadDisabled={source.sharedWorksheet && (sharedLoading || !!sharedError)}
          queueStatus={source.sharedWorksheet ? (sharedError || error || (sharedLoading ? "Atualizando bases e vínculos…" : undefined)) : undefined}
          onQueue={source.sharedWorksheet ? async () => {
            if (await addOrders()) { setTable(false); onReviewQueue(); }
            else throw new Error("Nenhum pedido enviado. Confira as pendências e tente novamente.");
          } : undefined}
          queueDisabled={block || sharedLoading || !!sharedError || !pending.some(({ row, index }) => !inspectRow(row, index, getBarcode(row, index), effectiveOverrides[index]).issue)}
          showLabelMatches={!!labels}
          onClose={() => setTable(false)}
          headers={barcodeIndex < 0 ? [...headers, "Rastreio"] : headers}
          barcodeColumn={barcodeIndex < 0 ? headers.length : barcodeIndex}
          quantityColumn={quantityColumn}
          nameColumn={nameColumn}
          onObserve={addObservation}
          onRevise={reviseRow}
          onDeleteRows={deleteRows}
          onMarketplace={(index, channel) => chooseMarketplace(rowLink(index), channel)}
          editableColumns={source.sharedWorksheet ? [nameColumn, marketplaceColumn] : undefined}
          onDownload={downloadReviewed}
          rows={imported.map(({ row, index }) => {
            const cells = [...row];
            cells[barcodeIndex < 0 ? headers.length : barcodeIndex] =
              getBarcode(row, index);
            return {
              index,
              cells,
              marketplace: staffPdfMarketplace(row[marketplaceColumn] ?? ""),
              marketplaceLocked: lockedOrigins.has(rowKey(index)),
              ...(source.sharedWorksheet ? { modelStatus: (() => {
                if (added.has(index) || queuedRows.has(rowKey(index)) || lockedOrigins.has(rowKey(index)))
                  return { text: "Já encaminhado à fabricação" };
                const current = inspectRow(row, index, getBarcode(row, index), effectiveOverrides[index]);
                return current.issue ? { text: current.issue, warning: true }
                  : { text: [data.bases.find(base => base.id === current.baseId)?.name, data.layouts.find(layout => layout.id === current.layoutId)?.name].filter(Boolean).join(" · ") };
              })() } : {}),
              labelMatch:labelMatch(getBarcode(row,index)),
            };
          })}
        />
      )}
    </section>
  );
}
