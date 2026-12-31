import React from 'react';
import { Printer } from 'lucide-react';
import type { ManualWorkstationJob } from './FreePdfEditor';
import ManualLabelBulkPrint, { type ManualPrintTarget } from './ManualLabelBulkPrint';
import type { PersonalizationFont } from '../lib/textCustomization';
import { staffPdfOutputName } from '../lib/staffPdf';
import type { StaffPdfApi } from '../services/staffPdfService';
import { fillFreePdfPages } from '../lib/freePdf';
import type { LabelCategoryDirectory, LabelArchiveHeader } from '../lib/staffLabelImport';
import { manualLabelUnitCount, manualMinimumPages, manualLabelEntries, filteredManualCategories, manualOrderStage, isManualPending, type ManualOrderStatus, filterManualLabels, type ManualLabelSort, type ManualLabelEntry, type ManualLabelLink, type ManualCategorySort } from '../lib/workshopManualOrders';
import { defaultFreePdfProject, withManualTracking } from '../services/freePdfDefault';
import { labelPdfFile } from '../services/staffLabelArchive';
import { staffPdfPreviewPage } from '../services/pdfPreview';
import type { PreparedManualPdf } from '../lib/staffPdfQueue';
import type { StaffPdfMarketplace } from '../lib/staffPdfMarketplace';
import ConfirmDialog from './ConfirmDialog';
import EditorModal from './EditorModal';
import ManualDeadlineFilter from './ManualDeadlineFilter';
import type { ManualDeadlineRange } from '../lib/manualDeadlineRange';
const ManualWorkstationEditor = React.lazy(() => import("./FreePdfEditor").then(module => ({ default: module.ManualWorkstationEditor })));

const button = 'ui-button border border-gray-700 hover:border-pink-400 disabled:opacity-40';
const field = 'ui-field min-w-0 w-full border border-gray-700 bg-black';

function quantityProblem(entry: ManualLabelEntry) {
  try { manualMinimumPages(manualLabelUnitCount(entry.label) ?? 0); return ''; }
  catch (error) { return (error as Error).message; }
}
function ProductMetadata({ entry, status }: { entry: ManualLabelEntry; status?: ManualOrderStatus }) {
  const label = entry.label.products;
  const worksheet = status?.worksheetProducts ?? [];
  return <div className="mt-1 space-y-1 text-xs text-gray-300">
    {label.map((product, index) => <span key={index} className="block break-words">SKU: {product.sku || 'Não identificado'} · Variação: {product.variation || 'Não identificada'}</span>)}
    {worksheet.length > 0 && label.some(product => !product.sku || !product.variation) && worksheet.map((product, index) =>
      <span key={'worksheet' + index} className="block break-words">Planilha · SKU: {product.sku || 'Não identificado'} · Variação: {product.variation || 'Não informada'}</span>)}
  </div>;
}
function CompositionBadge({ entry }: { entry: ManualLabelEntry }) {
  const count = manualLabelUnitCount(entry.label);
  return count === null
    ? <span className="mt-1 block text-xs text-amber-300">Quantidade do PDF não confirmada</span>
    : count > 1 ? <span className="mt-1 block text-xs font-semibold text-pink-200">Pedido Composto: {count} Pedidos · {count * 2} páginas</span> : null;
}

function LabelPreview({ entry, api, onClose, onEdit, canEdit }: { entry: ManualLabelEntry; api: NonNullable<StaffPdfApi['labelCategories']>; onClose(): void; onEdit(): void; canEdit: boolean }) {
  const canvas = React.useRef<HTMLCanvasElement>(null), [error, setError] = React.useState(''), [ready, setReady] = React.useState(false), [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    const controller = new AbortController(); setError(''); setReady(false);
    void (async () => {
      const pdf = await labelPdfFile(api.archive, entry.header, [entry.label.number!], controller.signal);
      const bitmap = await createImageBitmap(await staffPdfPreviewPage(pdf));
      try {
        if (controller.signal.aborted || !canvas.current) return;
        const target = canvas.current, scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        target.width = Math.round(bitmap.width * scale); target.height = Math.round(bitmap.height * scale);
        const context = target.getContext('2d'); if (!context) throw new Error('A prévia não está disponível neste navegador.');
        context.drawImage(bitmap, 0, 0, target.width, target.height); setReady(true);
      } finally { bitmap.close(); }
    })().catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [api, entry, attempt]);
  return <EditorModal wide title="Prévia da etiqueta" closeLabel="Fechar prévia da etiqueta" doneLabel="Voltar às etiquetas" onClose={onClose}
    footerActions={<button className={button + ' bg-pink-600'} disabled={!canEdit || Boolean(quantityProblem(entry))} onClick={onEdit}>Editar pedido</button>}
    footerText={entry.header.name + ' · Página ' + entry.label.number}>
    <p className="mb-2 break-words font-semibold">{entry.title}</p><ProductMetadata entry={entry} /><CompositionBadge entry={entry} />{quantityProblem(entry) && <p role="alert" className="my-2 text-sm text-amber-200">{quantityProblem(entry)}</p>}<p className="mb-4 break-all text-sm text-pink-200">{entry.label.tracking?.barcode || 'Rastreio não identificado'}</p>
    {!entry.label.tracking?.barcode && <p role="alert" className="mb-3 text-sm text-amber-200">Esta etiqueta precisa de um rastreio legível. Atualize a leitura em Importar etiquetas antes de editar o pedido.</p>}
    {entry.label.tracking?.barcode && !canEdit && <p className="mb-3 text-sm text-gray-300">O pedido já está vinculado à planilha, à fila ou a um lote. Confira a produção no fluxo correspondente.</p>}
    {error ? <div className="space-y-3"><p role="alert" className="text-red-200">{error}</p><button className={button} onClick={() => setAttempt(n => n + 1)}>Tentar carregar etiqueta</button></div> : !ready && <p role="status">Carregando etiqueta…</p>}
    <canvas ref={canvas} hidden={!ready || Boolean(error)} aria-label="Prévia da etiqueta importada" className="mx-auto h-auto max-w-full bg-white" />
  </EditorModal>;
}

export default function WorkshopManualOrders({ api, fonts, owner, onQueue, queuedBarcodes = [], automaticQueuedBarcodes = [], active = true, canOperateCheckout = true }: { active?: boolean; canOperateCheckout?: boolean; api: StaffPdfApi; fonts: PersonalizationFont[]; owner?: string; onQueue(items: { manual: PreparedManualPdf; marketplace?: StaffPdfMarketplace }[]): Promise<string>; queuedBarcodes?: string[]; automaticQueuedBarcodes?: string[] }) {
  const [entries, setEntries] = React.useState<ManualLabelEntry[]>([]), [directory, setDirectory] = React.useState<LabelCategoryDirectory>({ categories: [], assignments: {} });
  const [marking, setMarking] = React.useState<{ entries: ManualLabelEntry[]; stage: 'done' | 'packed' }>();
  const [selection, setSelection] = React.useState<Set<string>>(new Set());
  const [printing, setPrinting] = React.useState<ManualPrintTarget[]>();
  const [message, setMessage] = React.useState('');
  const [editorBusy, setEditorBusy] = React.useState(false);
  const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [progress, setProgress] = React.useState(''), [revision, setRevision] = React.useState(0);
  const [category, setCategory] = React.useState(''), [query, setQuery] = React.useState(''), [file, setFile] = React.useState(''), [sort, setSort] = React.useState<ManualCategorySort>('name-asc');
  const [statusFilter, setStatusFilter] = React.useState<'todo' | 'done' | 'packed'>('todo');
  const [preview, setPreview] = React.useState<ManualLabelEntry>(), [editing, setEditing] = React.useState<ManualWorkstationJob[]>();
  const [statuses, setStatuses] = React.useState<Record<string, ManualOrderStatus>>({}), [routingError, setRoutingError] = React.useState(''), [routingBusy, setRoutingBusy] = React.useState(true), [routingRevision, setRoutingRevision] = React.useState(0);
  const deadlines = Object.fromEntries((Object.entries(statuses) as [string, ManualOrderStatus][]).map(([code, status]) => [code, status.dueDay]));
  const loadingDates = routingBusy, deadlineError = routingError;
  const [shippingRange, setShippingRange] = React.useState<ManualDeadlineRange | null>(null), [labelSort, setLabelSort] = React.useState<ManualLabelSort>('name-asc');
  const locked = React.useRef(false), alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  React.useEffect(() => {
    const controller = new AbortController(), labels = api.labelCategories;
    if (!labels || !active) return;
    setBusy(true); setError(''); setProgress('Carregando etiquetas da equipe…');
    void (async () => {
      const headers = (await labels.archive.list()).filter(header => header.state === 'ready' && !header.closedAt);
      const imports: Parameters<typeof manualLabelEntries>[0] = [];
      for (let i = 0; i < headers.length; i += 6) {
        controller.signal.throwIfAborted();
        setProgress(`Carregando etiquetas · ${Math.min(i + 6, headers.length)} de ${headers.length}…`);
        imports.push(...await Promise.all(headers.slice(i, i + 6).map(async header => ({ header, pages: await labels.archive.read(header) }))));
      }
      controller.signal.throwIfAborted();
      const items = manualLabelEntries(imports), categories = await labels.lookup([...new Set(items.flatMap(entry => entry.label.products.map(product => product.key)))]);
      controller.signal.throwIfAborted();
      setEntries(items); setDirectory(categories);
    })().catch(error => { if (!controller.signal.aborted) setError(error.message); }).finally(() => { if (!controller.signal.aborted) { setBusy(false); setProgress(''); } });
    return () => controller.abort();
  }, [api, revision, active]);
  React.useEffect(() => {
    if (!active) return;
    let live = true;
    setRoutingBusy(true); setRoutingError('');
    const codes = [...new Set<string>(entries.flatMap(entry => entry.label.tracking?.barcode ? [entry.label.tracking.barcode] : []))];
    void (async () => {
      if (!codes.length) { if (live) setStatuses({}); return; }
      if (!api.manualOrders) throw new Error('A consulta dos pedidos manuais não está disponível nesta sessão.');
      const result = await api.manualOrders.lookup(codes);
      if (live) setStatuses(result);
    })().catch(error => { if (live) { setStatuses({}); setRoutingError(error.message || 'Não foi possível verificar a correspondência com a planilha. Atualize os pedidos manuais.'); } })
      .finally(() => { if (live) setRoutingBusy(false); });
    return () => { live = false; };
  }, [api, entries, active, routingRevision]);
  React.useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => { clearTimeout(timer); timer = setTimeout(() => setRoutingRevision(n => n + 1), 250); };
    const stop = api.manualOrders?.watchWorksheetChanges?.(change => { if (change?.labels) setRevision(n => n + 1); else refresh(); });
    window.addEventListener('gb:manual-orders-updated', refresh);
    return () => { clearTimeout(timer); stop?.(); window.removeEventListener('gb:manual-orders-updated', refresh); };
  }, [active, api]);
  React.useEffect(() => { setSelection(new Set()); }, [category, file, statusFilter, shippingRange, query]);
  const queued = new Set(queuedBarcodes);
  function canEdit(entry: ManualLabelEntry) {
    const code = entry.label.tracking?.barcode;
    const status = code ? statuses[code] : undefined;
    return Boolean(code && status && !status.done && !status.inBatch && !queued.has(code) &&
      isManualPending(status) && !routingBusy && !routingError);
  }
  const actionable = (entry: ManualLabelEntry, stage: 'done' | 'packed') => {
    const status = statuses[entry.label.tracking?.barcode ?? ''];
    return Boolean(status && (isManualPending(status) || status.done) && (stage === 'done' ? !status.done : status.canMarkPacked !== false && !status.packedDay));
  };
  const isReprint = (entry: ManualLabelEntry) => Boolean(statuses[entry.label.tracking?.barcode ?? '']?.packedDay);
  const printProblem = (entry: ManualLabelEntry) => {
    if (!entry.label.tracking?.barcode) return 'Rastreio não identificado.';
    if (isReprint(entry)) return ''; // Checkout revalidates the active label, manifest and existing fulfillment.
    if (!actionable(entry, 'packed')) return 'O pedido não está disponível para embalagem.';
    if (manualLabelUnitCount(entry.label) === null) return 'Quantidade não confirmada. Releia a quantidade do PDF ou confira no checkout.';
    return '';
  };
  const linkFor = (entry: ManualLabelEntry): ManualLabelLink => ({
    importId: entry.header.id, revision: entry.header.revision, number: entry.label.number!, barcode: entry.label.tracking!.barcode,
  });
  async function mark() {
    if (!marking || !api.manualOrders?.mark || locked.current) return;
    const { entries: targets, stage } = marking;
    locked.current = true; setBusy(true); setError(''); setMessage('');
    let completed = 0; const failures: string[] = [];
    try {
      const size = api.manualOrders.markMany ? 25 : 4;
      for (let start = 0; start < targets.length; start += size) {
        const group = targets.slice(start, start + size);
        if (api.manualOrders.markMany) {
          try {
            const results = new Map((await api.manualOrders.markMany(group.map(linkFor), stage)).map(result => [result.barcode, result]));
            for (const entry of group) {
              const code = entry.label.tracking!.barcode, result = results.get(code);
              if (result && !result.error) completed++;
              else failures.push(code + ': ' + (result?.error ?? 'Resposta não confirmada.'));
            }
          } catch (failure) { failures.push(...group.map(entry => entry.label.tracking?.barcode + ': ' + (failure as Error).message)); }
        } else {
          await Promise.all(group.map(async entry => {
            try { await api.manualOrders!.mark!(linkFor(entry), stage); completed++; }
            catch (failure) { failures.push(entry.label.tracking?.barcode + ': ' + (failure as Error).message); }
          }));
        }
        setProgress(`Atualizando pedidos · ${Math.min(start + size, targets.length)} de ${targets.length}…`);
      }
      setMarking(undefined); setPreview(undefined); setSelection(new Set()); setRoutingRevision(n => n + 1);
      setMessage(`${completed} pedido(s) marcado(s) como ${stage === 'done' ? 'feito(s)' : 'embalado(s) e enviado(s)'}.`);
      if (failures.length) setError(`${failures.length} pedido(s) não atualizado(s): ${failures.join(' · ')}`);
      window.dispatchEvent(new Event('gb:manual-orders-updated'));
    } finally { locked.current = false; setBusy(false); setProgress(''); }
  }
  async function edit(targets: ManualLabelEntry[]) {
    if (locked.current || !targets.length || targets.some(entry => !canEdit(entry) || quantityProblem(entry))) return;
    locked.current = true; setPreview(undefined); setBusy(true); setError(''); setProgress('Preparando pedidos com rastreio…');
    try {
      const library = await api.list(), template = await defaultFreePdfProject();
      const work: ManualWorkstationJob[] = [];
      for (const [index, entry] of targets.entries()) {
        const unitCount = manualLabelUnitCount(entry.label) ?? 0, minimum = manualMinimumPages(unitCount);
        const link = { ...linkFor(entry), unitCount };
        // Reuse the immutable template PDF blob; each label has its own project and tracking layers.
        const project = await withManualTracking(fillFreePdfPages(template, template, minimum), link.barcode, library.barcodeDefault);
        project.name = staffPdfOutputName(entry.title.slice(0, 70) + ' ' + link.barcode);
        const unitTitles = entry.label.products.flatMap(product => Array.from({ length: product.quantity! }, () => [product.description || product.sku, product.variation].filter(Boolean).join(' · ')));
        work.push({ title: entry.title, unitTitles, project, link, draftKey: 'manual-order-v1:' + entry.key });
        setProgress(`Preparando pedidos · ${index + 1} de ${targets.length}…`);
      }
      if (alive.current) setEditing(work);
    } catch (error) { if (alive.current) setError((error as Error).message); }
    finally { locked.current = false; if (alive.current) { setBusy(false); setProgress(''); } }
  }
  async function enqueue(items: PreparedManualPdf[]) {
    const message = await onQueue(items.map(manual => ({ manual, marketplace: statuses[manual.manifest.manualLabel!.barcode]?.marketplace })));
    setEditing(undefined); setSelection(new Set()); return message;
  }
  const seen = new Set<string>(), automaticQueued = new Set(automaticQueuedBarcodes);
  const available = entries.filter(entry => !entry.header.closedAt && (!file || file === entry.header.id)).filter(entry => {
    const code = entry.label.tracking?.barcode;
    if (!code) return true;
    if (statusFilter === 'todo' && automaticQueued.has(code)) return false;
    if (seen.has(code)) return false;
    seen.add(code); return true;
  });
  const groups = filteredManualCategories(directory, available, statuses, statusFilter, shippingRange, queued, sort);
  const selected = groups.find(group => group.id === category);
  const labels = filterManualLabels(selected?.entries ?? [], deadlines, query, '', deadlineError ? 'name-asc' : labelSort, statuses);
  const selectedLabels = labels.filter(entry => selection.has(entry.key));
  const listBusy = busy || routingBusy || Boolean(routingError);
  const printIssues = selectedLabels.map(entry => ({ entry, reason: printProblem(entry) })).filter(item => item.reason);
  const repeatedTracking = new Set(selectedLabels.map(entry => entry.label.tracking?.barcode)).size !== selectedLabels.length;
  const editIssues = selectedLabels.map(entry => ({ entry, reason: !canEdit(entry) ? 'Não é um pedido manual pendente disponível para edição.' : quantityProblem(entry) })).filter(item => item.reason);
  const allSelected = labels.length > 0 && selectedLabels.length === labels.length;
  const selectionRef = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { if (selectionRef.current) selectionRef.current.indeterminate = selectedLabels.length > 0 && !allSelected; }, [selectedLabels.length, allSelected]);
  const uncategorized = groups.find(group => group.id === 'manual:uncategorized')?.entries.length ?? 0;
  const files = [...new Map<string, LabelArchiveHeader>((entries as ManualLabelEntry[]).map(entry => [entry.header.id, entry.header])).values()].sort((a, b) => b.importedAt - a.importedAt);
  if (!api.labelCategories) return <p className="text-sm text-gray-400">A importação de etiquetas não está disponível nesta sessão.</p>;
  return <section aria-label="Pedidos manuais" className="min-w-0 space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-xl font-bold">Pedidos manuais</h3><p className="mt-1 max-w-3xl text-sm text-gray-400">Pendentes: somente pedidos manuais. Feitos e embalados: pedidos de todas as origens.</p></div><button className={button} disabled={busy} onClick={() => setRevision(n => n + 1)}>Atualizar pedidos manuais</button></header>
    {error && <p role="alert" className="rounded-lg border border-red-500/40 p-3 text-red-200">{error}</p>}
    {message && <p role="status" className="text-sm text-emerald-300">{message}</p>}
    {progress && <p role="status" className="text-sm text-pink-200">{progress}</p>}
    {routingBusy && <p role="status" className="text-sm text-pink-200">Verificando pedidos da planilha…</p>}
    {routingError && <p role="alert" className="rounded-lg border border-amber-500/40 p-3 text-sm text-amber-200">{routingError} A classificação fica suspensa até a consulta ser concluída. Use Atualizar pedidos manuais para tentar novamente.</p>}

    {editing ? <>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-700 p-3"><button className={button} disabled={editorBusy} onClick={() => setEditing(undefined)}>Voltar às categorias</button><p className="text-sm">{editing.length} etiqueta(s) selecionada(s) · {editing.reduce((sum, job) => sum + job.link.unitCount!, 0)} pedido(s)</p></div>
      <React.Suspense fallback={<p role="status">Abrindo estações de edição…</p>}><ManualWorkstationEditor fonts={fonts} api={api} owner={owner} work={editing} onQueue={enqueue} onBusyChange={setEditorBusy} /></React.Suspense>
    </> : <>
      <details className="rounded-xl border border-gray-800 p-4" open><summary className="cursor-pointer font-semibold">Categorias · {directory.categories.length}</summary>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4"><label className="grid gap-1 text-sm">Situação do pedido<select className={field} value={statusFilter} onChange={event => setStatusFilter(event.target.value as typeof statusFilter)}><option value="todo">Pedidos manuais pendentes</option><option value="done">Pedido Feito</option><option value="packed">Pedido Embalado</option></select></label><label className="grid gap-1 text-sm">Ordenar categorias<select className={field} value={sort} onChange={event => setSort(event.target.value as ManualCategorySort)}><option value="name-asc">Nome · 0–9 / A–Z</option><option value="name-desc">Nome · Z–A / 9–0</option><option value="count-asc">Quantidade · crescente</option><option value="count-desc">Quantidade · decrescente</option></select></label><label className="grid gap-1 text-sm">Arquivo de etiquetas<select className={field} value={file} onChange={event => setFile(event.target.value)}><option value="">Todos os arquivos</option>{files.map(header => <option key={header.id} value={header.id}>{header.name} · {new Date(header.importedAt).toLocaleDateString('pt-BR')}</option>)}</select></label><ManualDeadlineFilter value={shippingRange} onChange={setShippingRange} disabled={routingBusy || Boolean(routingError)} /></div>
        <div className="mt-4 grid max-h-[45dvh] gap-2 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3">{groups.map(group => <button key={group.id} disabled={busy || routingBusy || Boolean(routingError)} className={button + ' flex min-w-0 items-center justify-between gap-3 text-left ' + (category === group.id ? 'border-pink-400 bg-pink-500/10' : '')} aria-pressed={category === group.id} onClick={() => { setCategory(group.id); setQuery(''); }}><span className="break-words">{group.name}</span><span className="shrink-0 rounded-full bg-pink-500/15 px-2 py-1 text-xs text-pink-200">{group.entries.length} etiqueta(s)</span></button>)}</div>
        {!busy && !groups.length && <p className="mt-3 text-sm text-gray-400">Nenhuma categoria encontrada. Cadastre as categorias em Importar etiquetas.</p>}
      </details>
      {uncategorized > 0 && <p className="text-sm text-amber-200">{uncategorized} etiqueta(s) ainda sem categoria. Categorize em Importar etiquetas para organizá-las por categoria.</p>}
      {selected && <section aria-label={'Etiquetas de ' + selected.name} className="space-y-3 rounded-xl border border-gray-800 p-4"><h4 className="font-semibold">{selected.name} · {selected.entries.length} etiqueta(s)</h4><div className="flex flex-wrap items-end gap-3"><label className="grid min-w-48 flex-1 gap-1 text-sm">Buscar etiquetas<input className={field} value={query} onChange={event => setQuery(event.target.value)} placeholder="Produto, SKU ou rastreio" /></label>
        <label className="grid min-w-48 flex-1 gap-1 text-sm">Ordenar etiquetas<select className={field} value={labelSort} disabled={loadingDates || Boolean(deadlineError)} onChange={event => setLabelSort(event.target.value as ManualLabelSort)}><option value="name-asc">Nome · 0–9 / A–Z</option><option value="deadline-asc">Prazo de postagem · crescente</option><option value="deadline-desc">Prazo de postagem · decrescente</option></select></label>
          <div className="flex flex-wrap items-center gap-2">
            <button className={button + ' ui-button--primary'} disabled={listBusy || !selectedLabels.length || selectedLabels.some(entry => !canEdit(entry) || Boolean(quantityProblem(entry)))} title="Abrir uma estação por unidade das etiquetas selecionadas" onClick={() => void edit(selectedLabels)}>Editar selecionados</button>
            {api.manualOrders?.mark && <><button className={button} disabled={listBusy || !selectedLabels.length || selectedLabels.some(entry => !actionable(entry, 'done'))} onClick={() => setMarking({ entries: selectedLabels, stage: 'done' })}>Pedido Feito</button><button className={button} disabled={listBusy || !selectedLabels.length || selectedLabels.some(entry => !actionable(entry, 'packed'))} onClick={() => setMarking({ entries: selectedLabels, stage: 'packed' })}>Pedido Embalado</button></>}
            <button className="admin-icon-action" aria-label="Imprimir etiquetas selecionadas" title="Imprimir ou reimprimir etiquetas selecionadas" disabled={listBusy || !canOperateCheckout || !api.checkout || !selectedLabels.length || printIssues.length > 0 || repeatedTracking} onClick={() => setPrinting(selectedLabels.map(entry => ({ ...entry, reprint: isReprint(entry) })))}><Printer size={19} /></button>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm"><input ref={selectionRef} type="checkbox" checked={allSelected} disabled={listBusy || !labels.length} onChange={() => setSelection(allSelected ? new Set() : new Set(labels.map(entry => entry.key)))} />Selecionar todas as etiquetas{query ? ' da busca' : ' da categoria'} · {selectedLabels.length} selecionada(s)</label>
        {editIssues.length > 0 && <div className="space-y-1 text-xs text-gray-400"><p>Para editar, selecione apenas pedidos manuais pendentes com quantidade confirmada.</p>{editIssues.map(({ entry, reason }) => <p key={entry.key}>{entry.label.tracking?.barcode || entry.title} · {reason}</p>)}</div>}
        {selectedLabels.length > 0 && (!canOperateCheckout || !api.checkout) && <p className="text-xs text-gray-400">Impressão indisponível: requer acesso ao checkout e uma estação de impressão.</p>}
        {printIssues.map(({ entry, reason }) => <p className="text-xs text-amber-200" key={entry.key}>Impressão · {entry.label.tracking?.barcode || entry.title} · {reason}</p>)}
        {repeatedTracking && <p className="text-xs text-amber-200">Selecione apenas uma etiqueta por rastreio para evitar impressão duplicada.</p>}
        {loadingDates ? <p role="status" className="text-sm text-gray-400">Consultando prazos de postagem…</p> : deadlineError ? <p role="alert" className="text-sm text-amber-200">{deadlineError} Use Atualizar pedidos manuais para tentar novamente.</p> : !shippingRange && labelSort !== 'name-asc' ? <p className="text-xs text-gray-400">Etiquetas sem prazo aparecem no fim da lista.</p> : null}
        <ol className="max-h-[60dvh] space-y-2 overflow-y-auto">{labels.map(entry => { return <li key={entry.key} className="flex items-start gap-2 rounded-lg border border-gray-700 p-1"><input className="mt-3 ml-2 shrink-0" type="checkbox" aria-label={'Selecionar ' + entry.title + ' · ' + entry.label.tracking?.barcode} checked={selection.has(entry.key)} disabled={listBusy} onChange={event => setSelection(previous => { const next = new Set(previous); if (event.target.checked) next.add(entry.key); else next.delete(entry.key); return next; })} /><button className={button + ' w-full text-left' + (manualOrderStage(entry, statuses, queued) === 'done' ? ' border-emerald-400! hover:border-emerald-300!' : manualOrderStage(entry, statuses, queued) === 'review' ? ' border-amber-400! hover:border-amber-300!' : '')} disabled={busy || routingBusy || Boolean(routingError)} onClick={() => setPreview(entry)}><span className="block break-words">{entry.title}</span><ProductMetadata entry={entry} status={statuses[entry.label.tracking?.barcode ?? '']} /><CompositionBadge entry={entry} />{manualOrderStage(entry, statuses, queued) === 'review' && <span className="mt-1 block text-xs font-semibold text-amber-300">Em revisão · aguardando conclusão do lote{queued.has(entry.label.tracking?.barcode ?? '') ? ' · Na fila principal' : ''}</span>}{statuses[entry.label.tracking?.barcode ?? '']?.packedDay && <span className="mt-1 block text-xs font-semibold text-pink-200">Pedido Embalado · {statuses[entry.label.tracking?.barcode ?? '']!.packedDay!.split('-').reverse().join('/')}</span>}{statuses[entry.label.tracking?.barcode ?? '']?.done && <span className="mt-1 block text-xs font-semibold text-emerald-300">Pedido Feito{statuses[entry.label.tracking?.barcode ?? '']?.completedAt ? ' · ' + new Date(statuses[entry.label.tracking?.barcode ?? '']!.completedAt!).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : ''}</span>}<span className="mt-1 block break-all text-xs text-pink-200">{entry.label.tracking?.barcode || 'Rastreio não identificado'}</span><span className="mt-1 block text-xs text-gray-300">{loadingDates ? 'Consultando prazo…' : deadlineError ? 'Prazo indisponível' : deadlines[entry.label.tracking?.barcode ?? ''] ? 'Postar até ' + deadlines[entry.label.tracking?.barcode ?? '']!.split('-').reverse().join('/') : 'Prazo de postagem não identificado'}</span><span className="mt-1 block break-words text-xs text-gray-400">{entry.header.name} · Página {entry.label.number} · Importada em {new Date(entry.header.importedAt).toLocaleDateString('pt-BR')}</span></button></li>; })}</ol>{!labels.length && <p className="text-sm text-gray-400">Nenhuma etiqueta encontrada nesta categoria.</p>}
      </section>}
      {!busy && !entries.length && <p className="text-sm text-gray-400">Importe e classifique as etiquetas para começar.</p>}
    </>}
    {marking && <ConfirmDialog title={marking.stage === 'done' ? 'Marcar pedido como feito?' : 'Marcar pedido como embalado e enviado?'} message={marking.entries.length + ' etiqueta(s) selecionada(s)' + (marking.stage === 'done' ? '. Registra a produção concluída sem imprimir PDF ou etiqueta.' : '. Conclui produção, embalagem e envio sem acionar a impressora.')} confirmLabel="Confirmar" busy={busy} onConfirm={() => void mark()} onCancel={() => setMarking(undefined)} />}
    {canOperateCheckout && api.checkout && <ManualLabelBulkPrint api={api.checkout} owner={owner} entries={printing} onClose={() => setPrinting(undefined)} onPrinted={() => { setSelection(new Set()); setRoutingRevision(n => n + 1); }} />}
    {preview && <LabelPreview entry={preview} api={api.labelCategories} canEdit={canEdit(preview)} onClose={() => setPreview(undefined)} onEdit={() => void edit([preview])} />}
  </section>;
}
