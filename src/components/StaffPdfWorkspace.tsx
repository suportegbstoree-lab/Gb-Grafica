import WorkshopWorksheet from './WorkshopWorksheet';
import { worksheetUnitIdentity, type WorksheetSelection } from '../lib/workshopWorksheet';
import { useCompactLayout } from '../hooks/useCompactLayout';
import { ADMIN_ICON_ACTION, ADMIN_DELETE_ACTION } from './AdminActionButton';
import { DEFAULT_STAFF_PDF_COMPOUND_MARKER, staffPdfRepeatedBarcodes, normalizeStaffPdfCompoundMarker } from "../lib/staffPdfCompound";
import React from "react";
import { isManualQueueItem, isTemplateQueueItem, type StaffPdfQueueItem, type TemplateQueueItem, type ManualQueueItem, type PreparedManualPdf } from '../lib/staffPdfQueue';
import { serializeManualPdf, readManualPdf, renderManualQueueItem } from '../services/staffPdfManualQueue';
import { isStaffPdfMarketplace } from '../lib/staffPdfMarketplace';
import {
  DEFAULT_STAFF_BARCODE_SIZE,
  normalizeStaffBarcode,
  normalizeStaffBarcodeSize,
  staffBarcodeBoxes,
  staffPdfDefaultFilename,
  STAFF_PDF_BARCODE_DEFAULT,
  STAFF_BARCODE_VERSION,
  type StaffBarcodeSize,
} from "../lib/staffPdfBarcode";
import {
  createStaffPdfAssetCache,
  downloadStaffPdfBatchFile,
  loadStaffPdfArchive,
  renderStaffPdfRecipe,
  retryStaffPdfRateLimit,
} from "../services/staffPdfBatchService";
import { useStaffPdfDraft, useStaffPdfQueue } from "../services/staffPdfLocalState";
import StaffPdfBatches from "./StaffPdfBatches";
import StaffPdfQueueProgress, {
  type StaffPdfQueueProgressValue,
} from "./StaffPdfQueueProgress";
import { STAFF_PDF_MARKETPLACE_LABELS, type StaffPdfMarketplace } from "../lib/staffPdfMarketplace";
import { STAFF_PDF_BATCH_NAME_MAX, staffPdfMarketplaceBatchName, type StaffPdfRecipe, type StaffPdfArchiveFormat } from "../lib/staffPdfBatch";
import { formatStaffPdfPersonName } from "../lib/staffPdfCsv";
import { labelBarcode, validLabelOrderMatch, type LabelMatches } from "../lib/staffLabelTracking";
import { assertManualMinimumPages, manualLabelUnitCount, manualMinimumPages, manualLabelKey, type ObservationManualWork } from '../lib/workshopManualOrders';
import type { ManualWorkstationJob } from './FreePdfEditor';
import { defaultFreePdfProject, withManualTracking } from '../services/freePdfDefault';
import { fillFreePdfPages } from '../lib/freePdf';
import type { ImportedLabel } from '../lib/staffLabelImport';
import { validProductionUnit } from '../lib/workshopProduction';
import { Barcode, Edit2, Search, Trash2 } from "lucide-react";
import { PDFDocument } from "pdf-lib";
import type { PersonalizationFont } from "../lib/textCustomization";
import {
  matchPdfLayout,
  compareStaffPdfNames,
  staffPdfInitialSize,
  staffPdfSourceName,
  newPdfLine,
  normalizeStaffPdfJob,
  layoutFont,
  fixedStaffPdfMain,
  staffPdfLayoutLines,
  staffPdfFont,
  STAFF_PDF_SYSTEM_FONT,
  staffPdfOutputName,
  STAFF_PDF_MAX_LINES,
  STAFF_PDF_DPI,
  STAFF_PDF_MAX_PAGES,
  type PdfTextLayout,
  type StaffPdfLayoutView,
  type StaffPdfJob,
  type StaffPdfLine,
  type StaffPdfBase,
} from "../lib/staffPdf";
import {
  staffPdfApi,
  type StaffPdfApi,
  type StaffPdfLibrary,
} from "../services/staffPdfService";
import { exportStaffPdf } from "../services/staffPdfRender";
import { downloadPersonalization } from "../services/personalizationExport";
import StaffPdfTextEditor from "./StaffPdfTextEditor";
import StaffPdfPicker from "./StaffPdfPicker";
import StaffPdfMarketplaceSelect from "./StaffPdfMarketplaceSelect";
import StaffPdfPreview from "./StaffPdfPreview";
import StaffPdfLibraryEditor from "./StaffPdfLibraryEditor";
import StaffPdfCsvImport, {
  type StaffPdfCsvOrder,
  type StaffPdfCsvImportHandle,
  type StaffPdfCsvNamePaste,
} from "./StaffPdfCsvImport";
import ConfirmDialog from "./ConfirmDialog";
import EditorModal from "./EditorModal";
import { useStaffPdfInitial } from "./useStaffPdfInitial";
import { beginWorkTask, workApi, type WorkApi } from "../services/workService";
const WorkshopManualOrders = React.lazy(() => import("./WorkshopManualOrders"));
const FreePdfEditor = React.lazy(() => import("./FreePdfEditor"));
const ManualWorkstationEditor = React.lazy(() => import("./FreePdfEditor").then(module => ({default: module.ManualWorkstationEditor})));
const QUEUE_PAGE_SIZE = 50;
type QueueItem = StaffPdfQueueItem;
type BarcodeEditorTarget = "default" | "draft" | QueueItem;
function sameBarcodeSize(a: StaffBarcodeSize, b: StaffBarcodeSize) {
  return a.widthMm === b.widthMm &&
    a.heightMm === b.heightMm &&
    a.horizontalScale === b.horizontalScale;
}
function barcodeOverrideOf(item: QueueItem) {
  if (isManualQueueItem(item)) return undefined;
  const size = item.job.barcodeSize;
  const inherits = item.useBarcodeDefault ?? (!size || sameBarcodeSize(size, DEFAULT_STAFF_BARCODE_SIZE));
  return inherits ? undefined : size;
}
const input =
  "ui-field mt-1 block w-full min-w-0 border border-gray-700 bg-black";
const csvRowKey = ({ sourceId, index, sharedWorksheet, production }: StaffPdfCsvOrder["csvRow"]) =>
  sharedWorksheet && production ? worksheetUnitIdentity(production.barcode, production.unitKey) : `${sourceId}:${index}`;
const wasDisconnected = (error: unknown) =>
  !navigator.onLine ||
  (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) ||
  (error instanceof DOMException && ["AbortError", "TimeoutError"].includes(error.name));
const BATCH_RENDER_LIMIT = 4;
// A new PDF normally uses three requests and the library allows 90 per minute.
const BATCH_ATTEMPTS_PER_WINDOW = 26;
const GENERATION_WINDOW_MS = 61000;
export default function StaffPdfWorkspace({
  fonts,
  canManage = false,
  canGenerate = true,
  canOperateCheckout = true,
  api = staffPdfApi,
  onGenerated,
  timingApi = workApi,
  visible = true,
  onProgress,
  storageOwner,
  startInFreeEditor = false,
}: {
  fonts: PersonalizationFont[];
  canManage?: boolean;
  canGenerate?: boolean;
  canOperateCheckout?: boolean;
  api?: StaffPdfApi;
  onGenerated: () => Promise<void>;
  timingApi?: WorkApi;
  visible?: boolean;
  onProgress?: (value: StaffPdfQueueProgressValue) => void;
  storageOwner?: string;
  startInFreeEditor?: boolean;
}) {
  const compact = useCompactLayout();
  const [mobileSection, setMobileSection] = React.useState<'order' | 'preview' | 'queue'>('order');
  const { queue, current: savedQueue, update: setQueue, flush: flushQueue, ready: queueReady, error: queueError } =
    useStaffPdfQueue<QueueItem>(canGenerate ? storageOwner : undefined);
  const batchDraft = useStaffPdfDraft(canGenerate ? storageOwner : undefined, "batchName", "");
  const batchName = batchDraft.value;
  const [library, setData] = React.useState<StaffPdfLibrary>({
      bases: [],
      layouts: [],
      truncated: false,
    }),
    [tab, setTab] = React.useState<"edit" | "library" | "csv" | "observations" | "free" | "manual">(canGenerate ? (startInFreeEditor ? "free" : "edit") : "library"),
    [busy, setBusy] = React.useState(false),
    [error, setError] = React.useState(""),
    [message, setMessage] = React.useState(""),
    [picker, setPicker] = React.useState<"base" | "layout">(),
    [autoTemplate, setAutoTemplate] = React.useState(true);
  const hasSharedWorksheet = Boolean(api.manualOrders?.listSharedWorksheet);
  const [sharedOrders, setSharedOrders] = React.useState<WorksheetSelection[]>([]);
  const [worksheetLoading, setWorksheetLoading] = React.useState(false);
  const [worksheetError, setWorksheetError] = React.useState("");
  const worksheetRequest = React.useRef(0);
  const worksheetLoaded = React.useRef(false);
  const worksheetDirty = React.useRef(true);
  const worksheetInFlight = React.useRef<Promise<void> | undefined>(undefined);
  const [refreshing, setRefreshing] = React.useState(false);
  const [lastRefresh, setLastRefresh] = React.useState("");
  const [legacyCsv, setLegacyCsv] = React.useState(false);
  const [manualOpened, setManualOpened] = React.useState(false);
  const [freeOpened, setFreeOpened] = React.useState(startInFreeEditor && canGenerate);
  const [observationWork, setObservationWork] = React.useState<{ job: ManualWorkstationJob; notes: string[]; marketplace?: StaffPdfMarketplace; onQueued: () => Promise<void> }>();
  const [observationEditorBusy, setObservationEditorBusy] = React.useState(false);
  async function openObservationEditor(work: ObservationManualWork, title: string, notes: string[], onQueued: () => Promise<void>) {
    const template = await defaultFreePdfProject();
    const project = await withManualTracking(fillFreePdfPages(template, template, manualMinimumPages(work.link.unitCount!)), work.link.barcode, data.barcodeDefault);
    project.name = staffPdfOutputName(title.slice(0, 65) + ' ' + work.link.barcode);
    setObservationWork({ job: { title, unitTitles: work.unitTitles, project, link: work.link,
      draftKey: 'manual-order-v1:' + manualLabelKey(work.link.importId, work.link.revision, work.link.number) }, notes, marketplace: work.marketplace, onQueued });
    setFreeOpened(true); setTab("free");
  }
  React.useEffect(() => { if (startInFreeEditor && canGenerate) { setTab("free"); setFreeOpened(true); } }, [startInFreeEditor, canGenerate]);
  const data = React.useMemo(
    () => ({
      ...library,
      bases: [...library.bases].sort((a, b) =>
        compareStaffPdfNames(a.name, b.name),
      ),
      layouts: [...library.layouts].sort((a, b) =>
        compareStaffPdfNames(a.name, b.name),
      ),
    }),
    [library],
  );
  const [baseId, setBaseId] = React.useState(""),
    [layoutId, setLayoutId] = React.useState(""),
    [loaded, setLoaded] = React.useState<{
      base: StaffPdfBase;
      original: Blob;
    } | null>(null),
    [lines, setLines] = React.useState<StaffPdfLine[]>([]),
    [mainFormatting, setMainFormatting] = React.useState(false),
    [selected, setSelected] = React.useState<string>(),
    [barcode, setBarcode] = React.useState(""),
    [barcodeOverride, setBarcodeOverride] = React.useState<StaffBarcodeSize>(),
    [barcodeEditor, setBarcodeEditor] = React.useState<BarcodeEditorTarget>(),
    [barcodeDraft, setBarcodeDraft] = React.useState(""),
    [barcodeSizeDraft, setBarcodeSizeDraft] = React.useState<StaffBarcodeSize>(
      STAFF_PDF_BARCODE_DEFAULT,
    ),
    [barcodeInherits, setBarcodeInherits] = React.useState(true),
    [batchRevision, setBatchRevision] = React.useState(0),
    [outputName, setOutputName] = React.useState(""),
    [processing, setProcessing] = React.useState(false),
    [progress, setProgress] = React.useState<StaffPdfQueueProgressValue>(),
    [stopRequested, setStopRequested] = React.useState(false),
    [csvReview, setCsvReview] = React.useState(0),
    [confirmBlanks, setConfirmBlanks] = React.useState(false),
    [queuePage, setQueuePage] = React.useState(0),
    [editingId, setEditingId] = React.useState<string | null>(null),
    [removeId, setRemoveId] = React.useState<string | null>(null),
    [clearQueue, setClearQueue] = React.useState(false);
  const barcodeDefault = data.barcodeDefault ?? STAFF_PDF_BARCODE_DEFAULT;
  const barcodeSize = barcodeOverride ?? barcodeDefault;
  const alive = React.useRef(true),
    running = React.useRef(false),
    stop = React.useRef(false),
    wakeProcessing = React.useRef<() => void>(),
    attempts = React.useRef<number[]>([]),
    revision = React.useRef(0);
  const lockedCsvRows = React.useRef(new Set<string>());
  const csvImport = React.useRef<StaffPdfCsvImportHandle>(null);
  const isCsvName = (row?: StaffPdfCsvOrder["csvRow"]) =>
    row && (row.textIsName === true || csvImport.current?.isNameColumn(row));
  const generationAllowed = React.useRef(canGenerate);
  generationAllowed.current = canGenerate;
  const queuedRows = React.useMemo(() => new Set(
    queue.flatMap(({ csvRow }) => csvRow ? [csvRowKey(csvRow)] : []),
  ), [queue]);
  const canResume = queue.some((item) => item.status !== "ready" &&
    (item.status === "error" || item.batchId || item.batchPlan));
  const pendingBlanks = queue.filter(
    (item) =>
      (item.status === "queued" || item.status === "error") &&
      (item.csvWarning || item.job.allowEmptyText),
  ).length;
  const editingItem = queue.filter(isTemplateQueueItem).find((item) => item.id === editingId);
  const [manualEditingId, setManualEditingId] = React.useState<string>(), [manualPreview, setManualPreview] = React.useState<ManualQueueItem>(), [manualCompleted, setManualCompleted] = React.useState<{ count: number; batches: { id: string; name: string }[] }>();
  const [manualArchiveBusy, setManualArchiveBusy] = React.useState(false), [manualArchiveError, setManualArchiveError] = React.useState("");
  async function downloadManualArchive(id: string, format: StaffPdfArchiveFormat) {
    if (!api.batches || running.current) return;
    running.current = true;
    setManualArchiveBusy(true);
    setManualArchiveError("");
    try {
      const delivery = await loadStaffPdfArchive(api.batches, id, { format, active: () => alive.current && generationAllowed.current });
      if (!delivery) throw new Error("Não foi possível recuperar o consolidado deste lote. Tente novamente em Lotes anteriores.");
      if (alive.current && generationAllowed.current) downloadStaffPdfBatchFile(delivery);
    } catch (error) {
      if (alive.current) setManualArchiveError((error as Error).message);
    } finally {
      running.current = false;
      if (alive.current) setManualArchiveBusy(false);
    }
  }
  const manualEditing = queue.filter(isManualQueueItem).find(item => item.id === manualEditingId);
  const lastQueuePage = Math.max(
    0,
    Math.ceil(queue.length / QUEUE_PAGE_SIZE) - 1,
  );
  const visibleQueuePage = Math.min(queuePage, lastQueuePage);
  React.useEffect(() => {
    if (visible && loaded) return beginWorkTask("document", "", timingApi);
  }, [visible, Boolean(loaded), timingApi]);
  const reload = React.useCallback(async () => {
    const result = await api.list();
    if (alive.current) setData(result);
  }, [api]);
  React.useEffect(() => {
    alive.current = true;
    void reload().catch((e) => {
      if (alive.current) setError(e.message);
    });
    const reconnect = () => void reload().catch(() => undefined);
    window.addEventListener("online", reconnect);
    return () => {
      window.removeEventListener("online", reconnect);
      alive.current = false;
      revision.current++;
      wakeProcessing.current?.();
    };
  }, [reload]);
  const refreshWorksheet = React.useCallback(async () => {
    if (!canGenerate || !api.manualOrders?.listSharedWorksheet) return;
    if (worksheetInFlight.current) return worksheetInFlight.current;
    const request = ++worksheetRequest.current;
    worksheetDirty.current = false;
    setWorksheetLoading(true); setWorksheetError("");
    const load = (async () => {
      try {
        const result = await api.manualOrders!.listSharedWorksheet!();
        if (alive.current && request === worksheetRequest.current) { setSharedOrders(result); worksheetLoaded.current = true; }
      } catch (failure) {
        worksheetDirty.current = true;
        if (alive.current && request === worksheetRequest.current) setWorksheetError((failure as Error).message);
        throw failure;
      } finally {
        worksheetInFlight.current = undefined;
        if (alive.current && request === worksheetRequest.current) setWorksheetLoading(false);
      }
    })();
    worksheetInFlight.current = load;
    return load;
  }, [api, canGenerate]);
  const worksheetActive = canGenerate && visible && (tab === "csv" || tab === "observations");
  const worksheetActiveRef = React.useRef(worksheetActive);
  worksheetActiveRef.current = worksheetActive;
  React.useEffect(() => {
    if (worksheetActive && (!worksheetLoaded.current || worksheetDirty.current)) void refreshWorksheet().catch(() => {});
  }, [worksheetActive, refreshWorksheet]);
  React.useEffect(() => {
    if (!canGenerate) return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      worksheetDirty.current = true;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (!worksheetActiveRef.current) return;
        if (worksheetInFlight.current) await worksheetInFlight.current.catch(() => {});
        if (worksheetDirty.current) void refreshWorksheet().catch(() => {});
      }, 250);
    };
    const stop = api.manualOrders?.watchWorksheetChanges?.(change => {
      refresh();
      if (change?.library) void reload().catch(e => setError(e.message));
      if (change?.labels) window.dispatchEvent(new Event("gb:workshop-label-matches-refresh"));
    });
    window.addEventListener("gb:manual-orders-updated", refresh);
    return () => { clearTimeout(timer); stop?.(); window.removeEventListener("gb:manual-orders-updated", refresh); };
  }, [canGenerate, refreshWorksheet, reload, api]);
  const wasVisible = React.useRef(visible);
  React.useEffect(() => {
    if (visible && !wasVisible.current) void reload().catch(e => setError(e.message));
    wasVisible.current = visible;
  }, [visible, reload]);
  async function refreshWorkshop() {
    if (refreshing) return;
    setRefreshing(true); setLastRefresh(""); setError("");
    const operations = [reload(), refreshWorksheet(), ...(canGenerate ? [onGenerated()] : [])];
    const results = await Promise.allSettled(operations);
    if (alive.current) {
      const failed = results.filter(result => result.status === "rejected");
      if (failed.length) setError("Não foi possível atualizar toda a oficina. " + failed.map(result => (result as PromiseRejectedResult).reason?.message ?? "Falha de consulta").join(" "));
      else setLastRefresh("Oficina atualizada às " + new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
      setRefreshing(false);
    }
    window.dispatchEvent(new Event("gb:workshop-label-matches-refresh"));
  }
  const mold = data.layouts.find((t) => t.id === layoutId);
  const baseName = loaded && staffPdfSourceName(loaded.base);
  const compatibleMolds = data.layouts.filter(
    (item) =>
      (item.layout.base_id
        ? item.layout.base_id === loaded?.base.id
        : !item.layout.base_pdf_name ||
          item.layout.base_pdf_name.toLowerCase() ===
            baseName?.toLowerCase()) || item.id === layoutId,
  );
  React.useEffect(() => {
    if (mold)
      setLines(([main, ...extras]) =>
        main?.kind === "main"
          ? [fixedStaffPdfMain(mold.layout, main), ...extras]
          : main
            ? [main, ...extras]
            : [],
      );
  }, [mold?.revision]);
  const { initial, initialError } = useStaffPdfInitial(
    api,
    loaded?.base.id || "",
    lines[0]?.text || "",
    staffPdfInitialSize(mold?.layout),
    loaded?.base.revision,
  );
  const linesFrom = (mold: StaffPdfLayoutView, text = "") =>
    staffPdfLayoutLines(mold.layout, fonts, text);
  function loadLines(next: StaffPdfLine[]) {
    setMainFormatting(false);
    setLines(next);
    setSelected(next[0]?.id);
  }
  async function readBase(base: StaffPdfBase) {
    const original = await api.baseFile(base.id);
    const pdf = await PDFDocument.load(await original.arrayBuffer(), {
      updateMetadata: false,
    });
    const pages = pdf.getPages().map((page) => {
      const crop = page.getCropBox();
      return Math.abs(page.getRotation().angle) % 180 === 90
        ? { width: crop.height, height: crop.width }
        : { width: crop.width, height: crop.height };
    });
    if (!pages.length || pages.length > STAFF_PDF_MAX_PAGES)
      throw new Error("Quantidade de páginas não suportada.");
    return {
      base: { ...base, pageCount: pages.length, pages },
      original,
    };
  }
  function queueItem(
    source: NonNullable<typeof loaded>,
    layout: StaffPdfLayoutView,
    textLines: StaffPdfLine[],
    name: string,
    id: string = crypto.randomUUID(),
    code = barcode,
    allowEmptyText = false,
    size?: StaffBarcodeSize,
    marketplace?: StaffPdfMarketplace,
  ): TemplateQueueItem {
    const resolvedCode = code.trim() ? normalizeStaffBarcode(code) : undefined;
    const filename =
      staffPdfOutputName(name) ||
      staffPdfDefaultFilename(
        layout.name,
        textLines[0]?.text || "",
        resolvedCode,
      );
    const job = normalizeStaffPdfJob(
      {
        schemaVersion: 1,
        ...(marketplace ? { marketplace } : {}),
        ...(allowEmptyText ? { allowEmptyText: true } : {}),
        ...(resolvedCode ? {
          barcode: resolvedCode,
          barcodeVersion: STAFF_BARCODE_VERSION,
          ...(size ? { barcodeSize: size } : {}),
        } : {}),
        baseId: source.base.id,
        baseRevision: source.base.revision,
        layoutId: layout.id,
        layoutRevision: layout.revision,
        lines: textLines.map((line) =>
            line.kind === "main"
              ? fixedStaffPdfMain(layout.layout, line)
              : line,
          ),
        ...(filename ? { outputName: filename } : {}),
      },
      fonts,
    );
    return {
      id,
      requestId: crypto.randomUUID(),
      job,
      base: source.base,
      original: source.original,
      fitMargin: layout.layout.fit_margin,
      useBarcodeDefault: !size,
      status: "queued",
    };
  }
  async function importOrders(
    orders: StaffPdfCsvOrder[],
    replacing?: TemplateQueueItem,
  ) {
    if (running.current || !queueReady) throw new Error("Aguarde a operação atual.");
    running.current = true;
    setBusy(true);
    try {
      const library = await api.list();
      if (alive.current) setData(library);
      const sources = new Map<string, NonNullable<typeof loaded>>();
      if (
        replacing?.original &&
        library.bases.some(
          (base) =>
            base.id === replacing.base.id &&
            base.revision === replacing.base.revision,
        )
      )
        sources.set(replacing.base.id, { base: replacing.base, original: replacing.original });
      const items: QueueItem[] = [];
      for (const order of orders) {
        if (!alive.current) return;
        const base = library.bases.find((b) => b.id === order.baseId);
        const layout = library.layouts.find((t) => t.id === order.layoutId);
        if (!base || !layout)
          throw new Error(
            "Uma base ou um molde foi removido. Revise a importação.",
          );

        let source = sources.get(base.id);
        if (!source) {
          source =
            loaded?.base.id === base.id &&
            loaded.base.revision === base.revision
              ? loaded
              : await readBase(base);
          sources.set(base.id, source);
        }
        const textLines = replacing?.job.layoutId === layout.id &&
          replacing.job.layoutRevision === layout.revision
          ? [{ ...replacing.job.lines[0], text: order.text }, ...replacing.job.lines.slice(1)]
          : linesFrom(layout, order.text);
        items.push({
          ...queueItem(
            source,
            layout,
            textLines,
            "",
            replacing?.id || crypto.randomUUID(),
            order.barcode,
            !order.text,
            replacing ? barcodeOverrideOf(replacing) : undefined,
            order.marketplace,
          ),
          csvRow: order.csvRow,
          csvWarning: order.csvWarning,
        });
      }
      if (alive.current) {
        await setQueue((old) => {
          const importedRows = new Set(old.flatMap(({ csvRow }) => csvRow ? [csvRowKey(csvRow)] : []));
          const importedUnits = new Set(old.flatMap(({ csvRow }) => csvRow?.production ? [worksheetUnitIdentity(csvRow.production.barcode, csvRow.production.unitKey)] : []));
          return (
          replacing
            ? old.map((item) => (item.id === replacing.id ? items[0] : item))
            : [...old, ...items.filter((item) =>
                !item.csvRow || (!importedRows.has(csvRowKey(item.csvRow)) && (!item.csvRow.sharedWorksheet || !item.csvRow.production || !importedUnits.has(worksheetUnitIdentity(item.csvRow.production.barcode, item.csvRow.production.unitKey)))),
              )]
          );
        });
        setMessage(
          replacing
            ? "Pedido da fila atualizado pela planilha."
            : `${items.length} pedido(s) importado(s). Revise antes de processar.`,
        );
        setError("");
      }
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function deleteCsvRows(rows: StaffPdfCsvOrder["csvRow"][]) {
    if (running.current) throw new Error("Aguarde a operação atual.");
    const keys = new Set(rows.map(csvRowKey));
    const selected = (item: QueueItem) => isTemplateQueueItem(item) && !!item.csvRow && keys.has(csvRowKey(item.csvRow));
    // Check every selected row before mutating the queue, so a locked item cannot cause a partial deletion.
    await setQueue(old => {
      if (running.current) throw new Error("Aguarde a operação atual.");
      if ([...keys].some(key => lockedCsvRows.current.has(key)) ||
          old.some(item => selected(item) && (item.batchId || item.batchPlan || item.status === "ready")))
        throw new Error("A seleção contém uma linha que já pertence a um lote. Nenhuma linha foi excluída.");
      return old.filter(item => !selected(item));
    });
    if (editingId && !savedQueue.current.some(item => item.id === editingId)) setEditingId(null);
  }
  async function reviseCsvRow(
    row: StaffPdfCsvOrder["csvRow"],
    replacement?: StaffPdfCsvOrder,
    pastedName?: StaffPdfCsvNamePaste,
  ) {
    const key = csvRowKey(row);
    const existing = queue.find(
      (item) => isTemplateQueueItem(item) && item.csvRow && csvRowKey(item.csvRow) === key,
    );
    if (running.current) throw new Error("Aguarde a operação atual.");
    if (
      existing?.batchId ||
      existing?.status === "ready" ||
      lockedCsvRows.current.has(key)
    )
      throw new Error(
        "Esta linha já pertence a um lote em processamento ou concluído.",
      );
    if (!existing || isManualQueueItem(existing)) return false;
    if (pastedName) {
      const textColumn =
        existing.csvRow?.textColumn ?? pastedName.mappedTextColumn;
      const [main, ...extras] = existing.job.lines;
      const text =
        textColumn === pastedName.column ? pastedName.text : main.text;
      const textWarnings = pastedName.textWarnings(textColumn);
      const csvRow = {
        ...existing.csvRow,
        ...row,
        ...(textColumn >= 0 ? { textColumn } : {}),
        ...(textColumn === pastedName.column ? { textIsName: true } : {}),
        textWarnings,
      };
      const csvWarning = textWarnings[text.trim() ? "filled" : "blank"];
      let job = existing.job;
      if (text !== main.text) {
        const name = data.layouts.find(
          (layout) => layout.id === job.layoutId,
        )?.name;
        const code = job.barcode;
        const outputName =
          name &&
          job.outputName === staffPdfDefaultFilename(name, main.text, code)
            ? staffPdfDefaultFilename(name, text, code)
            : job.outputName;
        job = {
          ...job,
          lines: [{ ...main, text }, ...extras],
          outputName,
          allowEmptyText: undefined,
        };
      }
      await setQueue((old) =>
        old.map((item) =>
          item.id === existing.id && isTemplateQueueItem(item) ? { ...item, job, csvRow, csvWarning } : item,
        ),
      );
      if (editingId === existing.id) setEditingId(null);
      return true;
    }
    if (replacement) await importOrders([replacement], existing);
    else await setQueue((old) => old.filter((item) => item.id !== existing.id));
    if (editingId === existing.id) setEditingId(null);
    return !!replacement;
  }
  async function enqueueManualBatch(items: { manual: PreparedManualPdf; marketplace?: StaffPdfMarketplace }[]) {
    if (running.current || !queueReady) throw new Error('Aguarde a recuperação da fila principal.');
    if (!items.length) throw new Error('Nenhum pedido manual selecionado.');
    const seen = new Set<string>();
    const next = items.map(({ manual, marketplace }): ManualQueueItem => {
      const barcode = manual.manifest.manualLabel?.barcode;
      if (!barcode || seen.has(barcode)) throw new Error('Cada pedido manual deve estar vinculado a uma etiqueta única.');
      seen.add(barcode);
      return {
        id: crypto.randomUUID(), requestId: crypto.randomUUID(), kind: 'manual',
        manual: { ...manual, rendered: false }, fitMargin: 0, status: 'queued',
        job: { kind: 'manual', outputName: manual.manifest.outputName, barcode, lines: [], ...(marketplace ? { marketplace } : {}) },
      };
    });
    // Apply all items in one local queue transaction; no partial queue if one
    // order already belongs to an open fabrication batch.
    await setQueue(old => {
      let result = [...old];
      for (const item of next) {
        const existing = result.find(value => value.status !== 'ready' && value.job.barcode === item.job.barcode);
        if (existing && (!isManualQueueItem(existing) || existing.batchId || existing.batchPlan)) throw new Error('Este pedido já está vinculado à fila ou iniciou o lote. Continue pela fila principal.');
        result = existing ? result.map(value => value.id === existing.id ? { ...item, id: existing.id, job: { ...item.job, marketplace: item.job.marketplace ?? existing.job.marketplace } } : value) : [...result, item];
      }
      return result;
    });
    const index = savedQueue.current.findIndex(item => isManualQueueItem(item) && item.status !== 'ready' && item.job.barcode === next[0].job.barcode);
    setQueuePage(Math.floor(Math.max(0, index) / QUEUE_PAGE_SIZE)); setManualEditingId(undefined); setMobileSection('queue'); setTab('edit');
    const message = items.length === 1 ? 'Pedido manual adicionado à fila principal.' : `${items.length} pedidos manuais adicionados à fila principal.`;
    setMessage(message + ' Processe a fila para gerar o lote.');
    return message;
  }
  async function enqueueManual(manual: PreparedManualPdf, marketplace?: StaffPdfMarketplace) {
    return enqueueManualBatch([{ manual, marketplace }]);
  }
  async function saveQueue() {
    if (running.current || !queueReady) return;
    running.current = true; setBusy(true); setError('');
    try {
      await flushQueue();
      const items = [];
      for (const item of savedQueue.current.filter(item => item.status !== 'ready')) {
        const { requestId, job, batchId, batchPlan, csvWarning, csvRow, useBarcodeDefault } = item;
        items.push({ requestId, job,
          ...(isManualQueueItem(item) ? { kind: 'manual', manual: await serializeManualPdf(item.manual) } : {}),
          ...(batchId ? { batchId } : {}), ...(batchPlan ? { batchPlan } : {}),
          ...(useBarcodeDefault === undefined ? {} : { useBarcodeDefault }),
          ...(csvWarning ? { csvWarning } : {}), ...(csvRow ? { csvRow } : {}),
        });
      }
      const file = new Blob([JSON.stringify({ schemaVersion: 1, items }, null, 2)], { type: 'application/json' });
      if (file.size > 50 * 1024 * 1024) throw new Error('A fila excede 50 MB em JSON. Divida os pedidos em filas menores para exportar. A fila continua salva neste navegador.');
      downloadPersonalization(file, 'fila-pdfs.json');
    } catch (error) { if (alive.current) setError((error as Error).message); }
    finally { running.current = false; if (alive.current) setBusy(false); }
  }
  async function loadQueue(file: File) {
    if (running.current || !queueReady) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      if (file.size > 50 * 1024 * 1024)
        throw new Error("Envie um JSON de fila de até 50 MB.");
      const value = JSON.parse(await file.text());
      if (value?.schemaVersion !== 1 || !Array.isArray(value.items))
        throw new Error("Selecione um JSON de fila salvo na oficina.");
      await flushQueue();
      const seen = new Set(savedQueue.current.map((item) => item.requestId));
      const seenRows = new Set(
        savedQueue.current.flatMap((item) => (item.csvRow ? [csvRowKey(item.csvRow)] : [])),
      );
      const incoming: Omit<TemplateQueueItem, "id" | "base" | "fitMargin" | "status">[] = [];
      const manualItems: ManualQueueItem[] = [];
      for (const item of value.items) {
        const id = item?.requestId;
        if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id))
          throw new Error("Identificador de pedido inválido no JSON.");
        if (seen.has(id)) continue;
        seen.add(id);
        const csvRow = item.csvRow;
        if (csvRow !== undefined) {
          if (
            typeof csvRow?.sourceId !== "string" ||
            !/^[a-f0-9-]{36}$/.test(csvRow.sourceId) ||
            !Number.isInteger(csvRow.index) ||
            csvRow.index < 0 ||
            csvRow.index > 10000 ||
            (csvRow.textColumn !== undefined &&
              (!Number.isSafeInteger(csvRow.textColumn) ||
                csvRow.textColumn < 0)) ||
            (csvRow.labelMatch !== undefined && !validLabelOrderMatch(csvRow.labelMatch)) ||
            (csvRow.production !== undefined && !validProductionUnit(csvRow.production)) ||
            (csvRow.sharedWorksheet !== undefined && (csvRow.sharedWorksheet !== true || !csvRow.production)) ||
            (csvRow.textIsName !== undefined && typeof csvRow.textIsName !== "boolean") ||
            (csvRow.marketplacePending !== undefined && csvRow.marketplacePending !== true) ||
            (csvRow.observation !== undefined && (typeof csvRow.observation !== "string" || csvRow.observation.length > 2000)) ||
            (csvRow.textWarnings !== undefined &&
              (typeof csvRow.textWarnings?.blank !== "string" ||
                typeof csvRow.textWarnings?.filled !== "string" ||
                csvRow.textWarnings.blank.length > 800 ||
                csvRow.textWarnings.filled.length > 800))
          )
            throw new Error("Linha do CSV inválida no arquivo da fila.");
          const key = csvRowKey(csvRow);
          if (seenRows.has(key)) continue;
          seenRows.add(key);
        }
        if (
          item.batchId !== undefined &&
          (typeof item.batchId !== "string" ||
            !/^[a-f0-9]{32}$/.test(item.batchId))
        )
          throw new Error("Lote inválido no arquivo da fila.");
        const plan = item.batchPlan;
        if (plan !== undefined &&
          (typeof plan?.requestId !== "string" || !/^[a-f0-9-]{36}$/.test(plan.requestId) ||
            (plan.name !== undefined && (typeof plan.name !== "string" || plan.name.length > STAFF_PDF_BATCH_NAME_MAX)))) {
          throw new Error("Identificador de retomada inválido no arquivo da fila.");
        }
        if (item.kind === 'manual') {
          if (csvRow || item.job?.kind !== 'manual') throw new Error('Tipo de pedido manual inválido no JSON.');
          const manual = await readManualPdf(item.manual);
          if (item.job.barcode !== manual.manifest.manualLabel!.barcode || item.job.outputName !== manual.manifest.outputName ||
              (item.job.marketplace !== undefined && !isStaffPdfMarketplace(item.job.marketplace))) throw new Error('Os dados do pedido manual diferem da arte salva.');
          const existing = [...savedQueue.current, ...manualItems].find(entry => isManualQueueItem(entry) && entry.status !== 'ready' && entry.job.barcode === item.job.barcode);
          if (existing) throw new Error('Este rastreio manual já está na fila. Revise o pedido existente antes de carregar outra versão.');
          manualItems.push({ id: crypto.randomUUID(), requestId: id, kind: 'manual', manual, fitMargin: 0, status: 'queued',
            ...(item.batchId ? { batchId: item.batchId } : {}), ...(plan ? { batchPlan: plan } : {}),
            job: { kind: 'manual', outputName: manual.manifest.outputName, barcode: manual.manifest.manualLabel!.barcode, lines: [],
              ...(item.job.marketplace ? { marketplace: item.job.marketplace } : {}),
              ...(item.job.compoundMarker ? { compoundMarker: normalizeStaffPdfCompoundMarker(item.job.compoundMarker) } : {}),
              ...(item.job.marketplaceMarker ? { marketplaceMarker: normalizeStaffPdfCompoundMarker(item.job.marketplaceMarker) } : {}) } });
          continue;
        }
        if (item.kind !== undefined && item.kind !== 'template') throw new Error('Tipo de pedido inválido no JSON.');
        incoming.push({
          ...(item.batchId ? { batchId: item.batchId } : {}),
          ...(plan ? { batchPlan: { requestId: plan.requestId, name: plan.name } } : {}),
          useBarcodeDefault: typeof item.useBarcodeDefault === "boolean" ? item.useBarcodeDefault : undefined,
          csvWarning:
            typeof item.csvWarning === "string"
              ? item.csvWarning.slice(0, 800)
              : undefined,
          csvRow,
          requestId: id,
          job: normalizeStaffPdfJob(item.job, fonts),
        });
      }
      const library = await api.list();
      if (alive.current) setData(library);
      const sources = new Map<string, NonNullable<typeof loaded>>();
      const items: QueueItem[] = [...manualItems];
      for (const { requestId, job, batchId, batchPlan, csvWarning, csvRow, useBarcodeDefault } of incoming) {
        if (!alive.current) return;
        const base = library.bases.find((b) => b.id === job.baseId);
        const layout = library.layouts.find((t) => t.id === job.layoutId);
        if (!base || !layout)
          throw new Error(
            "Um pedido do JSON aponta para uma base ou um molde que foi excluído.",
          );
        let source = sources.get(base.id);
        if (!source) {
          source = await readBase(base);
          sources.set(base.id, source);
        }
        const stale =
          base.revision !== job.baseRevision ||
          layout.revision !== job.layoutRevision;
        items.push({
          id: crypto.randomUUID(),
          requestId,
          ...(batchId ? { batchId } : {}),
          ...(batchPlan ? { batchPlan } : {}),
          csvWarning,
          csvRow,
          job,
          base: source.base,
          original: source.original,
          fitMargin: layout.layout.fit_margin,
          useBarcodeDefault,
          status: stale ? "error" : "queued",
          ...(stale
            ? {
                error:
                  "A base ou o molde mudou. Abra este item e revise a edição.",
              }
            : {}),
        });
      }
      items.sort((a, b) => value.items.findIndex(item => item.requestId === a.requestId) - value.items.findIndex(item => item.requestId === b.requestId));
      if (alive.current) {
        await setQueue((old) => [...old, ...items]);
        setMobileSection("queue");
        setMessage(`${items.length} pedido(s) recuperado(s) do JSON da fila.`);
      }
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function choose(id: string, item?: TemplateQueueItem) {
    setMobileSection("order");
    const version = ++revision.current;
    setBaseId(id);
    setLoaded(null);
    loadLines([]);
    setEditingId(null);
    setOutputName("");
    setBarcode("");
    setBarcodeOverride(undefined);
    setError("");
    setMessage("");
    setBusy(true);
    try {
      if (!id) return;
      const b = data.bases.find((b) => b.id === id);
      if (!b) throw new Error("Base não encontrada.");
      const previousLayout =
        item && data.layouts.find((t) => t.id === item.job.layoutId);
      const source =
        item?.original && b.revision === item.base.revision
          ? { base: b, original: item.original }
          : await readBase(b);
      const layout =
        previousLayout ||
        (autoTemplate
          ? matchPdfLayout(
              staffPdfSourceName(source.base),
              source.base.pageCount,
              data.layouts,
              source.base.id,
            )
          : undefined);
      if (alive.current && version === revision.current) {
        setLoaded(source);
        setBarcode(item?.job.barcode ?? "");
        if (item) setBarcodeOverride(barcodeOverrideOf(item));
        setLayoutId(layout?.id || "");
        loadLines(
          layout
            ? item
              ? item.job.lines.map((line, index) => {
                  const restored = staffPdfFont(line.fontId, fonts)
                    ? line
                    : { ...line, fontId: STAFF_PDF_SYSTEM_FONT.id };
                  return index
                    ? { ...restored, kind: "extra" as const }
                    : fixedStaffPdfMain(layout.layout, restored);
                })
              : linesFrom(layout)
            : item
              ? structuredClone(item.job.lines)
              : [],
        );
        if (item) {
          setEditingId(item.id);
          const automaticName = layout && staffPdfDefaultFilename(
            layout.name,
            item.job.lines[0]?.text || "",
            item.job.barcode,
          );
          setOutputName(
            item.job.outputName === automaticName
              ? ""
              : item.job.outputName || "",
          );
          setMessage(
            previousLayout
              ? "Revise a edição e clique em Atualizar item da fila."
              : "O molde anterior foi excluído. Confira o molde antes de atualizar este pedido.",
          );
        }
      }
    } catch (e) {
      if (version === revision.current) setError((e as Error).message);
    } finally {
      if (alive.current && version === revision.current) setBusy(false);
    }
  }
  function updateQueuedMarketplace(row: StaffPdfCsvOrder["csvRow"], marketplace: StaffPdfMarketplace) {
    const key = csvRowKey(row);
    return setQueue(old => {
      const item = old.find(entry => entry.csvRow && csvRowKey(entry.csvRow) === key);
      if (!item || isManualQueueItem(item) || !item.csvRow || item.batchId || item.batchPlan || item.status === "ready") return old;
      const updated = {
        ...item,
        job: { ...item.job, marketplace },
        csvRow: { ...item.csvRow, marketplacePending: undefined },
      };
      return old.map(entry => entry.id === item.id ? updated : entry);
    });
  }

  async function changeQueueMarketplace(item: QueueItem, marketplace: StaffPdfMarketplace) {
    if ((!item.csvRow && !isManualQueueItem(item)) || running.current || item.batchId || item.batchPlan || item.status === "ready") return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      if (isManualQueueItem(item)) await setQueue(old => old.map(row => row.id === item.id && isManualQueueItem(row) ? { ...row, job: { ...row.job, marketplace } } : row));
      else if (item.csvRow) {
        await updateQueuedMarketplace(item.csvRow, marketplace);
        await csvImport.current?.updateMarketplace(item.csvRow, marketplace);
      }
    } catch (error) {
      if (alive.current) setError((error as Error).message);
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function process() {
    if (running.current || !queueReady) return;
    const candidates = queue.filter(item => item.status === "queued" || item.status === "error");
    if (!candidates.length) return;
    const csv = csvImport.current;
    const pending: QueueItem[] = [];
    let invalidOrigins = 0;
    for (const item of candidates) {
      const row = item.csvRow;
      if (row?.sharedWorksheet && row.marketplacePending && !item.job.marketplace && !item.batchId && !item.batchPlan) {
        invalidOrigins++; continue;
      }
      if (!row || row.sharedWorksheet || item.batchId || item.batchPlan) {
        pending.push(item);
        continue;
      }
      if (!csv?.marketplaceReady) {
        setError("Aguarde a recuperação da planilha e tente processar novamente.");
        return;
      }
      const origin = csv.readMarketplace(row);
      if (origin?.invalid || (!origin && row.marketplacePending && !item.job.marketplace)) {
        invalidOrigins++;
        continue;
      }
      pending.push(origin && origin.channel !== item.job.marketplace
        ? { ...item, job: { ...item.job, marketplace: origin.channel } }
        : item);
    }
    const originNotice = invalidOrigins
      ? "Origem pendente em " + invalidOrigins + " pedido(s) da fila. Escolha TikTok ou Shopee na revisão."
      : "";
    if (!pending.length) {
      setError(originNotice);
      return;
    }
    const pendingIds = new Set(pending.map((item) => item.id));
    running.current = true;
    stop.current = false;
    setStopRequested(false);
    setProcessing(true);
    setBusy(true);
    setError("");

    const batches = api.batches;
    const inFlight = new Set<Promise<void>>();
    const completedBatches = new Set<string>();
    const assets = createStaffPdfAssetCache();
    let successes = 0;
    const manualReady = new Set<string>();
    const archivedBatches = new Set<string>();
    const manualBatches = new Map<string, { id: string; name: string }>();
    let manualSuccesses = 0, archiveFailures = 0;
    let failures = 0;
    let disconnected = false;
    let waitingForQuota = false;
    let persistenceError: unknown;
    const canFinish = () => alive.current && generationAllowed.current && !disconnected && !persistenceError;
    const canStart = () => canFinish() && !stop.current;
    const report = (status: StaffPdfQueueProgressValue["status"]) => {
      if (!alive.current) return;
      const value = { status, total: pending.length, completed: successes, failed: failures };
      setProgress(value);
      onProgress?.(value);
    };
    const updateProgress = () => report(waitingForQuota ? "waiting" : "processing");

    async function markReady(item: QueueItem, reference: string) {
      if (!alive.current || !generationAllowed.current) return;
      await setQueue((old) => old.map((row) =>
        row.id === item.id ? { ...row, status: "ready", reference } : row,
      ));
      successes++;
      if (isManualQueueItem(item)) { manualReady.add(item.job.barcode); window.dispatchEvent(new Event("gb:manual-orders-updated")); }
      if (item.csvRow) lockedCsvRows.current.add(csvRowKey(item.csvRow));
      if (item.csvRow?.sharedWorksheet) window.dispatchEvent(new Event("gb:manual-orders-updated"));
      updateProgress();
    }

    async function markFailed(item: QueueItem, error: unknown) {
      if (!alive.current || !generationAllowed.current) return;
      const offline = wasDisconnected(error);
      disconnected ||= offline;
      if (offline) wakeProcessing.current?.();
      const message = error instanceof Error ? error.message : String(error);
      await setQueue((old) => old.map((row) => row.id === item.id
        ? { ...row, status: offline ? "queued" : "error", error: offline ? undefined : message }
        : row));
      if (!offline) failures++;
      updateProgress();
    }

    async function renderAndSave(item: QueueItem, batchId: string, recipe: StaffPdfRecipe) {
      if (recipe.item.status !== "ready") {
        if (!recipe.uploadExists) {
          const rendered = await renderStaffPdfRecipe(recipe, assets);
          if (!canFinish()) return;
          await retryStaffPdfRateLimit(() => batches!.upload(batchId, recipe.item.id, rendered), canFinish);
        }
        if (!canFinish()) return;
        await retryStaffPdfRateLimit(() => batches!.complete(batchId, recipe.item.id), canFinish);
      }
      completedBatches.add(batchId);
      await markReady(item, recipe.item.outputName);
    }

    report("processing");
    try {
      if (!navigator.onLine) throw new TypeError("Network offline");
      const current = pending.every((item) => batches && item.batchId) ? data : await api.list();
      if (alive.current) setData(current);
      // Migrate old local queue manifests before assigning an immutable batch plan.
      // Read each source archive only once, and leave incomplete items editable.
      const legacySources = new Map<string, Promise<ImportedLabel[]>>();
      const upgraded = new Map<string, PreparedManualPdf>();
      for (const [index, item] of pending.entries()) {
        if (!isManualQueueItem(item) || item.batchId || item.batchPlan) continue;
        const link = item.manual.manifest.manualLabel!;
        let units = link.unitCount;
        if (units === undefined) {
          const key = link.importId + ':' + link.revision;
          if (!legacySources.has(key)) {
            if (!api.labelCategories) throw new Error('Não foi possível conferir a quantidade da etiqueta. Abra novamente a edição do pedido manual.');
            legacySources.set(key, api.labelCategories.archive.read({ id: link.importId, revision: link.revision }));
          }
          const source = (await legacySources.get(key)!).find(page => page.number === link.number && !page.excluded && page.tracking?.barcode === link.barcode);
          units = source ? manualLabelUnitCount(source) ?? 0 : 0;
        }
        try {
          assertManualMinimumPages(units, item.manual.manifest.pages.length);
          assertManualMinimumPages(units, item.manual.project.pages.length);
        } catch (error) {
          throw new Error(`${item.job.barcode}: ${(error as Error).message} Abra Editar item da fila para recuperar as páginas faltantes.`);
        }
        if (link.unitCount === undefined) {
          const manual = { ...item.manual, manifest: { ...item.manual.manifest, manualLabel: { ...link, unitCount: units } } };
          pending[index] = { ...item, manual };
          upgraded.set(item.id, manual);
        }
      }
      if (upgraded.size) await setQueue(old => old.map(row => isManualQueueItem(row) && upgraded.has(row.id) ? { ...row, manual: upgraded.get(row.id)! } : row));
      const groups = new Map<StaffPdfMarketplace | undefined, QueueItem[]>();
      for (const item of pending) {
        if (item.batchId || item.batchPlan) continue;
        const marketplace = item.job.marketplace;
        const group = groups.get(marketplace);
        if (group) group.push(item);
        else groups.set(marketplace, [item]);
      }
      const marker = current.compoundMarker ?? DEFAULT_STAFF_PDF_COMPOUND_MARKER;
      const planned = new Map<string, QueueItem>();
      for (const [marketplace, group] of groups) {
        const repeated = staffPdfRepeatedBarcodes(group);
        const batchPlan = batches ? {
          requestId: crypto.randomUUID(),
          name: marketplace ? staffPdfMarketplaceBatchName(batchName, marketplace) : batchName.trim() || undefined,
        } : undefined;
        for (const item of group) {
          const compound = (isManualQueueItem(item) && (item.manual.manifest.manualLabel?.unitCount ?? 0) > 1) || (item.job.barcode !== undefined && repeated.has(item.job.barcode));
          const markers = { compoundMarker: compound ? marker : undefined, marketplaceMarker: marketplace && !compound ? marker : undefined };
          planned.set(item.id, isManualQueueItem(item)
            ? { ...item, ...(batchPlan ? { batchPlan } : {}), job: { ...item.job, ...markers } }
            : { ...item, ...(batchPlan ? { batchPlan } : {}), job: { ...item.job, ...markers } });
        }
      }
      if (batches && planned.size) {
        await setQueue(old => old.map(item => planned.get(item.id) ?? item));
      }
      const batchIds = new Map<string, string>();
      const attemptLimit = batches ? BATCH_ATTEMPTS_PER_WINDOW : 20;
      for (const item of savedQueue.current.filter((row) => pendingIds.has(row.id))) {
        if (inFlight.size >= BATCH_RENDER_LIMIT) await Promise.race(inFlight);
        if (!canStart()) break;
        if (!navigator.onLine) {
          disconnected = true;
          break;
        }
        attempts.current = attempts.current.filter((time) => Date.now() - time < GENERATION_WINDOW_MS);
        if (attempts.current.length >= attemptLimit) {
          waitingForQuota = true;
          updateProgress();
          setMessage("Aguardando o limite de geração para continuar a fila.");
          await new Promise<void>((resolve) => {
            const timer = window.setTimeout(resolve, GENERATION_WINDOW_MS - (Date.now() - attempts.current[0]));
            wakeProcessing.current = () => {
              window.clearTimeout(timer);
              resolve();
            };
          });
          wakeProcessing.current = undefined;
          waitingForQuota = false;
          if (!canStart()) break;
          attempts.current = attempts.current.filter((time) => Date.now() - time < GENERATION_WINDOW_MS);
          setMessage("");
          updateProgress();
        }
        await setQueue((old) => old.map((row) => row.id === item.id
          ? { ...row, status: "processing", error: undefined } : row));
        if (!canStart()) break;
        try {
          if (isManualQueueItem(item)) {
            if (!batches?.addManual || !api.generateFree) throw new Error('A geração de pedidos manuais não está disponível nesta sessão.');
            let batchId = item.batchId;
            if (!batchId) {
              const plan = item.batchPlan!;
              batchId = batchIds.get(plan.requestId);
              if (!batchId) {
                batchId = (await retryStaffPdfRateLimit(() => batches.create(plan.requestId, plan.name, item.job.marketplace), canFinish)).id;
                batchIds.set(plan.requestId, batchId);
              }
              await setQueue(old => old.map(row => row.id === item.id ? { ...row, batchId } : row));
            }
            if (!canStart()) break;
            const manual = await renderManualQueueItem(item);
            await setQueue(old => old.map(row => row.id === item.id && isManualQueueItem(row) ? { ...row, manual } : row));
            if (!canStart()) break;
            attempts.current.push(Date.now());
            const document = await retryStaffPdfRateLimit(() => api.generateFree!(manual.manifest, manual.pdf, item.requestId), canFinish);
            if (!canFinish()) break;
            const attached = await retryStaffPdfRateLimit(() => batches.addManual!(batchId, document.id, item.job.marketplace), canFinish);
            completedBatches.add(batchId);
            await markReady(item, attached.outputName);
            continue;
          }
          const b = current.bases.find((base) => base.id === item.job.baseId);
          const t = current.layouts.find((layout) => layout.id === item.job.layoutId);
          if (!(batches && item.batchId) &&
              (!b || b.revision !== item.job.baseRevision || !t || t.revision !== item.job.layoutRevision)) {
            throw new Error("A base ou o molde mudou. Edite este item novamente.");
          }
          let effectiveJob = batches ? item.job : (planned.get(item.id) as TemplateQueueItem | undefined)?.job ?? item.job;
          if (!item.batchId && isCsvName(item.csvRow)) {
            const [main, ...extras] = effectiveJob.lines;
            const text = formatStaffPdfPersonName(main.text);
            if (text !== main.text) {
              const { outputName, barcode } = effectiveJob;
              effectiveJob = {
                ...effectiveJob,
                lines: [{ ...main, text }, ...extras],
                outputName: t && outputName === staffPdfDefaultFilename(t.name, main.text, barcode)
                  ? staffPdfDefaultFilename(t.name, text, barcode)
                  : outputName,
              };
            }
          }
          if (!item.batchId && effectiveJob.barcode && effectiveJob.barcodeVersion === STAFF_BARCODE_VERSION) {
            effectiveJob = {
              ...effectiveJob,
              barcodeSize: barcodeOverrideOf(item) ?? current.barcodeDefault ?? STAFF_PDF_BARCODE_DEFAULT,
            };
          }
          if (batches) {
            const job = item.batchId ? effectiveJob : normalizeStaffPdfJob({
              ...effectiveJob,
              outputName: effectiveJob.outputName || staffPdfDefaultFilename(
                t?.name || item.base.name, effectiveJob.lines[0]?.text || "", effectiveJob.barcode,
              ),
            }, fonts);
            let batchId = item.batchId;
            if (!batchId) {
              const plan = item.batchPlan!;
              batchId = batchIds.get(plan.requestId);
              if (!batchId) {
                batchId = (await retryStaffPdfRateLimit(() => batches.create(plan.requestId, plan.name, job.marketplace), canFinish)).id;
                batchIds.set(plan.requestId, batchId);
              }
              if (!alive.current || !generationAllowed.current) break;
              if (item.csvRow) lockedCsvRows.current.add(csvRowKey(item.csvRow));
              await setQueue((old) => old.map((row) => row.id === item.id ? { ...row, batchId, job } : row));
            }
            if (!canStart()) break;
            attempts.current.push(Date.now());
            // Firestore assigns the final PDF order when each recipe is registered.
            const recipe = await retryStaffPdfRateLimit(() => batches.save(batchId, job, item.requestId, item.csvRow?.production), canFinish);
            if (!canFinish()) break;
            const task = renderAndSave(item, batchId, recipe)
              .catch((error) => markFailed(item, error))
              .catch((error) => {
                persistenceError = error;
                wakeProcessing.current?.();
              });
            inFlight.add(task);
            void task.then(() => inFlight.delete(task));
          } else {
            const initial = await api.initial(effectiveJob.baseId, effectiveJob.lines[0]?.text || "");
            if (initial) initial.sizePercent = staffPdfInitialSize(t?.layout) ?? initial.sizePercent;
            const blob = await exportStaffPdf(
              item.original ?? await api.baseFile(item.job.baseId), effectiveJob, fonts, item.fitMargin, initial,
            );
            if (!canFinish()) break;
            attempts.current.push(Date.now());
            const doc = await api.generate(effectiveJob, blob, item.requestId);
            await markReady(item, doc.reference);
          }
        } catch (error) {
          await markFailed(item, error);
        }
      }
      await Promise.all(inFlight);
      if (persistenceError) throw persistenceError;
      if (alive.current && generationAllowed.current) {
        const interrupted = (item: QueueItem) => pendingIds.has(item.id) && item.status === "processing";
        await setQueue((old) => old.some(interrupted)
          ? old.map((item) => interrupted(item) ? { ...item, status: "queued" } : item) : old);
      }
      if (batches && completedBatches.size && canStart()) {
        setMessage("Consolidando PDFs e preparando o ZIP do lote…");
        for (const batchId of completedBatches) {
          if (!canStart()) break;
          try {
            // The shared ZIP compositor also creates the joined PDF (including manual artwork).
            const delivery = await loadStaffPdfArchive(batches, batchId, { active: canStart });
            if (!delivery) throw new Error("Consolidado indisponível.");
            archivedBatches.add(batchId);
          } catch {
            // Individual PDFs remain attached to this same batch. Retrying from history
            // rebuilds the archive without rendering or attaching orders a second time.
            archiveFailures++;
          }
        }
        // Individual PDFs are not a completion receipt. Count only orders confirmed by the server after consolidation.
        if (manualReady.size && api.manualOrders) {
          const result = await api.manualOrders.lookup([...manualReady]).catch(() => undefined);
          if (result) for (const item of savedQueue.current) {
            if (!isManualQueueItem(item) || !manualReady.has(item.job.barcode) || !result[item.job.barcode]?.done || !item.batchId || !archivedBatches.has(item.batchId)) continue;
            manualSuccesses++;
            manualBatches.set(item.batchId, { id: item.batchId, name: item.batchPlan?.name || (item.job.marketplace ? STAFF_PDF_MARKETPLACE_LABELS[item.job.marketplace] : "Lote de fabricação") });
          }
        }
        window.dispatchEvent(new Event("gb:manual-orders-updated"));
      }
      if (alive.current) {
        setBatchRevision((old) => old + 1);
        if (manualSuccesses) {
          setManualArchiveError("");
          setManualCompleted({ count: manualSuccesses, batches: [...manualBatches.values()] });
        }
        report(disconnected || stop.current || !generationAllowed.current ? "paused" : archiveFailures ? "error" : "completed");
        await onGenerated().catch(() => undefined);
        const archiveNotice = archiveFailures ? archiveFailures + " lote(s) com consolidação pendente. Os PDFs foram preservados no lote; abra Lotes anteriores e use Baixar PDF unido ou Baixar ZIP completo para concluir." : "";
        if (originNotice || archiveNotice) setError([originNotice, archiveNotice].filter(Boolean).join(" "));
        setMessage(
          disconnected
            ? `${successes} documento(s) concluído(s). A conexão foi interrompida. Use Continuar lote quando voltar.`
            : `${successes} documento(s) ${archiveFailures ? "salvo(s)" : "concluído(s)"}. ${stop.current ? "A fila foi pausada. " : ""}Veja os arquivos em Lotes anteriores.`,
        );
      }
    } catch (error) {
      persistenceError = error;
      await Promise.all(inFlight);
      if (wasDisconnected(error)) {
        report("paused");
        if (alive.current) setMessage("Sem conexão. Volte à fila para continuar quando a internet retornar.");
      } else {
        report("error");
        if (alive.current) setError((error as Error).message);
      }
    } finally {
      running.current = false;
      if (alive.current) {
        setBusy(false);
        setProcessing(false);
      }
    }
  }
  async function add() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      if (!loaded || !mold) throw new Error("Escolha uma base e um molde.");
      const csvRow = editingItem?.csvRow;
      const nameField = isCsvName(csvRow);
      const textLines = nameField
        ? lines.map((line, index) => index === 0 ? { ...line, text: formatStaffPdfPersonName(line.text) } : line)
        : lines;
      const item = queueItem(
        loaded,
        mold,
        textLines,
        outputName,
        editingId ?? undefined,
        barcode,
        !!(editingItem?.csvRow || editingItem?.job.allowEmptyText) &&
          !lines.some((line) => line.text.trim()),
        barcodeOverride,
        editingItem?.job.marketplace,
      );
      if (csvRow) {
        const text = item.job.lines[0].text;
        const blank = !text.trim();
        const legacyWarning = editingItem.csvWarning;
        const csvWarning = csvRow.textWarnings
          ? csvRow.textWarnings[blank ? "blank" : "filled"]
          : blank
            ? legacyWarning
            : legacyWarning
                ?.split(", ")
                .filter((label) => label.toLowerCase() !== "nome")
                .join(", ");
        Object.assign(item, { csvRow: nameField ? { ...csvRow, textIsName: true } : csvRow, csvWarning });
      }
      await setQueue((old) =>
        editingId
          ? old.map((q) => (q.id === editingId ? item : q))
          : [...old, item],
      );
      if (item.csvRow && editingItem && item.job.lines[0].text !== editingItem.job.lines[0].text) {
        csvImport.current?.updateText(item.csvRow, item.job.lines[0].text);
      }
      loadLines(linesFrom(mold));
      setOutputName("");
      setBarcode("");
      setBarcodeOverride(undefined);
      setEditingId(null);
      setMobileSection("queue");
      setMessage(
        editingId
          ? "Pedido atualizado na fila."
          : "Arquivo adicionado à fila para revisão.",
      );
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const move = React.useCallback(
    (id: string, x: number, y: number, orientation: PdfTextLayout) =>
      setLines((old) =>
        old.map((line) =>
          line.id === id && line.kind === "extra"
            ? { ...line, [orientation]: { ...line[orientation], x, y } }
            : line,
        ),
      ),
    [],
  );
  function updateMain(patch: Partial<StaffPdfLine>) {
    setLines(([main, ...extras]) =>
      main ? [{ ...main, ...patch }, ...extras] : [],
    );
  }
  function addLine() {
    if (!mold || !loaded) return;
    const line = newPdfLine(mold.layout, fonts, lines.length);
    line.kind = "extra";
    line.text = `Texto ${lines.length + 1}`;
    const dimensions = loaded.base.pages;
    for (const [orientation, index] of [
      ["portrait", 0],
      ["landscape", 2],
    ] as const) {
      const page = dimensions[index];
      if (!page) continue;
      const width = Math.ceil(
        ((orientation === "portrait" ? page.width : page.height) *
          STAFF_PDF_DPI) /
          72,
      );
      const height = Math.ceil(
        ((orientation === "portrait" ? page.height : page.width) *
          STAFF_PDF_DPI) /
          72,
      );
      const box = line[orientation];
      box.width = Math.min(box.width, width);
      box.height = Math.min(box.height, height);
      box.x = Math.round((width - box.width) / 2);
      box.y = Math.round((height - box.height) / 2);
    }
    setLines((old) => [...old, line]);
    setSelected(line.id);
  }
  function chooseLayout(id: string) {
    const layout = data.layouts.find((item) => item.id === id);
    setLayoutId(id);
    if (layout && id !== layoutId) {
      const oldExtraIds = new Set(mold?.layout.extra_lines?.map((line) => line.id));
      const next = linesFrom(layout, lines[0]?.text || "");
      const manual = lines.slice(1).filter((line) => !oldExtraIds.has(line.id) &&
        !next.some((definition) => definition.id === line.id));
      loadLines([
        ...next,
        ...manual.slice(0, STAFF_PDF_MAX_LINES - next.length),
      ]);
    }
  }
  function updateLine(id: string, patch: Partial<StaffPdfLine>) {
    setLines((old) =>
      old.map((line) => {
        if (line.id !== id) return line;
        return mold && line.kind === "main"
          ? fixedStaffPdfMain(mold.layout, { ...line, ...patch })
          : { ...line, ...patch };
      }),
    );
  }
  function openBarcodeEditor(target: BarcodeEditorTarget) {
    if (typeof target === "object" && isManualQueueItem(target)) return;
    const item = typeof target === "object" ? target : undefined;
    const override = item ? barcodeOverrideOf(item) : target === "draft" ? barcodeOverride : undefined;
    setBarcodeDraft(item ? item.job.barcode ?? "" : barcode);
    setBarcodeSizeDraft(override ?? barcodeDefault);
    setBarcodeInherits(!override);
    setError("");
    setBarcodeEditor(target);
  }
  async function applyBarcode(resetDefault = false) {
    if (!barcodeEditor || running.current) return;
    running.current = true;
    setBusy(true);
    try {
      if (barcodeEditor === "default") {
        const size = normalizeStaffBarcodeSize(resetDefault ? STAFF_PDF_BARCODE_DEFAULT : barcodeSizeDraft);
        const barcodeDefault = await api.saveBarcodeDefault(size);
        setData((current) => ({ ...current, barcodeDefault }));
        setMessage("Padrão de código de barras atualizado.");
      } else {
        const code = barcodeDraft.trim() ? normalizeStaffBarcode(barcodeDraft) : undefined;
        const override = code && !barcodeInherits ? normalizeStaffBarcodeSize(barcodeSizeDraft) : undefined;
        const item = typeof barcodeEditor === "object" && isTemplateQueueItem(barcodeEditor) ? barcodeEditor : undefined;
        const base = item?.base ?? loaded?.base;
        if (code) {
          for (const [index, page] of (base?.pages ?? []).entries()) {
            if (index === 0 || (base?.pageCount === 4 && index === 2))
              staffBarcodeBoxes(page.width, page.height, code, STAFF_BARCODE_VERSION, override ?? barcodeDefault);
          }
        }
        if (item) {
          const name = data.layouts.find(({ id }) => id === item.job.layoutId)?.name ?? item.base.name;
          const text = item.job.lines[0]?.text || "";
          const automaticName = staffPdfDefaultFilename(name, text, item.job.barcode);
          await setQueue((queue) => queue.map((row) =>
            row.id === item.id && isTemplateQueueItem(row) ? {
              ...row,
              useBarcodeDefault: !override,
              job: {
                ...row.job,
                barcode: code,
                compoundMarker: undefined,
                barcodeVersion: code ? STAFF_BARCODE_VERSION : undefined,
                barcodeSize: override,
                outputName: !row.job.outputName || row.job.outputName === automaticName
                  ? staffPdfDefaultFilename(name, text, code) : row.job.outputName,
              },
            } : row,
          ));
        }
        if (!item || item.id === editingId) {
          setBarcode(code ?? "");
          setBarcodeOverride(override);
        }
      }
      setError("");
      setBarcodeEditor(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const main = lines[0];
  return (
    <section className="staff-pdf-workspace space-y-5 rounded-2xl border border-gray-800 p-4 sm:p-6">
      <div>
        <h3 className="text-xl font-bold">Oficina de PDFs</h3>

      </div>
      {compact && <label className="grid gap-1 text-xs text-gray-400">Área de PDFs<select aria-label="Área de PDFs" className="ui-field w-full border border-gray-700 bg-black text-white" value={tab} disabled={busy} onChange={event => { const value = event.target.value as typeof tab; if (value === 'manual') setManualOpened(true); if (value === 'free') setFreeOpened(true); setTab(value); }}>
        {canGenerate && <option value="edit">Edição e fila</option>}{canManage && <option value="library">Bases e moldes</option>}{canGenerate && <><option value="csv">{hasSharedWorksheet ? "Fazer planilha" : "Planilha e CSV"}</option><option value="observations">Pedidos em Observação</option><option value="manual">Pedidos manuais</option><option value="free">Editor livre</option></>}
      </select></label>}
      <nav
        aria-label="Ferramentas PDF da equipe" hidden={compact}
        className="flex flex-wrap gap-2"
      >
        {canGenerate && (
          <button
            disabled={busy}
            onClick={() => setTab("edit")}
            aria-pressed={tab === "edit"}
            className="ui-button ui-button--secondary"
          >
            Edição e fila
          </button>
        )}
        {canManage && (
          <button
            disabled={busy}
            onClick={() => setTab("library")}
            aria-pressed={tab === "library"}
            className="ui-button ui-button--secondary"
          >
            Bases e moldes
          </button>
        )}
        {canGenerate && (
          <button
            disabled={busy}
            onClick={() => setTab("csv")}
            aria-pressed={tab === "csv"}
            className="ui-button ui-button--secondary"
          >
            {hasSharedWorksheet ? "Fazer planilha" : "Planilha e CSV"}
          </button>
        )}
        {canGenerate && <button type="button" disabled={busy} onClick={() => setTab("observations")}
          aria-pressed={tab === "observations"} className="ui-button ui-button--secondary">
          Pedidos em Observação
        </button>}
        {canGenerate && <button type="button" disabled={busy} onClick={() => { setManualOpened(true); setTab("manual"); }}
          aria-pressed={tab === "manual"} className="ui-button ui-button--secondary">Pedidos manuais</button>}
        {canGenerate && <button type="button" disabled={busy} onClick={() => { setFreeOpened(true); setTab("free"); }}
          aria-pressed={tab === "free"} className="ui-button ui-button--secondary ml-auto">
          Editor livre
        </button>}
        <button
          disabled={busy || refreshing || worksheetLoading}
          onClick={() => void refreshWorkshop()}
          title={canGenerate ? "Recarrega bases, moldes, pedidos, vínculos e PDFs salvos" : "Recarrega bases e moldes"}
          className="ui-button ui-button--secondary"
        >
          {refreshing ? "Atualizando oficina…" : "Atualizar oficina"}
        </button>
      </nav>
      {lastRefresh && <p role="status" className="text-xs text-gray-400">{lastRefresh}</p>}
      {(error || queueError || batchDraft.error) && (
        <p role="alert" className="text-red-300">
          {queueError || batchDraft.error || error}
        </p>
      )}
      {message && (
        <p role="status" className="text-green-300">
          {message}
        </p>
      )}
      {data.truncated && (
        <p className="text-amber-300">
          A biblioteca excede os limites da listagem. Refine o cadastro antes de
          adicionar mais itens.
        </p>
      )}
      {progress && <StaffPdfQueueProgress value={progress} />}
      {manualPreview && <EditorModal wide title="Arte do pedido manual" closeLabel="Fechar arte do pedido" doneLabel="Voltar à fila" footerText={manualPreview.job.outputName} onClose={() => setManualPreview(undefined)}><StaffPdfPreview original={manualPreview.manual.pdf} pageCount={manualPreview.manual.manifest.pages.length} lines={[]} fonts={fonts} fitMargin={0} /></EditorModal>}
      {manualCompleted && <EditorModal title="Pedido Feito" closeLabel="Fechar confirmação do pedido" doneLabel="Voltar à fila" footerText="Os consolidados também ficam em Lotes anteriores." busy={busy || manualArchiveBusy} onClose={() => setManualCompleted(undefined)}>
        <div className="space-y-3">
          <p>{manualCompleted.count} pedido(s) manual(is) com lote de fabricação concluído.</p>
          {manualCompleted.batches.map(batch => <div key={batch.id} className="space-y-2 rounded-lg border border-gray-700 p-3">
            <p className="text-sm font-medium">{batch.name}</p>
            <div className="flex flex-wrap gap-2">
              <button className="ui-button ui-button--primary" disabled={busy || manualArchiveBusy} onClick={() => void downloadManualArchive(batch.id, "pdf")}>Baixar PDF unido</button>
              <button className="ui-button ui-button--secondary" disabled={busy || manualArchiveBusy} onClick={() => void downloadManualArchive(batch.id, "zip")}>Baixar ZIP completo</button>
            </div>
          </div>)}
          {manualArchiveBusy && <p role="status" className="text-sm text-gray-400">Recuperando o consolidado…</p>}
          {manualArchiveError && <p role="alert" className="text-sm text-red-300">{manualArchiveError}</p>}
        </div>
      </EditorModal>}
      {manualOpened && canGenerate && <div hidden={!visible || tab !== "manual"}>
        <React.Suspense fallback={<p role="status">Abrindo pedidos manuais…</p>}>{manualEditing ? <div className="space-y-4"><button className="ui-button ui-button--secondary" onClick={() => setManualEditingId(undefined)}>Voltar aos pedidos manuais</button><FreePdfEditor key={manualEditing.requestId} owner={storageOwner} fonts={fonts} api={api} draftKey={"queue-edit:" + manualEditing.requestId} initialProject={manualEditing.manual.project} manualLabel={manualEditing.manual.manifest.manualLabel} onQueue={manual => enqueueManual(manual, manualEditing.job.marketplace)} /></div> : <WorkshopManualOrders canOperateCheckout={canOperateCheckout} active={visible && tab === "manual" && !manualEditing} api={api} fonts={fonts} owner={storageOwner} onQueue={enqueueManualBatch} queuedBarcodes={queue.map(item => labelBarcode(item.job.barcode ?? "")).filter(Boolean)} automaticQueuedBarcodes={queue.filter(item => !isManualQueueItem(item)).map(item => labelBarcode(item.job.barcode ?? "")).filter(Boolean)} />}</React.Suspense>
      </div>}
      {freeOpened && canGenerate && (
        <div hidden={!visible || tab !== "free"}><React.Suspense fallback={<p role="status">Abrindo editor livre…</p>}>
          {observationWork ? <div className="space-y-3">
            <div className="flex flex-wrap gap-3 items-center"><button className="ui-button ui-button--secondary" disabled={observationEditorBusy}
              onClick={() => { setObservationWork(undefined); setTab("observations"); }}>Voltar aos pedidos em observação</button>
              <span>{observationWork.job.link.unitCount} unidade(s) · {observationWork.job.link.barcode}</span></div>
            {observationWork.notes.length > 0 && <div className="rounded-lg border border-gray-700 p-3 whitespace-pre-wrap"><strong>Observações do pedido</strong>{observationWork.notes.map((note, i) => <p key={i}>{note}</p>)}</div>}
            <ManualWorkstationEditor key={observationWork.job.draftKey} work={[observationWork.job]} fonts={fonts} api={api} owner={storageOwner} onBusyChange={setObservationEditorBusy}
              onQueue={async items => { const message = await enqueueManualBatch(items.map(manual => ({ manual, marketplace: observationWork.marketplace }))); await observationWork.onQueued(); setObservationWork(undefined); return message; }} />
          </div> : <FreePdfEditor owner={storageOwner} fonts={fonts} api={api} />}
        </React.Suspense></div>
      )}
      {visible && tab === "library" && canManage && (
        <StaffPdfLibraryEditor
          data={data}
          api={api}
          fonts={fonts}
          reload={async () => { await reload(); worksheetDirty.current = true; window.dispatchEvent(new Event("gb:manual-orders-updated")); }}
        />
      )}
      {canGenerate && hasSharedWorksheet && tab === "csv" && visible && <>
        <WorkshopWorksheet api={api} active={visible} disabled={busy || !queueReady || refreshing}
          orders={sharedOrders} setOrders={setSharedOrders} loading={worksheetLoading} loadError={worksheetError}
          queued={new Set(queue.flatMap(item => item.csvRow?.production ? [worksheetUnitIdentity(item.csvRow.production.barcode, item.csvRow.production.unitKey)] : []))}
          onAdd={importOrders} onReview={() => { setTab("edit"); setMobileSection("queue"); }}
          onReviewDates={async (orders, days, name, confirmReplace) => {
            if (!csvImport.current) throw new Error("Aguarde a abertura da revisão CSV.");
            const excluded = new Set(savedQueue.current.flatMap(item => item.csvRow?.production
              ? [worksheetUnitIdentity(item.csvRow.production.barcode, item.csvRow.production.unitKey)] : []));
            if (await csvImport.current.reviewWorksheet(orders, days, name, excluded, confirmReplace)) setLegacyCsv(true);
          }} batchName={batchName} />
        <button type="button" className="ui-button ui-button--secondary" aria-expanded={legacyCsv} onClick={() => setLegacyCsv(value => !value)}>{legacyCsv ? "Fechar revisão CSV" : "Revisão CSV"}</button>
      </>}
      {canGenerate && (
        <div hidden={(tab !== "csv" && tab !== "observations") || (tab === "csv" && hasSharedWorksheet && !legacyCsv)}>
          <StaffPdfCsvImport
            ref={csvImport}
            labels={api.labelCategories}
            production={api.production}
            queuedBarcodes={queue.map(item=>item.job.barcode??"")}
            onLabelMatches={async (matches:LabelMatches,checkedAt:number,incomplete:boolean)=>{
              await setQueue(old=>{
                let changed=false;
                const next=old.map(item=>{
                  const barcode=labelBarcode(item.job.barcode??""),labels=matches[barcode];
                  if(isManualQueueItem(item) || !item.csvRow || !labels) return item;
                  changed=true;
                  return {...item,csvRow:{...item.csvRow,labelMatch:{barcode,labels,checkedAt,...(incomplete?{incomplete:true as const}:{})}}};
                });
                return changed?next:old;
              });
            }}
            data={data}
            sharedOrders={sharedOrders}
            sharedLoading={worksheetLoading || refreshing}
            sharedError={worksheetError}
            fonts={fonts}
            busy={busy || !queueReady}
            hideWorkbook={hasSharedWorksheet}
            visible={visible && tab === "csv" && (!hasSharedWorksheet || legacyCsv)}
            observationsVisible={visible && tab === "observations"}
            manualOrders={api.manualOrders}
            fallback={{ baseId: loaded?.base.id || "", layoutId }}
            onAdd={importOrders}
            onFreeEdit={openObservationEditor}
            onReviewQueue={() => { setTab("edit"); setMobileSection("queue"); }}
            onReviseRow={reviseCsvRow}
            onDeleteRows={deleteCsvRows}
            onMarketplace={updateQueuedMarketplace}
            reviewRequest={csvReview}
            storageOwner={storageOwner}
            queuedRows={queuedRows}
            lockedOrigins={new Set([
              ...lockedCsvRows.current,
              ...queue.flatMap(item => item.csvRow && (item.batchId || item.batchPlan || item.status === "ready")
                ? [csvRowKey(item.csvRow)] : []),
            ])}
          />
        </div>
      )}
      {visible && tab === "edit" && canGenerate && (
        <>
          {compact && <div role="tablist" aria-label="Editor e fila no celular" className="mobile-workspace-tabs">
            {([['order', 'Pedido'], ['preview', 'Prévia'], ['queue', `Fila · ${queue.length}`]] as const).map(([panel, label]) => <button type="button" role="tab" key={panel} aria-selected={mobileSection === panel} onClick={() => setMobileSection(panel)}>{label}</button>)}
          </div>}
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(17rem,1fr)_minmax(0,2fr)]">
            <div hidden={compact && mobileSection === "preview"} className="min-w-0 space-y-4 rounded-xl border border-gray-800 p-4 lg:max-h-[75vh] lg:overflow-y-auto">
              <div hidden={compact && mobileSection === "queue"} className="space-y-4">
              <h4 className="text-base font-bold">Configuração do pedido</h4>
              <label className="block text-sm">
                Nome do arquivo final (opcional)
                <input
                  disabled={busy}
                  className={input}
                  maxLength={124}
                  value={outputName}
                  placeholder={loaded?.base.name}
                  onChange={(e) => setOutputName(e.target.value)}
                />
              </label>
              <div className="grid min-w-0 gap-3 text-sm">
                <div className="flex items-end gap-2">
                  <label className="min-w-0 flex-1">
                    Base PDF
                    <select
                      aria-label="Base PDF da equipe"
                      disabled={busy}
                      value={baseId}
                      onChange={(e) => void choose(e.target.value)}
                      className={input}
                    >
                      <option value="">Selecione o PDF</option>
                      {data.bases.map((base) => (
                        <option key={base.id} value={base.id}>
                          {base.name} ·{" "}
                          {base.category ||
                            (base.source === "internal"
                              ? "Sem categoria"
                              : "Produtos")}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    aria-label="Buscar base PDF"
                    title="Buscar base PDF"
                    disabled={busy}
                    className="ui-button ui-button--secondary disabled:opacity-40"
                    onClick={() => setPicker("base")}
                  >
                    <Search aria-hidden="true" size={20} />
                  </button>
                </div>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={autoTemplate}
                    disabled={busy}
                    onChange={(e) => setAutoTemplate(e.target.checked)}
                  />
                  Selecionar molde pelo nome da base
                </label>
                <div className="flex items-end gap-2">
                  <label className="min-w-0 flex-1">
                    Molde PDF
                    <select
                      aria-label="Molde PDF da equipe"
                      disabled={busy || !loaded}
                      value={layoutId}
                      onChange={(e) => chooseLayout(e.target.value)}
                      className={input}
                    >
                      <option value="">Selecione o molde</option>
                      {compatibleMolds.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    aria-label="Buscar molde PDF"
                    title="Buscar molde PDF"
                    disabled={busy || !loaded}
                    className="ui-button ui-button--secondary disabled:opacity-40"
                    onClick={() => setPicker("layout")}
                  >
                    <Search aria-hidden="true" size={20} />
                  </button>
                </div>
              </div>
              {loaded && !mold && (
                <p
                  role="alert"
                  className="rounded-lg bg-amber-950 p-3 text-sm text-amber-200"
                >
                  Este PDF não possui um molde associado. Escolha um template
                  existente ou peça a alguém com permissão de moldes para criar
                  um antes de prosseguir.
                </p>
              )}
              {mold &&
                mold.layout.font_name &&
                !layoutFont(mold.layout, fonts) && (
                  <p role="status" className="text-sm text-amber-200">
                    Fonte {mold.layout.font_name} não encontrada, por favor
                    cadastre a fonte nas configurações de fontes para que o
                    sistema possa utilizá-la.
                    {main?.fontId === STAFF_PDF_SYSTEM_FONT.id &&
                      " Usando a fonte padrão do sistema."}
                  </p>
                )}
              {main && mold && (
                <div className="space-y-3 text-sm">
                  <label className="block">
                    Texto principal
                    <textarea
                      disabled={busy}
                      value={main.text}
                      maxLength={500}
                      rows={2}
                      onChange={(e) => updateMain({ text: e.target.value })}
                      className={input}
                    />
                  </label>
                  <button
                    disabled={busy || lines.length >= STAFF_PDF_MAX_LINES}
                    type="button"
                    className="admin-primary-action disabled:opacity-40"
                    onClick={addLine}
                  >
                    Adicionar linha de texto
                  </button>
                  {lines.length > 1 && (
                    <ul className="space-y-1">
                      {lines.slice(1).map((line, index) => (
                        <li key={line.id} className="flex min-w-0 gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            className="min-w-0 flex-1 truncate rounded border border-gray-700 p-2 text-left"
                            onClick={() => {
                              setSelected(line.id);
                            }}
                          >
                            {line.text || `Linha ${index + 2}`}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            className="px-2 text-red-300"
                            aria-label={`Remover linha ${index + 2}`}
                            onClick={() => {
                              setLines((old) =>
                                old.filter((l) => l.id !== line.id),
                              );
                              if (selected === line.id) setSelected(main.id);
                            }}
                          >
                            Remover
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <button
                type="button"
                disabled={busy || !loaded}
                className="ui-button ui-button--secondary"
                onClick={() => openBarcodeEditor("draft")}
              >
                Editar código de barras
              </button>
              <button
                type="button"
                disabled={busy}
                className="ui-button ui-button--secondary"
                onClick={() => openBarcodeEditor("default")}
              >
                Editar código de barras padrão
              </button>
              {barcode && (
                <p className="break-all text-xs text-gray-400">{barcode}</p>
              )}
              <button
                type="button"
                disabled={busy}
                className="ui-button ui-button--secondary"
                onClick={() => setTab("csv")}
              >
                {hasSharedWorksheet ? "Adicionar pedidos da planilha" : "Importar CSV ou XLSX"}
              </button>
              </div>
              <section hidden={compact && mobileSection !== "queue"} className="space-y-3 border-t border-gray-800 pt-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h4 className="text-lg font-bold">
                    Fila principal · {queue.length}
                  </h4>
                  {queue.length > 0 && (
                    <button
                      type="button"
                      className="rounded-md px-2 py-1 text-xs text-red-300 hover:bg-red-950 disabled:opacity-40"
                      disabled={busy}
                      onClick={() => setClearQueue(true)}
                    >
                      Excluir fila atual
                    </button>
                  )}
                  {queue.some((q) => q.status === "ready") && (
                    <button
                      type="button"
                      className="text-xs text-gray-300"
                      disabled={busy}
                      onClick={() =>
                        void setQueue((old) =>
                          old.filter((q) => q.status !== "ready"),
                        ).catch(() => undefined)
                      }
                    >
                      Limpar concluídos
                    </button>
                  )}
                </div>
                <p className="text-xs text-gray-400">
                  {storageOwner
                    ? "Revise os pedidos e processe a fila para gerar o lote."
                    : "Revise os arquivos antes de processar a fila."}
                </p>
                {!queueReady && !queueError && (
                  <p role="status" className="text-sm text-gray-400">Recuperando fila salva…</p>
                )}
                {queueReady && !queue.length && (
                  <p className="text-sm text-gray-400">
                    Nenhum arquivo na fila.
                  </p>
                )}
                {lastQueuePage > 0 && (
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <button
                      type="button"
                      disabled={visibleQueuePage === 0}
                      onClick={() => setQueuePage(visibleQueuePage - 1)}
                    >
                      Página anterior da fila
                    </button>
                    <span>
                      Página {visibleQueuePage + 1} de {lastQueuePage + 1}
                    </span>
                    <button
                      type="button"
                      disabled={visibleQueuePage === lastQueuePage}
                      onClick={() => setQueuePage(visibleQueuePage + 1)}
                    >
                      Próxima página da fila
                    </button>
                  </div>
                )}
                {queue
                  .slice(
                    visibleQueuePage * QUEUE_PAGE_SIZE,
                    (visibleQueuePage + 1) * QUEUE_PAGE_SIZE,
                  )
                  .map((item) => (
                    <article
                      key={item.id}
                      className="space-y-2 rounded-xl border border-gray-800 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <h5 className="break-words font-bold">
                          {item.job.outputName || (isTemplateQueueItem(item) ? item.base.name : "Pedido manual")}
                        </h5>
                        <span className="text-xs text-gray-400">
                          {
                            {
                              queued: "Na fila",
                              processing: "Processando",
                              ready: "Concluído",
                              error: "Precisa de ajuste",
                            }[item.status]
                          }
                        </span>
                      </div>
                      <p className="break-words text-sm">
                        {item.job.lines.map((line) => line.text).filter(Boolean).join(" / ")}
                      </p>
                      {item.job.marketplace && (
                        <p className="text-xs text-gray-300">Origem · {STAFF_PDF_MARKETPLACE_LABELS[item.job.marketplace]}</p>
                      )}
                      {(item.csvRow || isManualQueueItem(item)) && !item.batchId && !item.batchPlan && item.status !== "ready" && (
                        <label className="block w-fit text-xs text-gray-300">
                          Origem do pedido
                          <StaffPdfMarketplaceSelect label="Origem do pedido" value={item.job.marketplace}
                            pending={item.csvRow?.marketplacePending} disabled={busy}
                            onChange={marketplace => void changeQueueMarketplace(item, marketplace)} />
                        </label>
                      )}
                      {(item.csvWarning || item.job.allowEmptyText) && (
                        <p className="break-words text-xs text-amber-300">
                          Campos em branco no CSV: {item.csvWarning || "Nome"}.
                        </p>
                      )}
                      {item.csvRow?.observation && <p className="whitespace-pre-wrap break-words text-xs text-amber-200">Observação · {item.csvRow.observation}</p>}
                      {item.error && (
                        <p role="alert" className="text-sm text-red-300">
                          {item.error}
                        </p>
                      )}
                      {item.reference && (
                        <p className="text-sm text-green-300">
                          {item.reference}
                        </p>
                      )}
                      {isManualQueueItem(item) && <p className="text-xs text-gray-300">Pedido manual · {item.manual.manifest.manualLabel?.unitCount && item.manual.manifest.manualLabel.unitCount > 1 ? `Pedido Composto: ${item.manual.manifest.manualLabel.unitCount} Pedidos · ` : ''}{item.manual.manifest.pages.length} páginas · Rastreio {item.job.barcode}</p>}
                      <div className="flex flex-wrap gap-1">
                        {isManualQueueItem(item) && <button className="ui-button ui-button--secondary" onClick={() => setManualPreview(item)}>Visualizar arte</button>}
                        {isTemplateQueueItem(item) && <button
                          type="button"
                          aria-label="Editar código de barras"
                          title="Editar código de barras"
                          disabled={busy || Boolean(item.batchId) || item.status === "ready"}
                          onClick={() => openBarcodeEditor(item)}
                          className={ADMIN_ICON_ACTION}
                        >
                          <Barcode size={16} aria-hidden="true" />
                        </button>}
                        <button
                          type="button"
                          aria-label="Editar item da fila"
                          title="Editar item da fila"
                          disabled={busy || item.status === "ready" || (isManualQueueItem(item) && Boolean(item.batchId || item.batchPlan))}
                          onClick={() => { if (isManualQueueItem(item)) { setManualEditingId(item.id); setManualOpened(true); setTab("manual"); } else void choose(item.job.baseId, item); }}
                          className={ADMIN_ICON_ACTION}
                        >
                          <Edit2 size={16} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label="Excluir da fila"
                          title="Excluir da fila"
                          disabled={busy}
                          onClick={() => setRemoveId(item.id)}
                          className={ADMIN_DELETE_ACTION}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      </div>
                    </article>
                  ))}
              </section>
            </div>
            <div hidden={compact && mobileSection !== "preview"} className="min-w-0 space-y-3 rounded-xl border border-gray-800 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-base font-bold">Prévia do PDF</h4>
                {loaded && mold && main && lines.length === 1 && (
                  <button
                    type="button"
                    disabled={busy}
                    aria-expanded={mainFormatting}
                    onClick={() => setMainFormatting(!mainFormatting)}
                    className="ui-button ui-button--secondary"
                  >
                    Fonte e tamanho
                  </button>
                )}
              </div>
              {loaded && mold && (lines.length > 1 || mainFormatting) && (
                <StaffPdfTextEditor
                  lines={lines}
                  selected={selected}
                  fonts={fonts}
                  disabled={busy}
                  onSelect={setSelected}
                  onChange={updateLine}
                />
              )}
              {loaded ? (
                <StaffPdfPreview
                  original={loaded.original}
                  pageCount={loaded.base.pageCount}
                  lines={lines}
                  fonts={fonts}
                  selected={selected}
                  onSelect={busy ? undefined : setSelected}
                  onMove={busy ? undefined : move}
                  onEdit={
                    busy || !mold
                      ? undefined
                      : (id) => {
                          setSelected(id);
                          if (lines.length === 1) setMainFormatting(true);
                        }
                  }
                  fitMargin={mold?.layout.fit_margin}
                  initial={initial}
                  barcode={barcode || undefined}
                  barcodeSize={barcodeSize}
                />
              ) : (
                <p className="grid min-h-56 place-items-center text-sm text-gray-400">
                  Escolha uma base para abrir a prévia.
                </p>
              )}
              {initialError && (
                <p role="alert" className="text-red-300">
                  {initialError}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-gray-800 pt-3">
            <div className={compact && mobileSection !== "queue" ? "hidden" : "contents"}>
            <button
              type="button"
              disabled={busy || !queue.some((item) => item.status !== "ready")}
              className="ui-button ui-button--secondary disabled:opacity-40"
              onClick={() => void saveQueue()}
            >
              Salvar fila em JSON
            </button>
            <label className="cursor-pointer rounded-xl border border-gray-700 px-4 py-2 focus-within:ring-2 focus-within:ring-pink-400">
              Carregar fila JSON
              <input
                type="file"
                accept=".json,application/json"
                disabled={busy}
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void loadQueue(file);
                }}
              />
            </label>
            </div>
            <div className={compact && mobileSection === "queue" ? "hidden" : "contents"}>
            <button
              type="button"
              disabled={
                busy || !queueReady ||
                !mold ||
                (!editingItem?.csvRow &&
                  !editingItem?.job.allowEmptyText &&
                  !lines.some((line) => line.text.trim()))
              }
              className="admin-primary-action disabled:opacity-40"
              onClick={() => void add()}
            >
              {editingId ? "Atualizar item da fila" : "Adicionar à fila"}
            </button>
            {editingId && (
              <button
                type="button"
                disabled={busy || !batchDraft.ready}
                className="ui-button ui-button--secondary"
                onClick={() => {
                  setEditingId(null);
                  setOutputName("");
                  loadLines(mold ? linesFrom(mold) : []);
                }}
              >
                Cancelar revisão
              </button>
            )}
            {compact && <button type="button" className="ui-button ui-button--secondary" onClick={() => setMobileSection(mobileSection === 'preview' ? 'order' : 'preview')}>{mobileSection === 'preview' ? 'Editar pedido' : 'Ver prévia'}</button>}
            </div>
            <div className={compact && mobileSection !== "queue" ? "hidden" : "contents"}>
            {api.batches && (
              <input
                type="text"
                aria-label="Nome do lote (opcional)"
                placeholder="Nome do lote (opcional)"
                className="ui-field h-[42px] w-full min-w-0 border border-gray-700 bg-black placeholder:text-gray-400 disabled:opacity-40 sm:w-52"
                value={batchName}
                disabled={busy}
                maxLength={STAFF_PDF_BATCH_NAME_MAX}
                onChange={(event) => {
                  const name = event.target.value;
                  void batchDraft.save(() => name);
                }}
              />
            )}
            <button
              type="button"
              disabled={
                busy || !queueReady ||
                !queue.some(
                  (item) => item.status === "queued" || item.status === "error",
                )
              }
              className="admin-primary-action disabled:opacity-40"
              onClick={() => {
                if (pendingBlanks) setConfirmBlanks(true);
                else void process();
              }}
            >
              {canResume ? "Continuar lote" : "Processar fila"}
            </button>
            {processing && (
              <button
                type="button"
                disabled={stopRequested}
                className="ui-button ui-button--secondary"
                onClick={() => {
                  stop.current = true;
                  wakeProcessing.current?.();
                  setStopRequested(true);
                }}
              >
                {stopRequested
                  ? "Parando após o pedido atual…"
                  : "Parar após este pedido"}
              </button>
            )}
            </div>
          </div>
        </>
      )}
      {visible && api.batches && canGenerate && (
        <StaffPdfBatches
          api={api.batches}
          revision={batchRevision}
        />
      )}
      {visible && barcodeEditor && (
        <EditorModal
          title={barcodeEditor === "default" ? "Editar código de barras padrão" : "Código de barras do pedido"}
          onClose={() => setBarcodeEditor(undefined)}
          closeLabel="Fechar código de barras"
          doneLabel="Voltar"
          footerText=""
          busy={busy}
        >
          {barcodeEditor !== "default" && (
          <label className="block text-sm">
            Código de barras
            <input
              className={input}
              maxLength={80}
              disabled={busy}
              placeholder="Opcional"
              value={barcodeDraft}
              onChange={(e) => setBarcodeDraft(e.target.value)}
            />
          </label>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {(
              [
                ["widthMm", "Largura de referência (mm)"],
                ["heightMm", "Altura (mm)"],
                ["horizontalScale", "Escala horizontal"],
              ] as const
            ).map(([field, label]) => (
              <label key={field} className="block text-sm">
                {label}
                <input
                  type="number"
                  step="any"
                  disabled={busy}
                  className={input}
                  value={
                    Number.isFinite(barcodeSizeDraft[field])
                      ? barcodeSizeDraft[field]
                      : ""
                  }
                  onChange={(e) => {
                    setBarcodeInherits(false);
                    setBarcodeSizeDraft({
                      ...barcodeSizeDraft,
                      [field]: e.currentTarget.valueAsNumber,
                    });
                  }}
                />
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-gray-400">
            {barcodeEditor === "default"
              ? "O padrão vale para pedidos ainda não enviados para geração, incluindo os próximos lotes."
              : barcodeInherits ? "Este pedido usa as dimensões do padrão." : "As dimensões personalizadas valem para este pedido."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className="admin-primary-action"
              onClick={() => void applyBarcode()}>
              {barcodeEditor === "default" ? "Salvar padrão" : "Aplicar código"}
            </button>
            <button type="button" disabled={busy} className="ui-button ui-button--secondary"
              onClick={() => {
                if (barcodeEditor === "default") void applyBarcode(true);
                else {
                  setBarcodeSizeDraft(barcodeDefault);
                  setBarcodeInherits(true);
                }
              }}>
              {barcodeEditor === "default" ? "Restaurar valores originais" : "Usar dimensões do padrão"}
            </button>
          </div>
          {error && (
            <p role="alert" className="mt-3 text-red-300">
              {error}
            </p>
          )}
        </EditorModal>
      )}
      {visible && picker && (
        <StaffPdfPicker
          title={picker === "base" ? "Buscar base PDF" : "Buscar molde PDF"}
          options={
            picker === "base"
              ? data.bases.map((base) => ({
                  id: base.id,
                  name: `${base.name} · ${base.category || (base.source === "internal" ? "Sem categoria" : "Produtos")}`,
                }))
              : compatibleMolds
          }
          selected={picker === "base" ? baseId : layoutId}
          onClose={() => setPicker(undefined)}
          onChoose={(id) =>
            picker === "base" ? void choose(id) : chooseLayout(id)
          }
        />
      )}
      {visible && removeId && (
        <ConfirmDialog
          title="Excluir item da fila?"
          message="O item sairá apenas da fila. A base PDF e os documentos já gerados serão preservados."
          confirmLabel="Excluir da fila"
          onCancel={() => setRemoveId(null)}
          onConfirm={() => {
            void setQueue((old) => old.filter((q) => q.id !== removeId)).then(() => {
              if (editingId === removeId) setEditingId(null);
              setRemoveId(null);
            }).catch(() => setRemoveId(null));
          }}
        />
      )}
      {visible && clearQueue && (
        <ConfirmDialog
          title={`Excluir ${queue.length} ${queue.length === 1 ? "item" : "itens"} da fila atual?`}
          message="Os itens serão removidos da fila. Os PDFs já gerados ficam disponíveis no histórico."
          confirmLabel="Excluir fila"
          danger
          busy={busy}
          onCancel={() => setClearQueue(false)}
          onConfirm={() => {
            setBusy(true);
            void setQueue(() => []).then(() => {
              setEditingId(null);
              setOutputName("");
              loadLines(mold ? linesFrom(mold) : []);
              setBarcode("");
              setBarcodeOverride(undefined);
              setProgress(undefined);
              onProgress?.(undefined);
              setQueuePage(0);
              setMessage("Fila atual excluída.");
              setClearQueue(false);
            }).catch(() => setClearQueue(false)).finally(() => setBusy(false));
          }}
        />
      )}
      {visible && confirmBlanks && (
        <ConfirmDialog
          title="Gerar lote com campos em branco?"
          message={`${pendingBlanks} pedido(s) têm campos em branco na planilha. Confira os avisos da fila antes de gerar.`}
          confirmLabel="Gerar mesmo assim"
          onCancel={() => {
            setConfirmBlanks(false);
            if (queue.some(item => item.csvRow?.sharedWorksheet && (item.csvWarning || item.job.allowEmptyText) && item.status !== "ready")) {
              setTab("edit"); setMobileSection("queue");
            } else {
              setLegacyCsv(true); setTab("csv"); setCsvReview((value) => value + 1);
            }
          }}
          onConfirm={() => {
            setConfirmBlanks(false);
            void process();
          }}
        />
      )}
    </section>
  );
}
