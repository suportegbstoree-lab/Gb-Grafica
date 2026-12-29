import AdminHelp from './AdminHelp';
import { useCompactLayout } from '../hooks/useCompactLayout';
import EditorMobilePanel from './EditorMobilePanel';
import React from 'react';
import { defaultFreePdfProject, withManualTracking } from '../services/freePdfDefault';
import { joinManualWorkstations, splitManualWorkstations } from '../lib/manualWorkstations';
import { freePdfTrackingLayers, upgradeManualTracking } from '../lib/freePdfTracking';
import { assertManualMinimumPages, manualLabelUnitCount, manualMinimumPages, type ManualLabelLink } from '../lib/workshopManualOrders';
import type { PreparedManualPdf } from '../lib/staffPdfQueue';
import type { StaffDocumentView } from '../services/staffDocumentService';
import { ArrowDown, ArrowUp, Barcode, Copy, Crop, Download, ImagePlus, Layers, LockKeyhole, MoreHorizontal, MousePointer2, Plus, Redo2, RotateCcw, Save, Settings, Trash2, Type, Undo2, Unlock } from 'lucide-react';
import { fillFreePdfPages, freePdfPixels, validateFreePdfImageBudget, newFreePdfProject, newFreePdfPage, newFreePdfText, fittedImageBox, layerBox, withLayerBox, clampLayerBox, croppedImage, FULL_IMAGE_CROP, pruneFreePdfAssets, validateFreePdfProject, mmToPoints, pointsToMm, FREE_PDF_MAX_LAYERS, FREE_PDF_MAX_ASSETS_BYTES, type FreePdfProject, type FreePdfPage, type FreePdfLayer, type FreePdfImage, type FreePdfBarcode, type FreePdfManifest } from '../lib/freePdf';
import { STAFF_PDF_DPI, STAFF_PDF_MAX_LINES, STAFF_PDF_MAX_PAGES, staffPdfLayoutLines, staffPdfOutputName, compareStaffPdfNames, type StaffPdfBase, type StaffPdfLayoutView, type PdfTextBox } from '../lib/staffPdf';
import { STAFF_PDF_BARCODE_DEFAULT, normalizeStaffBarcode, normalizeStaffBarcodeSize } from '../lib/staffPdfBarcode';
import { staffPdfApi, type StaffPdfApi, type StaffPdfLibrary } from '../services/staffPdfService';
import { useStaffPdfDraft } from '../services/staffPdfLocalState';
import { importFreePdfImage, importFreePdfSource, importFreePdfProject, exportFreePdfProject } from '../services/freePdfProject';
import { exportFreePdf } from '../services/freePdfRender';
import { downloadPersonalization } from '../services/personalizationExport';
import type { PersonalizationFont } from '../lib/textCustomization';
import StaffPdfTextEditor from './StaffPdfTextEditor';
import { StaffPdfTextColor } from './StaffPdfTextControls';
import FreePdfCanvas from './FreePdfCanvas';
import FreePdfContextMenu, { type FreePdfMenuItem } from './FreePdfContextMenu';
import FreePdfCrop from './FreePdfCrop';
import ConfirmDialog from './ConfirmDialog';
import EditorModal from './EditorModal';
const button = 'ui-button inline-flex items-center justify-center gap-2 border border-gray-700 hover:border-pink-400 disabled:opacity-40';
const primary = button + ' ui-button--primary';
const field = 'ui-field min-w-0 w-full border border-gray-700 bg-black';
const degrees = (angle: number) => ((angle + 540) % 360) - 180;
function duplicateLayer(layer: FreePdfLayer, page: FreePdfPage): FreePdfLayer {
  const id = crypto.randomUUID(), copy = layer.type === 'text' ? { ...layer, id, name: layer.name.slice(0, 130) + ' (cópia)', locked: false, line: { ...layer.line, id } } : { ...layer, id, name: layer.name.slice(0, 130) + ' (cópia)', locked: false };
  const box = layerBox(layer); return withLayerBox(copy, clampLayerBox({ ...box, x: box.x + 30, y: box.y + 30 }, page));
}
function Geometry({ layer, page, disabled, onChange }: { layer: FreePdfLayer; page: FreePdfPage; disabled: boolean; onChange(layer: FreePdfLayer): void }) {
  const box = layerBox(layer), pixels = freePdfPixels(page), pxPerMm = STAFF_PDF_DPI / 25.4;
  function change(key: keyof PdfTextBox, value: number) {
    if (!Number.isFinite(value) || value < (key === 'width' || key === 'height' ? .1 : 0)) return;
    let next = { ...box, [key]: value * pxPerMm };
    if ((key === 'width' || key === 'height') && (layer.type === 'barcode' || layer.type === 'image' && layer.keepRatio)) {
      if (key === 'width') next.height = next.width * box.height / box.width; else next.width = next.height * box.width / box.height;
      const scale = Math.min(1, pixels.width / next.width, pixels.height / next.height); next.width *= scale; next.height *= scale;
    }
    onChange(withLayerBox(layer, clampLayerBox(next, page)));
  }
  return <fieldset disabled={disabled} className="grid grid-cols-2 gap-3"><legend className="mb-2 text-sm font-semibold">Posição e tamanho</legend>{([['x', 'Posição X (mm)'], ['y', 'Posição Y (mm)'], ['width', 'Largura do elemento (mm)'], ['height', 'Altura do elemento (mm)']] as const).map(([key, label]) => <label className="grid gap-1 text-xs text-gray-300" key={key}>{label}<input aria-label={label} type="number" step="0.1" min={key === 'x' || key === 'y' ? 0 : .1} value={Math.round(box[key] / pxPerMm * 100) / 100} onChange={event => change(key, event.target.valueAsNumber)} className={field} /></label>)}<button type="button" className={button + ' col-span-2'} onClick={() => onChange(withLayerBox(layer, { ...box, x: (pixels.width - box.width) / 2, y: (pixels.height - box.height) / 2 }))}>Centralizar na página</button></fieldset>;
}
interface FreePdfEditorProps {
  key?: string | number;
  fonts: PersonalizationFont[]; api?: StaffPdfApi; owner?: string;
  initialProject?: FreePdfProject; draftKey?: string; manualLabel?: ManualLabelLink;
  onQueue?(manual: PreparedManualPdf): Promise<string>;
  onBusyChange?(busy: boolean): void;
  active?: boolean;
  onProjectChange?(project: FreePdfProject): void;
  onQueueWorkstations?(): Promise<string>;
  onExportWorkstations?(): FreePdfProject;
  onImportWorkstations?(project: FreePdfProject): void;
  workstationCount?: number;
  pageLimit?: number;
}
export default function FreePdfEditor(props: FreePdfEditorProps) {
  const [initial, setInitial] = React.useState(() => props.manualLabel && (!props.manualLabel.unitCount || (props.initialProject?.pages.length ?? 0) < props.manualLabel.unitCount * 2) ? undefined : props.initialProject);
  const [link, setLink] = React.useState(props.manualLabel), [error, setError] = React.useState(''), [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    if (initial) return;
    let active = true;
    void (async () => {
      const label = props.manualLabel;
      if (!label) return { project: await defaultFreePdfProject(), label };
      // Old queue items did not store the quantity. Recover it from the source, never from the short PDF.
      let unitCount = label.unitCount;
      if (unitCount === undefined) {
        const pages = await (props.api ?? staffPdfApi).labelCategories?.archive.read({ id: label.importId, revision: label.revision });
        const source = pages?.find(page => page.number === label.number && !page.excluded && page.tracking?.barcode === label.barcode);
        unitCount = source ? manualLabelUnitCount(source) ?? 0 : 0;
      }
      const minimum = manualMinimumPages(unitCount);
      const template = await withManualTracking(await defaultFreePdfProject(), label.barcode);
      const project = fillFreePdfPages(props.initialProject ?? template, template, minimum);
      return { project, label: { ...label, unitCount } };
    })().then(({ project, label }) => { if (active) { setLink(label); setInitial(project); setError(''); } }).catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [props.initialProject, props.manualLabel, props.api, attempt, initial]);
  if (!initial) return <div className="space-y-3">{error ? <><p role="alert">{error}</p><button className={button} onClick={() => setAttempt(n => n + 1)}>Tentar carregar molde</button>{!props.manualLabel && <button className={button} onClick={() => setInitial(newFreePdfProject())}>Iniciar em branco</button>}</> : <p role="status">Carregando molde padrão…</p>}</div>;
  if (link && link.unitCount) return <ManualWorkstationEditor fonts={props.fonts} api={props.api} owner={props.owner} work={[{ project: initial, link, draftKey: props.draftKey ?? 'manual-order-v1:' + link.barcode, title: initial.name }]} onQueue={async items => { if (!props.onQueue) throw new Error('Fila indisponível.'); return props.onQueue(items[0]); }} onBusyChange={props.onBusyChange} />;
  return <FreePdfEditorContent {...props} manualLabel={link} initialProject={initial} />;
}
function FreePdfEditorContent({ fonts, api = staffPdfApi, owner, initialProject, draftKey = 'free-editor-v1', manualLabel, onQueue, onBusyChange, active = true, onProjectChange, onQueueWorkstations, onExportWorkstations, onImportWorkstations, workstationCount, pageLimit = STAFF_PDF_MAX_PAGES }: FreePdfEditorProps & { initialProject: FreePdfProject }) {
  const compact = useCompactLayout();
  const [mobilePanel, setMobilePanel] = React.useState<'setup' | 'add' | 'selection' | 'layers' | 'save'>();
  const draft = useStaffPdfDraft(owner, draftKey, initialProject);
  const minimumPages = manualLabel?.unitCount ? manualMinimumPages(manualLabel.unitCount) : 1;
  const project = draft.value, current = React.useRef(project); current.current = project;
  const [pageId, setPageId] = React.useState(''), [selectedId, setSelectedId] = React.useState<string>();
  const page = project.pages.find(page => page.id === pageId) ?? project.pages[0], selected = page.layers.find(layer => layer.id === selectedId);
  const [error, setError] = React.useState(''), [message, setMessage] = React.useState(''), [busy, setBusy] = React.useState(false), [progress, setProgress] = React.useState('');
  const [library, setLibrary] = React.useState<StaffPdfLibrary>(), [picker, setPicker] = React.useState<'base' | 'mold'>(), [query, setQuery] = React.useState('');
  const manualTrackingSize = library?.barcodeDefault ?? project.pages.flatMap(page => page.layers).find((layer): layer is FreePdfBarcode => layer.type === 'barcode' && layer.value === manualLabel?.barcode)?.size;
  const [cropId, setCropId] = React.useState<string>(), [barcodeValue, setBarcodeValue] = React.useState(manualLabel?.barcode ?? '');
  const [widthMm, setWidthMm] = React.useState('210'), [heightMm, setHeightMm] = React.useState('297');
  const [confirmation, setConfirmation] = React.useState<{ title: string; message: string; action(): Promise<void> | void }>();
  const [contextMenu, setContextMenu] = React.useState<{ point: { x: number; y: number }; anchor: HTMLElement; pageId: string }>();
  const barcodeInput = React.useRef<HTMLInputElement>(null), barcodePanel = React.useRef<HTMLDetailsElement>(null);
  const imageInput = React.useRef<HTMLInputElement>(null), pdfInput = React.useRef<HTMLInputElement>(null), projectInput = React.useRef<HTMLInputElement>(null), textInput = React.useRef<HTMLTextAreaElement>(null);
  const locked = React.useRef(false), history = React.useRef<{ past: FreePdfProject[]; future: FreePdfProject[] }>({ past: [], future: [] });
  React.useEffect(() => { if (active) onBusyChange?.(busy || Boolean(confirmation || picker || cropId || mobilePanel)); }, [active, busy, confirmation, picker, cropId, mobilePanel, onBusyChange]);
  React.useEffect(() => { if (busy || !draft.ready || confirmation || picker || cropId || contextMenu && contextMenu.pageId !== page.id) setContextMenu(undefined); }, [busy, draft.ready, confirmation, picker, cropId, page.id, contextMenu]);
  const output = React.useRef<{ project: FreePdfProject; fonts: PersonalizationFont[]; pdf: Blob; sha256: string; requestId: string }>();
  React.useEffect(() => { setWidthMm(String(Math.round(pointsToMm(page.width) * 100) / 100)); setHeightMm(String(Math.round(pointsToMm(page.height) * 100) / 100)); }, [page.id, page.width, page.height]);
  const commit = React.useCallback((change: (before: FreePdfProject) => FreePdfProject) => {
    if (!draft.ready) return;
    const before = current.current; let next = change(before); if (next === before) return;
    if (next.pages.length > pageLimit) { setError(`Este pedido permite até ${pageLimit} páginas nesta estação.`); return; }
    if (next.pages.length < minimumPages) { setError(`Este pedido exige no mínimo ${minimumPages} páginas.`); return; }
    if (manualLabel) next = { ...next, pages: next.pages.map(page => ({ ...page, layers: [...page.layers.filter(layer => layer.type !== 'barcode' || layer.value !== manualLabel.barcode), ...page.layers.filter(layer => layer.type === 'barcode' && layer.value === manualLabel.barcode)] })) };
    history.current = { past: [...history.current.past.slice(-19), before], future: [] }; current.current = next; void draft.save(() => next); onProjectChange?.(next); setMessage('');
  }, [draft.ready, draft.save, manualLabel, minimumPages, pageLimit, onProjectChange]);
  const trackingUpgraded = React.useRef(false);
  React.useEffect(() => {
    if (!draft.ready || trackingUpgraded.current) return;
    trackingUpgraded.current = true;
    if (manualLabel) {
      try {
        const before = current.current;
        const restored = upgradeManualTracking(fillFreePdfPages(before, initialProject, minimumPages), manualLabel.barcode);
        if (restored !== before) {
          // Do not put the invalid, incomplete legacy draft in undo history.
          current.current = restored; void draft.save(() => restored); onProjectChange?.(restored);
          if (before.pages.length < minimumPages) setMessage('Rascunho recuperado: páginas faltantes adicionadas. Revise a arte de cada unidade.');
        }
      } catch (error) { setError((error as Error).message); }
    }
  }, [draft.ready, manualLabel, initialProject, minimumPages, draft.save]);
  function updatePage(change: (before: FreePdfPage) => FreePdfPage) { const id = page.id; commit(project => ({ ...project, pages: project.pages.map(page => page.id === id ? change(page) : page) })); }
  function updateLayer(layer: FreePdfLayer) { updatePage(page => ({ ...page, layers: page.layers.map(item => item.id === layer.id ? layer : item) })); }
  function undo(redo = false) {
    const state = history.current, source = redo ? state.future : state.past, target = source.at(-1); if (!target || busy || target.pages.length < minimumPages || target.pages.length > pageLimit) return;
    history.current = redo ? { past: [...state.past, current.current], future: source.slice(0, -1) } : { past: source.slice(0, -1), future: [...state.future, current.current] };
    current.current = target; void draft.save(() => target); onProjectChange?.(target); setSelectedId(id => target.pages.some(page => page.layers.some(layer => layer.id === id)) ? id : undefined); setMessage('');
  }
  async function run(action: () => Promise<void> | void) {
    if (locked.current || !draft.ready) return; const pendingConfirmation = confirmation; locked.current = true; setBusy(true); setError(''); setMessage('');
    try { await action(); } catch (failure) { setError((failure as Error).message || 'Não foi possível concluir a operação.'); }
    finally { locked.current = false; setBusy(false); setProgress(''); setConfirmation(value => value === pendingConfirmation ? undefined : value); }
  }
  function addLayers(layers: FreePdfLayer[]) {
    if (page.layers.length + layers.length > FREE_PDF_MAX_LAYERS || page.layers.filter(layer => layer.type === 'text').length + layers.filter(layer => layer.type === 'text').length > STAFF_PDF_MAX_LINES) throw new Error('Use até 80 elementos e 30 textos por página.');
    updatePage(page => ({ ...page, layers: [...page.layers, ...layers] })); setSelectedId(layers.at(-1)?.id); if (compact) setMobilePanel('selection');
  }
  async function addImages(files: File[]) {
    if (!files.length) return; if (files.length > 20 || page.layers.length + files.length > FREE_PDF_MAX_LAYERS) throw new Error('Adicione até 20 imagens por envio e 80 elementos por página.');
    const assets = [];
    for (const [index, file] of files.entries()) { setProgress(`Preparando imagem ${index + 1} de ${files.length}…`); assets.push(await importFreePdfImage(file, file.name)); }
    const total = [...Object.values(project.assets), ...Object.values(project.sources), ...assets].reduce((sum, asset) => sum + asset.blob.size, 0);
    if (total > FREE_PDF_MAX_ASSETS_BYTES) throw new Error('O projeto excede 150 MB em arquivos. Divida o trabalho em projetos menores.');
    const layers = assets.map((asset): FreePdfImage => ({ type: 'image', id: crypto.randomUUID(), name: asset.name, assetId: asset.id, crop: { ...FULL_IMAGE_CROP }, box: fittedImageBox(page, asset.width, asset.height), rotation: 0, opacity: 100, flipX: false, flipY: false, keepRatio: true }));
    validateFreePdfImageBudget({ ...page, layers: [...page.layers, ...layers] }, { ...project.assets, ...Object.fromEntries(assets.map(asset => [asset.id, asset])) });
    commit(project => ({ ...project, assets: { ...project.assets, ...Object.fromEntries(assets.map(asset => [asset.id, asset])) }, pages: project.pages.map(value => value.id === page.id ? { ...value, layers: [...value.layers, ...layers] } : value) }));
    setSelectedId(layers.at(-1)?.id); if (compact) setMobilePanel('selection');
  }
  async function pasteImage() {
    if (!navigator.clipboard?.read) throw new Error(compact ? 'Use Adicionar imagem para selecionar uma foto do celular.' : 'Use Ctrl+V para colar a imagem ou selecione um arquivo.');
    let items: ClipboardItem[];
    try { items = await navigator.clipboard.read(); } catch { throw new Error(compact ? 'O navegador não autorizou a colagem. Use Adicionar imagem para selecionar uma foto.' : 'O navegador não autorizou a colagem. Use Ctrl+V ou selecione o arquivo.'); }
    const files = [];
    for (const item of items) { const type = item.types.find(type => ['image/png', 'image/jpeg', 'image/webp'].includes(type)); if (type) files.push(new File([await item.getType(type)], 'Imagem colada', { type })); }
    if (!files.length) throw new Error('Copie uma imagem antes de colar.'); await addImages(files);
  }
  function replace(next: FreePdfProject) { commit(() => next); setPageId(next.pages[0].id); setSelectedId(undefined); }
  function requestReplace(next: FreePdfProject) {
    if (onImportWorkstations && next.manualUnitPages && next.manualUnitPages.length > 1) {
      if (next.manualUnitPages.length !== workstationCount) throw new Error('Este projeto pertence a uma etiqueta com outra quantidade de pedidos.');
      setConfirmation({ title: 'Abrir projeto da etiqueta?', message: 'Todas as estações desta etiqueta serão substituídas. As outras etiquetas do lote não serão alteradas.', action: () => onImportWorkstations(next) });
      return;
    }
    if (next.pages.length > pageLimit) throw new Error(`Esta estação permite até ${pageLimit} páginas.`);
    // A station is a single unit; an imported project's old partition is not its own.
    if (next.manualUnitPages) { const { manualUnitPages: _partition, ...rest } = next; next = rest; }
    if (manualLabel?.unitCount) assertManualMinimumPages(manualLabel.unitCount, next.pages.length);
    const content = project.pages.some(page => page.layers.length || page.sourceId) || project.pages.length > 1;
    if (content) setConfirmation({ title: 'Abrir outro trabalho?', message: 'O trabalho atual será substituído no editor. Salve o projeto editável se quiser mantê-lo como arquivo.', action: () => replace(next) }); else replace(next);
  }
  async function openPdf(blob: Blob, name: string, baseId?: string) { const imported = await importFreePdfSource(blob, name, baseId); let next: FreePdfProject = { schemaVersion: 1, name: staffPdfOutputName(name) || 'Personalizado', pages: imported.pages, assets: {}, sources: { [imported.source.id]: imported.source } }; if (manualLabel) { if (baseId) next = fillFreePdfPages(next, next, minimumPages); next = await withManualTracking(next, manualLabel.barcode, manualTrackingSize); } requestReplace(next); }
  async function showPicker(kind: 'base' | 'mold') { await run(async () => { setLibrary(await api.list()); setQuery(''); setPicker(kind); }); }
  function applyMold(mold: StaffPdfLayoutView) {
    const lines = staffPdfLayoutLines(mold.layout, fonts), first = page.layers.find(layer => layer.type === 'text');
    const layers = lines.map((line, index): FreePdfLayer => { const id = crypto.randomUUID(); return { type: 'text', id, name: `Texto do molde ${index + 1}`, line: { ...line, id, kind: 'extra', fitBox: true, text: index === 0 && first?.type === 'text' ? first.line.text : '', portrait: clampLayerBox(line.portrait, page), landscape: clampLayerBox(line.portrait, page) } }; });
    addLayers(layers); setPicker(undefined);
  }
  async function addBarcode() {
    const value = normalizeStaffBarcode(barcodeValue), available = library ?? await api.list().catch(() => undefined), size = available?.barcodeDefault ?? { ...STAFF_PDF_BARCODE_DEFAULT };
    if (available) setLibrary(available);
    const layers = freePdfTrackingLayers(page, value, size, manualLabel?.barcode === value), others = page.layers.filter(layer => layer.type !== 'barcode' || layer.value !== value);
    if (others.length + layers.length > FREE_PDF_MAX_LAYERS) throw new Error('Use até 80 elementos por página.');
    updatePage(page => ({ ...page, layers: [...others, ...layers] })); setSelectedId(layers[0].id); setBarcodeValue(manualLabel?.barcode ?? '');
  }
  function removeSelected() { if (!selected || selected.locked) return; commit(project => pruneFreePdfAssets({ ...project, pages: project.pages.map(value => value.id === page.id ? { ...value, layers: value.layers.filter(layer => layer.id !== selected.id) } : value) })); setSelectedId(undefined); }
  function moveLayer(direction: number) {
    if (!selected || selected.locked) return; updatePage(page => { const layers = [...page.layers], index = layers.findIndex(layer => layer.id === selected.id), next = Math.max(0, Math.min(layers.length - 1, index + direction)); [layers[index], layers[next]] = [layers[next], layers[index]]; return { ...page, layers }; });
  }
  function openContextMenu(point: { x: number; y: number }, anchor: HTMLElement, layerId?: string) {
    if (busy || !draft.ready || confirmation || picker || cropId) return;
    setSelectedId(layerId); setContextMenu({ point, anchor, pageId: page.id });
  }
  function addPage(duplicate = false) {
    if (project.pages.length >= pageLimit) return;
    const next = duplicate ? { ...page, id: crypto.randomUUID(), layers: page.layers.map(layer => withLayerBox(duplicateLayer(layer, page), layerBox(layer))) } : newFreePdfPage(page.width, page.height);
    if (!duplicate && manualLabel) next.layers = freePdfTrackingLayers(next, manualLabel.barcode, page.layers.find((layer): layer is FreePdfBarcode => layer.type === 'barcode' && layer.value === manualLabel.barcode)?.size, true);
    commit(project => ({ ...project, pages: [...project.pages, next] })); setPageId(next.id); setSelectedId(undefined);
  }
  function deletePage() {
    if (project.pages.length <= minimumPages) return;
    setConfirmation({ title: 'Excluir esta página?', message: 'Os elementos desta página serão removidos do projeto.', action: () => {
      commit(project => pruneFreePdfAssets({ ...project, pages: project.pages.filter(value => value.id !== page.id) })); setPageId(''); setSelectedId(undefined);
    } });
  }
  async function build() {
    const snapshot = current.current; validateFreePdfProject(snapshot);
    if (manualLabel?.unitCount) assertManualMinimumPages(manualLabel.unitCount, snapshot.pages.length);
    if (manualLabel && !snapshot.pages.every(page => page.layers.filter(layer => layer.type === 'barcode' && layer.value === manualLabel.barcode && layer.opacity === 100).length >= 2)) throw new Error('Mantenha os dois códigos da etiqueta visíveis em cada página antes de concluir o pedido. Use Restaurar rastreio nas páginas para repor o topo e o rodapé.');
    if (output.current?.project === snapshot && output.current.fonts === fonts) return output.current;
    const pdf = await exportFreePdf(snapshot, fonts, (done, total) => setProgress(`Compondo página ${done} de ${total}…`));
    const digest = await crypto.subtle.digest('SHA-256', await pdf.arrayBuffer()), sha256 = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    return output.current = { project: snapshot, fonts, pdf, sha256, requestId: crypto.randomUUID() };
  }
  async function saveTeam(): Promise<StaffDocumentView> {
    if (!api.generateFree) throw new Error('O serviço de gravação do editor livre não está disponível nesta sessão.');
    const result = await build(), freePdf: FreePdfManifest = { ...(manualLabel ? { manualLabel } : {}), schemaVersion: 1, outputName: staffPdfOutputName(result.project.name), sha256: result.sha256, pages: result.project.pages.map(({ width, height }) => ({ width, height })) };
    setProgress('Salvando PDF na biblioteca da equipe…'); const document = await api.generateFree(freePdf, result.pdf, result.requestId); setMessage('PDF salvo na biblioteca da equipe. Ele também está disponível no histórico da Oficina de PDFs.'); return document;
  }
  if (!active) return null;
  const cropLayer = page.layers.find(layer => layer.id === cropId && layer.type === 'image') as FreePdfImage | undefined;
  const textLayers = page.layers.flatMap(layer => layer.type === 'text' ? [layer] : []), blocked = busy || !draft.ready || project.pages.length < minimumPages;
  function revealBarcode() {
    if (compact) setMobilePanel('setup');
    requestAnimationFrame(() => { if (barcodePanel.current) barcodePanel.current.open = true; barcodePanel.current?.scrollIntoView({ block: 'nearest' }); barcodeInput.current?.focus(); });
  }
  const menuItems: FreePdfMenuItem[] = [
    { id: 'add-page', label: 'Adicionar página', icon: <Plus size={16} />, disabled: blocked || project.pages.length >= pageLimit, action: () => void run(() => addPage()) },
    { id: 'duplicate-page', label: 'Duplicar página', icon: <Copy size={16} />, disabled: blocked || project.pages.length >= pageLimit, action: () => void run(() => addPage(true)) },
    { id: 'delete-page', label: 'Excluir página', icon: <Trash2 size={16} />, danger: true, disabled: blocked || project.pages.length <= minimumPages, action: deletePage },
    { id: 'add-layer', label: 'Adicionar camada', icon: <Layers size={16} />, divider: true, disabled: blocked || page.layers.length >= FREE_PDF_MAX_LAYERS, children: [
      { id: 'text', label: 'Texto', icon: <Type size={16} />, disabled: textLayers.length >= STAFF_PDF_MAX_LINES, action: () => void run(() => addLayers([newFreePdfText(page, textLayers.length + 1)])) },
      { id: 'image', label: 'Imagem', icon: <ImagePlus size={16} />, action: () => imageInput.current?.click() },
      { id: 'barcode', label: 'Código de barras', icon: <Barcode size={16} />, action: revealBarcode },
    ] },
    { id: 'move-layer', label: 'Mover camada', icon: <Layers size={16} />, disabled: blocked || !selected || selected.locked || page.layers.length < 2, children: [
      { id: 'forward', label: 'Uma camada à frente', icon: <ArrowUp size={16} />, disabled: page.layers.at(-1)?.id === selected?.id, action: () => moveLayer(1) },
      { id: 'backward', label: 'Uma camada para trás', icon: <ArrowDown size={16} />, disabled: page.layers[0]?.id === selected?.id, action: () => moveLayer(-1) },
    ] },
    { id: 'duplicate-layer', label: 'Duplicar camada', icon: <Copy size={16} />, divider: true, disabled: blocked || !selected || page.layers.length >= FREE_PDF_MAX_LAYERS, action: () => { if (selected) void run(() => addLayers([duplicateLayer(selected, page)])); } },
    { id: 'delete-layer', label: 'Excluir camada', icon: <Trash2 size={16} />, danger: true, disabled: blocked || !selected || selected.locked, action: removeSelected },
  ];
  const textFormatting = (selected?.type === 'text' && <StaffPdfTextEditor lines={textLayers.map(layer => layer.line)} selected={selected.id} fonts={fonts} disabled={blocked || Boolean(selected.locked)} editMainStyle allowTextEditing={false} lineLabels={Object.fromEntries(textLayers.map(layer => [layer.id, layer.name]))} onSelect={setSelectedId} onChange={(id, patch) => { const current = page.layers.find(layer => layer.id === id); if (current?.type === 'text' && !current.locked) updateLayer({ ...current, line: { ...current.line, ...patch } }); }} />);
  const imageFormatting = (selected?.type === 'image' && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#38516d] bg-[#21242d] p-2"><strong className="mr-2 max-w-64 truncate text-sm">{selected.name}</strong><button className={button} disabled={blocked || selected.locked} onClick={() => setCropId(selected.id)}><Crop size={16} />Recortar</button><button className={button} disabled={blocked || selected.locked} onClick={() => updateLayer(croppedImage(selected, FULL_IMAGE_CROP, page))}>Restaurar recorte</button><button className={button} disabled={blocked || selected.locked} aria-pressed={selected.flipX} onClick={() => updateLayer({ ...selected, flipX: !selected.flipX })}>Espelhar horizontal</button><button className={button} disabled={blocked || selected.locked} aria-pressed={selected.flipY} onClick={() => updateLayer({ ...selected, flipY: !selected.flipY })}>Espelhar vertical</button></div>);
  const workSettings = (<div className="grid gap-3 rounded-xl border border-gray-800 bg-[#141418] p-4"><label className="grid min-w-0 gap-1 text-xs text-gray-300">Nome do trabalho<input aria-label="Nome do trabalho" className={field} value={project.name} maxLength={120} disabled={blocked} onChange={event => commit(project => ({ ...project, name: event.target.value }))} /></label><button className={button} disabled={blocked} onClick={() => void run(async () => requestReplace(manualLabel ? await withManualTracking(fillFreePdfPages(newFreePdfProject(), newFreePdfProject(), minimumPages), manualLabel.barcode, manualTrackingSize) : newFreePdfProject()))}>Novo em branco</button><button className={button} disabled={blocked} onClick={() => void run(async () => { const next = await defaultFreePdfProject(); requestReplace(manualLabel ? await withManualTracking(fillFreePdfPages(next, next, minimumPages), manualLabel.barcode, manualTrackingSize) : next); })}>Usar molde padrão</button><button className={button} disabled={blocked} onClick={() => void showPicker('base')}>Usar base cadastrada</button><button className={button} disabled={blocked} onClick={() => pdfInput.current?.click()}>Abrir PDF</button><button className={button} disabled={blocked} onClick={() => void showPicker('mold')}>Aplicar molde pronto</button></div>);
  const addingTools = (<div className="grid gap-2"><button className={primary} disabled={blocked} onClick={() => void run(() => addLayers([newFreePdfText(page, textLayers.length + 1)]))}><Plus size={16} />Adicionar texto</button><button className={button} disabled={blocked} onClick={() => imageInput.current?.click()}><ImagePlus size={16} />Adicionar imagem</button><button className={button} disabled={blocked} onClick={() => void run(pasteImage)}>Colar imagem</button><span className="text-xs text-gray-400">{compact ? "Escolha uma foto do aparelho ou cole uma imagem copiada." : "Arraste imagens para o canvas ou cole com Ctrl+V."}</span></div>);
  const pageTools = (<div className="grid gap-3"><label className="grid min-w-0 gap-1 text-sm">Página<select aria-label="Página do editor livre" className={field} value={page.id} disabled={blocked} onChange={event => { setPageId(event.target.value); setSelectedId(undefined); }}>{project.pages.map((page, index) => <option key={page.id} value={page.id}>{index + 1} · {manualLabel && index < 2 ? (index === 0 ? 'Capa' : 'Contracapa') : page.sourceId ? 'Base PDF' : 'Em branco'}</option>)}</select></label><button type="button" className={button} disabled={blocked} aria-haspopup="menu" aria-expanded={Boolean(contextMenu)} aria-label="Opções da página e camadas" onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); openContextMenu({ x: rect.left, y: rect.bottom + 4 }, event.currentTarget, selectedId); }}><MoreHorizontal size={18} />Opções</button></div>);
  const historyTools = (<div className={compact ? "flex shrink-0 gap-2" : "flex flex-wrap gap-2"}><button className={button} disabled={blocked || !history.current.past.length} aria-label="Desfazer alteração" onClick={() => undo()}><Undo2 size={16} aria-hidden="true" />{!compact && "Desfazer"}</button><button className={button} disabled={blocked || !history.current.future.length} aria-label="Refazer alteração" onClick={() => undo(true)}><Redo2 size={16} aria-hidden="true" />{!compact && "Refazer"}</button></div>);
  const selectedTools = (selected && <section className="space-y-4 rounded-xl border border-gray-800 bg-[#141418] p-4"><label className="grid gap-1 text-xs">Nome do elemento<input aria-label="Nome do elemento" className={field} value={selected.name} maxLength={140} disabled={blocked || selected.locked} onChange={event => updateLayer({ ...selected, name: event.target.value })} /></label>
          {selected.type === 'text' && <label className="grid gap-1 text-sm">Texto do elemento<textarea ref={textInput} aria-label="Texto do elemento" className={field + ' min-h-24 resize-y'} rows={3} maxLength={500} disabled={blocked || selected.locked} value={selected.line.text} onChange={event => updateLayer({ ...selected, line: { ...selected.line, text: event.target.value } })} /></label>}
          {compact && textFormatting}
          {compact && imageFormatting}
          <Geometry layer={selected} page={page} disabled={blocked || Boolean(selected.locked)} onChange={updateLayer} />
          {selected.type !== 'text' && <fieldset disabled={blocked || selected.locked} className="space-y-3"><label className="grid gap-1 text-xs">Rotação (°)<input aria-label="Rotação da imagem ou código" type="number" min={-180} max={180} step={1} className={field} value={selected.rotation} onChange={event => { const rotation = event.target.valueAsNumber; if (Number.isFinite(rotation) && rotation >= -180 && rotation <= 180) updateLayer({ ...selected, rotation }); }} /></label><button className={button} onClick={() => updateLayer({ ...selected, rotation: degrees(selected.rotation + 90) })}><RotateCcw size={15} />Girar 90°</button><label className="grid gap-1 text-xs">Opacidade da imagem ou código (%)<input aria-label="Opacidade da imagem ou código (%)" type="range" min={0} max={100} value={selected.opacity} onChange={event => updateLayer({ ...selected, opacity: event.target.valueAsNumber })} />{selected.opacity}%</label>{selected.type === 'image' && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={selected.keepRatio} onChange={event => updateLayer({ ...selected, keepRatio: event.target.checked })} />Manter proporção ao redimensionar</label>}</fieldset>}
          {selected.type === 'barcode' && <form key={selected.id + JSON.stringify(selected.size) + selected.value} className="space-y-3 border-t border-gray-800 pt-3" onSubmit={event => {
            event.preventDefault(); const data = new FormData(event.currentTarget);
            void run(async () => {
              const value = normalizeStaffBarcode(String(data.get('value') || '')), size = normalizeStaffBarcodeSize({ widthMm: Number(data.get('width')), heightMm: Number(data.get('height')), horizontalScale: Number(data.get('scale')) });
              const codes = freePdfTrackingLayers(page, value, size), others = page.layers.filter(layer => layer.type !== 'barcode' || layer.value !== selected.value && layer.value !== value);
              if (others.length + codes.length > FREE_PDF_MAX_LAYERS) throw new Error('Use até 80 elementos por página.');
              updatePage(page => ({ ...page, layers: [...others, ...codes] })); setSelectedId(codes[0].id);
            });
          }}><label className="grid gap-1 text-xs">Conteúdo do código<input className={field} name="value" defaultValue={selected.value} maxLength={80} disabled={blocked || selected.locked} /></label>{([['width', 'Largura de referência (mm)', selected.size.widthMm], ['height', 'Altura do código (mm)', selected.size.heightMm], ['scale', 'Escala horizontal', selected.size.horizontalScale]] as const).map(([name, label, value]) => <label key={name} className="grid gap-1 text-xs">{label}<input className={field} type="number" step="0.1" name={name} defaultValue={value} disabled={blocked || selected.locked} /></label>)}<button className={button} disabled={blocked || selected.locked}>Aplicar código de barras</button></form>}
        </section>);
  const layerTools = (<section className="rounded-xl border border-gray-800 bg-[#141418] p-4"><h3 className="mb-3 font-semibold">Camadas · {page.layers.length}</h3>{!page.layers.length && <p className="text-sm text-gray-400">Adicione textos ou imagens para começar.</p>}<ol className="max-h-72 space-y-2 overflow-y-auto">{[...page.layers].reverse().map(layer => <li key={layer.id} onContextMenu={event => { event.preventDefault(); openContextMenu({ x: event.clientX, y: event.clientY }, event.currentTarget.querySelector('button')!, layer.id); }} onKeyDown={event => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') { event.preventDefault(); event.stopPropagation(); const rect = event.currentTarget.getBoundingClientRect(); openContextMenu({ x: rect.left + 16, y: rect.top + 16 }, event.target as HTMLElement, layer.id); } }} className={`flex items-center gap-1 rounded-lg border ${layer.id === selectedId ? 'border-pink-400 bg-pink-400/10' : 'border-gray-700'}`}><button className="min-w-0 flex-1 truncate px-3 py-2 text-left text-sm" disabled={blocked} aria-pressed={layer.id === selectedId} aria-label={'Selecionar elemento ' + layer.name} onClick={() => { setSelectedId(layer.id); if (compact) setMobilePanel('selection'); }}>{layer.name || 'Sem nome'}<span className="block text-xs text-gray-400">{layer.type === 'image' ? 'Imagem' : layer.type === 'text' ? 'Texto' : 'Código de barras'}</span></button><button className="shrink-0 p-2 text-gray-400" disabled={blocked} aria-label={(layer.locked ? 'Desbloquear ' : 'Bloquear ') + layer.name} aria-pressed={Boolean(layer.locked)} onClick={() => updateLayer({ ...layer, locked: !layer.locked })}>{layer.locked ? <LockKeyhole size={16} /> : <Unlock size={16} />}</button></li>)}</ol><p className="mt-3 text-xs text-gray-400">O primeiro da lista fica à frente dos demais.</p></section>);
  const backgroundTools = (<details className="rounded-xl border border-gray-800 p-4"><summary className="cursor-pointer text-sm font-semibold">Página e fundo</summary><fieldset disabled={blocked || Boolean(page.sourceId)} className="mt-3 grid grid-cols-2 gap-3"><label className="grid gap-1 text-xs">Largura da página (mm)<input aria-label="Largura da página (mm)" className={field} type="number" min={1} step={.1} value={widthMm} onChange={event => setWidthMm(event.target.value)} /></label><label className="grid gap-1 text-xs">Altura da página (mm)<input aria-label="Altura da página (mm)" className={field} type="number" min={1} step={.1} value={heightMm} onChange={event => setHeightMm(event.target.value)} /></label><button className={button + ' col-span-2'} onClick={() => void run(() => { const next = newFreePdfPage(mmToPoints(Number(widthMm)), mmToPoints(Number(heightMm))), before = freePdfPixels(page), after = freePdfPixels(next); updatePage(page => ({ ...page, width: next.width, height: next.height, layers: page.layers.map(layer => { const box = layerBox(layer), scale = Math.min(after.width / before.width, after.height / before.height); return withLayerBox(layer, clampLayerBox({ x: box.x * after.width / before.width, y: box.y * after.height / before.height, width: box.width * scale, height: box.height * scale }, next)); }) })); })}>Aplicar tamanho</button><button className={button + ' col-span-2'} onClick={() => { setWidthMm(heightMm); setHeightMm(widthMm); }}>Trocar orientação</button></fieldset>{page.sourceId ? <><p className="mt-3 text-xs text-gray-400">O tamanho acompanha a base PDF.</p><button className={button + ' mt-3'} disabled={blocked} onClick={() => commit(project => pruneFreePdfAssets({ ...project, pages: project.pages.map(value => { if (value.id !== page.id) return value; const { sourceId, sourcePage, ...rest } = value; return rest; }) }))}>Remover base desta página</button></> : <div className="mt-3 flex items-center gap-2 text-sm">Cor do fundo<StaffPdfTextColor label="Cor do fundo" value={page.background} disabled={blocked} onChange={background => updatePage(page => ({ ...page, background }))} /></div>}</details>);
  const barcodeTools = (<details ref={barcodePanel} className="rounded-xl border border-gray-800 p-4"><summary className="cursor-pointer text-sm font-semibold">Código de barras</summary><form className="mt-3 space-y-3" onSubmit={event => { event.preventDefault(); void run(addBarcode); }}><label className="grid gap-1 text-xs">Código de rastreio<input ref={barcodeInput} aria-label="Código de rastreio no editor livre" className={field} disabled={blocked} value={barcodeValue} maxLength={80} onChange={event => setBarcodeValue(event.target.value)} /></label><button className={button} disabled={blocked || !barcodeValue.trim()}>Adicionar código de barras</button></form></details>);
  const savingTools = (<footer className="space-y-3 rounded-xl border border-gray-800 bg-[#141418] p-4"><div className="flex flex-wrap gap-2">{(onQueue || onQueueWorkstations) && <button className={primary} disabled={blocked || !project.name.trim()} onClick={() => void run(async () => { if (onQueueWorkstations) { setMessage(await onQueueWorkstations()); setMobilePanel(undefined); return; } const result = await build(); const manifest: FreePdfManifest = { schemaVersion: 1, outputName: staffPdfOutputName(result.project.name), sha256: result.sha256, pages: result.project.pages.map(({ width, height }) => ({ width, height })), ...(manualLabel ? { manualLabel } : {}) }; setProgress('Salvando pedido na fila principal…'); const message = await onQueue!({ pdf: result.pdf, project: result.project, manifest }); setMobilePanel(undefined); setMessage(message); })}>Adicionar à fila principal</button>}{!manualLabel && <><button className={onQueue ? button : primary} disabled={blocked || !project.name.trim()} onClick={() => void run(async () => { const result = await build(); downloadPersonalization(result.pdf, staffPdfOutputName(result.project.name) + '.pdf'); })}><Download size={16} />Baixar PDF</button><button className={button} disabled={blocked || !project.name.trim()} onClick={() => void run(async () => { await saveTeam(); })}><Save size={16} />Salvar PDF na equipe</button></>}<button className={button} disabled={blocked || !project.name.trim()} onClick={() => void run(async () => { const saved = onExportWorkstations?.() ?? current.current; downloadPersonalization(await exportFreePdfProject(saved), staffPdfOutputName(saved.name) + '.gbpdf'); setMessage('Projeto editável salvo com as imagens originais. Use Abrir projeto para continuar em outro computador.'); })}>Salvar projeto editável</button><button className={button} disabled={blocked} onClick={() => projectInput.current?.click()}>Abrir projeto</button></div>{manualLabel && <p className="text-xs text-gray-400">Adicione os pedidos à fila principal e processe-os juntos para gerar o PDF consolidado e o ZIP do lote.</p>}<AdminHelp title="Salvar e continuar depois"><p>O rascunho fica salvo neste navegador. Baixe o projeto editável para continuar em outro computador.</p></AdminHelp></footer>);
  const notices = (<>{!draft.ready && <p role="status">Recuperando o projeto salvo neste navegador…</p>}{(error || draft.error) && <p role="alert" className="rounded-xl border border-red-500/40 p-4 text-sm text-red-200">{error || draft.error}</p>}{manualLabel && minimumPages > 2 && <p className="rounded-lg border border-pink-400/40 bg-pink-500/10 p-3 text-sm"><strong>Pedido Composto: {manualLabel.unitCount} Pedidos</strong> · {project.pages.length} páginas (mínimo de {minimumPages}). Edite a capa e a contracapa de cada unidade.</p>}{manualLabel && <p className="rounded-lg border border-pink-400/40 bg-pink-500/10 p-3 text-sm">Pedido vinculado à etiqueta <strong className="break-all">{manualLabel.barcode}</strong>. O código de barras já está no molde. <button className="ml-2 underline" disabled={blocked} onClick={() => void run(async () => { const next = await withManualTracking(current.current, manualLabel.barcode, manualTrackingSize); commit(() => next); })}>Restaurar rastreio nas páginas</button></p>}{message && <p role="status" className="rounded-xl border border-emerald-400/40 p-4 text-sm text-emerald-200">{message}</p>}{progress && <p role="status" className="text-sm text-purple-200">{progress}</p>}</>);
  return <section aria-label="Editor livre de PDF" className={`free-pdf-editor min-w-0 space-y-4 text-white ${compact ? "mobile-free-pdf-editor" : ""}`} onPaste={event => { const files = [...event.clipboardData.files].filter(file => file.type.startsWith('image/')); if (files.length) { event.preventDefault(); if (!blocked && !cropId && !picker && !confirmation) void run(() => addImages(files)); } }}
    onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }} onDrop={event => { if (!event.dataTransfer.files.length) return; event.preventDefault(); event.stopPropagation(); if (!blocked && !cropId && !picker && !confirmation) void run(() => addImages([...event.dataTransfer.files])); }}
    onKeyDown={event => {
      const target = event.target as HTMLElement; if (blocked || event.defaultPrevented || target.closest('[role=dialog],[role=alertdialog],[role=menu]') || target.matches('input,textarea,select') || target.isContentEditable) return;
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.key.toLowerCase() === 'z') { event.preventDefault(); undo(event.shiftKey); return; }
      if (modifier && event.key.toLowerCase() === 'y') { event.preventDefault(); undo(true); return; }
      if (!selected || selected.locked) return;
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removeSelected(); }
      else if (modifier && event.key.toLowerCase() === 'd') { event.preventDefault(); void run(() => addLayers([duplicateLayer(selected, page)])); }
      else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); const box = layerBox(selected), offset = event.shiftKey ? 10 : 1; updateLayer(withLayerBox(selected, clampLayerBox({ ...box, x: box.x + (event.key === 'ArrowLeft' ? -offset : event.key === 'ArrowRight' ? offset : 0), y: box.y + (event.key === 'ArrowUp' ? -offset : event.key === 'ArrowDown' ? offset : 0) }, page))); }
    }}>
    {(!compact || !mobilePanel) && notices}
    <input hidden ref={imageInput} type="file" multiple accept="image/png,image/jpeg,image/webp" aria-label="Adicionar imagens ao editor livre" disabled={blocked} onChange={event => { const files = [...event.target.files]; event.target.value = ''; void run(() => addImages(files)); }} />
    <input hidden ref={pdfInput} type="file" accept="application/pdf" aria-label="Abrir PDF no editor livre" disabled={blocked} onChange={event => { const file = event.target.files[0]; event.target.value = ''; if (file) void run(() => openPdf(file, file.name)); }} />
    <input hidden ref={projectInput} type="file" accept=".gbpdf,.zip" aria-label="Abrir projeto editável" disabled={blocked} onChange={event => { const file = event.target.files[0]; event.target.value = ''; if (file) void run(async () => {
      let next = await importFreePdfProject(file);
      if (manualLabel) {
        next = { ...next, pages: next.pages.map(page => ({ ...page, layers: page.layers.filter(layer => layer.type !== 'barcode' || !layer.locked || layer.value === manualLabel.barcode) })) };
        next = await withManualTracking(next, manualLabel.barcode, manualTrackingSize);
      }
      requestReplace(next);
    }); }} />
    {compact && <header className="flex min-w-0 items-center justify-between gap-2"><div className="min-w-0"><h2 className="text-lg font-bold">Editor livre</h2><p className="truncate text-xs text-gray-400">{project.name || 'Personalizado'} · Página {project.pages.findIndex(value => value.id === page.id) + 1} de {project.pages.length}</p></div>{historyTools}</header>}
    <div className="free-pdf-layout">
      {!compact && <aside aria-label="Configuração do trabalho" className="free-pdf-controls"><header><h2 className="mt-1 text-xl font-bold">Editor livre</h2></header>{workSettings}<section aria-label="Adicionar e formatar elementos" className="grid min-w-0 gap-3 rounded-xl border border-gray-800 p-4">{addingTools}{pageTools}{textFormatting}{imageFormatting}{historyTools}</section></aside>}
      <div className="free-pdf-stage"><FreePdfCanvas project={project} page={page} fonts={fonts} selected={selectedId} busy={blocked} onSelect={setSelectedId} onChange={updateLayer} onMenu={openContextMenu} onEditText={id => { setSelectedId(id); if (compact) setMobilePanel('selection'); requestAnimationFrame(() => textInput.current?.focus()); }} /></div>

      {!compact && <aside aria-label="Elementos e ajustes" className="free-pdf-inspector space-y-4">{selectedTools}{layerTools}{backgroundTools}{barcodeTools}</aside>}
    </div>
    {!compact && savingTools}
    {compact && <nav aria-label="Ferramentas do editor no celular" className="mobile-pdf-toolbar" aria-hidden={Boolean(mobilePanel)}>
      {([['setup', 'Página', 'Configurar página e trabalho', Settings], ['add', 'Adicionar', 'Adicionar elemento', Plus], ['selection', 'Elemento', 'Editar elemento', MousePointer2], ['layers', 'Camadas', 'Ver camadas', Layers], ['save', 'Salvar', 'Salvar e exportar', Save]] as const).map(([panel, label, accessible, Icon]) => <button key={panel} type="button" disabled={blocked || (panel === 'selection' && !selected)} aria-label={accessible} onClick={() => setMobilePanel(panel)}><Icon size={19} aria-hidden="true" /><span>{label}</span></button>)}
    </nav>}
    {compact && mobilePanel && <EditorMobilePanel title={{ setup: 'Página e trabalho', add: 'Adicionar elemento', selection: 'Editar elemento', layers: 'Camadas do trabalho', save: 'Salvar e exportar' }[mobilePanel]} busy={busy} onClose={() => setMobilePanel(undefined)}>
      <div className="space-y-4">{notices}
        {mobilePanel === 'setup' && <>{pageTools}<div className="grid grid-cols-2 gap-2"><button className={button} disabled={blocked || project.pages.length >= pageLimit} onClick={() => addPage()}>Adicionar página</button><button className={button} disabled={blocked || project.pages.length >= pageLimit} onClick={() => addPage(true)}>Duplicar página</button><button className={button + ' col-span-2 text-red-300'} disabled={blocked || project.pages.length <= minimumPages} onClick={deletePage}>Excluir página</button></div>{backgroundTools}{barcodeTools}{workSettings}</>}
        {mobilePanel === 'add' && <>{addingTools}<button className={button + ' w-full'} onClick={revealBarcode}><Barcode size={16} />Adicionar código de barras</button></>}
        {mobilePanel === 'selection' && <>{selectedTools}{selected && <div className="grid grid-cols-2 gap-2"><button className={button} disabled={blocked || selected.locked} onClick={() => moveLayer(1)}>Trazer à frente</button><button className={button} disabled={blocked || selected.locked} onClick={() => moveLayer(-1)}>Enviar para trás</button><button className={button} disabled={blocked || selected.locked || page.layers.length >= FREE_PDF_MAX_LAYERS} onClick={() => void run(() => addLayers([duplicateLayer(selected, page)]))}>Duplicar elemento</button><button className={button + ' text-red-300'} disabled={blocked || selected.locked} onClick={removeSelected}>Excluir elemento</button></div>}</>}
        {mobilePanel === 'layers' && layerTools}
        {mobilePanel === 'save' && savingTools}
      </div>
    </EditorMobilePanel>}
    {contextMenu && <FreePdfContextMenu point={contextMenu.point} anchor={contextMenu.anchor} items={menuItems} onClose={() => setContextMenu(undefined)} />}
    {cropLayer && <FreePdfCrop asset={project.assets[cropLayer.assetId]} initial={cropLayer.crop} onClose={() => setCropId(undefined)} onSave={crop => { updateLayer(croppedImage(cropLayer, crop, page)); setCropId(undefined); }} />}
    {picker && library && <EditorModal title={picker === 'base' ? 'Escolher base PDF' : 'Escolher molde pronto'} doneLabel="Voltar" closeLabel="Fechar seleção" footerText="A escolha é usada como ponto de partida deste projeto. Os arquivos cadastrados são preservados." onClose={() => setPicker(undefined)} busy={busy}><label className="grid gap-1 text-sm">Buscar por nome<input className={field} value={query} onChange={event => setQuery(event.target.value)} /></label><div className="mt-4 max-h-[50dvh] space-y-2 overflow-auto">{(picker === 'base' ? library.bases : library.layouts).filter(item => item.name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().includes(query.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase())).sort((a, b) => compareStaffPdfNames(a.name, b.name)).map(item => <button key={item.id} className={button + ' w-full !justify-start text-left'} disabled={busy} onClick={() => void run(async () => { if (picker === 'base') { const base = item as StaffPdfBase; const blob = await api.baseFile(base.id); setPicker(undefined); await openPdf(blob, base.name, base.id); } else applyMold(item as StaffPdfLayoutView); })}>{item.name}</button>)}{!(picker === 'base' ? library.bases : library.layouts).length && <p className="text-sm text-gray-400">Nenhum item cadastrado.</p>}</div></EditorModal>}
    {confirmation && <ConfirmDialog title={confirmation.title} message={confirmation.message} confirmLabel="Confirmar" busy={busy} onCancel={() => setConfirmation(undefined)} onConfirm={() => void run(confirmation.action)} />}
  </section>;
}

export interface ManualWorkstationJob {
  title: string;
  unitTitles?: string[];
  link: ManualLabelLink;
  project: FreePdfProject;
  draftKey: string;
}

/** One cached workstation per physical unit, grouped by the original shipping
 * label for the queue. Only the active workstation renders its canvas/DOM. */
export function ManualWorkstationEditor({ work, fonts, api, owner, onQueue, onBusyChange }: {
  work: ManualWorkstationJob[]; fonts: PersonalizationFont[]; api?: StaffPdfApi; owner?: string;
  onQueue(items: PreparedManualPdf[]): Promise<string>; onBusyChange?(busy: boolean): void;
}) {
  const options = work.flatMap((job, labelIndex) => Array.from({ length: job.link.unitCount! }, (_, unitIndex) => ({ job, labelIndex, unitIndex, key: labelIndex + ':' + unitIndex })));
  const [active, setActive] = React.useState(options[0].key);
  const [busy, setBusy] = React.useState(false), [saving, setSaving] = React.useState(false), [progress, setProgress] = React.useState('');
  const [ready, setReady] = React.useState(0);
  const snapshots = React.useRef(new Map<number, FreePdfProject[]>());
  const locked = React.useRef(false);
  const current = options.find(option => option.key === active) ?? options[0];
  const register = React.useCallback((index: number, units: FreePdfProject[]) => {
    const first = !snapshots.current.has(index);
    snapshots.current.set(index, units);
    if (first) setReady(snapshots.current.size);
  }, []);
  React.useEffect(() => { onBusyChange?.(busy || saving); }, [busy, saving, onBusyChange]);
  async function queueAll() {
    if (locked.current || snapshots.current.size !== work.length) throw new Error('Aguarde a recuperação dos rascunhos de todos os pedidos.');
    locked.current = true; setSaving(true);
    try {
      const items: PreparedManualPdf[] = [];
      for (const [index, job] of work.entries()) {
        const project = validateFreePdfProject(joinManualWorkstations(snapshots.current.get(index)!));
        assertManualMinimumPages(job.link.unitCount!, project.pages.length);
        if (project.pages.some(page => page.layers.filter(layer => layer.type === 'barcode' && layer.value === job.link.barcode && layer.opacity === 100).length < 2 ||
          page.layers.some(layer => layer.type === 'barcode' && layer.locked && layer.value !== job.link.barcode)))
          throw new Error(`Confira os códigos de rastreio do pedido ${job.link.barcode} antes de concluir.`);
        setProgress(`Compondo etiqueta ${index + 1} de ${work.length}…`);
        const pdf = await exportFreePdf(project, fonts, (done, total) => setProgress(`Compondo pedido ${index + 1} de ${work.length} · página ${done} de ${total}…`));
        const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await pdf.arrayBuffer()))].map(byte => byte.toString(16).padStart(2, '0')).join('');
        items.push({ project, pdf, manifest: { schemaVersion: 1, outputName: staffPdfOutputName(project.name), sha256, pages: project.pages.map(({ width, height }) => ({ width, height })), manualLabel: job.link } });
      }
      return await onQueue(items);
    } finally { locked.current = false; setSaving(false); setProgress(''); }
  }
  return <div className="space-y-3">
    {options.length > 1 && <div className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-700 p-3">
      <label className="grid min-w-0 flex-1 gap-1 text-sm">Pedido
        <select aria-label="Pedido do editor livre" className={field} value={active} disabled={busy || saving} onChange={event => setActive(event.target.value)}>
          {options.map((option, index) => <option value={option.key} key={option.key}>Pedido {index + 1} · {option.job.link.barcode}{option.job.link.unitCount! > 1 ? ` · Unidade ${option.unitIndex + 1}/${option.job.link.unitCount}` : ''}</option>)}
        </select>
      </label>
      <button className={button} disabled={busy || saving || current === options[0]} aria-label="Pedido anterior" onClick={() => setActive(options[options.indexOf(current) - 1].key)}>Anterior</button>
      <button className={button} disabled={busy || saving || current === options.at(-1)} aria-label="Próximo pedido" onClick={() => setActive(options[options.indexOf(current) + 1].key)}>Próximo</button>
      <span className="text-sm text-gray-300">{options.length} pedido(s) · {work.length} etiqueta(s)</span>
    </div>}
    <p className="break-words text-sm">{current.job.unitTitles?.[current.unitIndex] || current.job.title}{current.job.link.unitCount! > 1 && <> · <strong className="text-pink-200">Pedido Composto: {current.job.link.unitCount} Pedidos</strong> · Unidade {current.unitIndex + 1}</>}</p>
    {ready !== work.length && <p role="status" className="text-sm text-gray-300">Recuperando rascunhos · {ready} de {work.length} etiquetas…</p>}
    {progress && <p role="status" className="text-sm text-purple-200">{progress}</p>}
    {work.map((job, index) => <ManualWorkstationLabel key={job.draftKey} job={job} index={index} owner={owner} fonts={fonts} api={api}
      activeUnit={index === current.labelIndex ? current.unitIndex : -1} register={register} onBusyChange={setBusy} onQueue={queueAll} allReady={ready === work.length} />)}
  </div>;
}

function ManualWorkstationLabel({ job, index, owner, fonts, api, activeUnit, register, onBusyChange, onQueue, allReady }: {
  key?: string; job: ManualWorkstationJob; index: number; owner?: string; fonts: PersonalizationFont[]; api?: StaffPdfApi; activeUnit: number;
  register(index: number, units: FreePdfProject[]): void; onBusyChange(busy: boolean): void; onQueue(): Promise<string>; allReady: boolean;
}) {
  const draft = useStaffPdfDraft(owner, job.draftKey, job.project);
  const [units, setUnits] = React.useState<FreePdfProject[]>(), [error, setError] = React.useState(''), [recovered, setRecovered] = React.useState(false);
  const current = React.useRef<FreePdfProject[]>([]);
  const visited = React.useRef(new Set<number>());
  const [importVersion, setImportVersion] = React.useState(0);
  React.useEffect(() => {
    if (!draft.ready || current.current.length) return;
    try {
      // Recover older incomplete drafts without discarding existing artwork.
      const restored = upgradeManualTracking(fillFreePdfPages(draft.value, job.project, manualMinimumPages(job.link.unitCount!)), job.link.barcode);
      const next = splitManualWorkstations(restored, job.link.unitCount!);
      current.current = next; setUnits(next); register(index, next);
      if (draft.value.pages.length < manualMinimumPages(job.link.unitCount!)) { setRecovered(true); void draft.save(() => joinManualWorkstations(next)); }
    } catch (failure) { setError((failure as Error).message); }
  }, [draft.ready, draft.value, job, register, index]);
  if (activeUnit >= 0) visited.current.add(activeUnit);
  if (error) return <p role="alert" className="text-red-200">{error}</p>;
  if (!units) return null;
  function changed(unit: number, project: FreePdfProject) {
    const next = current.current.map((value, position) => position === unit ? project : value);
    current.current = next; setUnits(next); register(index, next);
    void draft.save(() => joinManualWorkstations(next));
  }
  function importLabel(project: FreePdfProject) {
    const next = splitManualWorkstations(project, job.link.unitCount!);
    current.current = next; setUnits(next); register(index, next);
    void draft.save(() => joinManualWorkstations(next));
    setImportVersion(value => value + 1);
  }
  return <>{activeUnit >= 0 && recovered && <p role="status" className="text-sm text-emerald-200">Rascunho recuperado: páginas faltantes adicionadas. Revise a arte de cada unidade.</p>}{draft.error && <p role="alert" className="text-red-200">{draft.error}</p>}{units.map((project, unit) => visited.current.has(unit) && <FreePdfEditorContent key={unit + ":" + importVersion}
    fonts={fonts} api={api} initialProject={project} manualLabel={{ ...job.link, unitCount: 1 }}
    active={unit === activeUnit} onBusyChange={onBusyChange} pageLimit={STAFF_PDF_MAX_PAGES - units.reduce((total, value, position) => total + (position === unit ? 0 : value.pages.length), 0)}
    onProjectChange={value => changed(unit, value)} onQueueWorkstations={allReady ? onQueue : undefined} workstationCount={units.length} onExportWorkstations={() => joinManualWorkstations(current.current)} onImportWorkstations={importLabel} />)}</>;
}
