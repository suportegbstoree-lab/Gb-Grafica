import React from 'react';
import type { PersonalizationFont } from '../lib/textCustomization';
import { staffPdfOutputName } from '../lib/staffPdf';
import type { StaffPdfApi } from '../services/staffPdfService';
import { fillFreePdfPages, type FreePdfProject } from '../lib/freePdf';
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
const FreePdfEditor = React.lazy(() => import("./FreePdfEditor"));

const button = 'ui-button border border-gray-700 hover:border-pink-400 disabled:opacity-40';
const field = 'ui-field min-w-0 w-full border border-gray-700 bg-black';

function quantityProblem(entry: ManualLabelEntry) {
  try { manualMinimumPages(manualLabelUnitCount(entry.label) ?? 0); return ''; }
  catch (error) { return (error as Error).message; }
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
    <p className="mb-2 break-words font-semibold">{entry.title}</p><CompositionBadge entry={entry} />{quantityProblem(entry) && <p role="alert" className="my-2 text-sm text-amber-200">{quantityProblem(entry)}</p>}<p className="mb-4 break-all text-sm text-pink-200">{entry.label.tracking?.barcode || 'Rastreio não identificado'}</p>
    {!entry.label.tracking?.barcode && <p role="alert" className="mb-3 text-sm text-amber-200">Esta etiqueta precisa de um rastreio legível. Atualize a leitura em Importar etiquetas antes de editar o pedido.</p>}
    {entry.label.tracking?.barcode && !canEdit && <p className="mb-3 text-sm text-gray-300">O pedido já está vinculado à planilha, à fila ou a um lote. Confira a produção no fluxo correspondente.</p>}
    {error ? <div className="space-y-3"><p role="alert" className="text-red-200">{error}</p><button className={button} onClick={() => setAttempt(n => n + 1)}>Tentar carregar etiqueta</button></div> : !ready && <p role="status">Carregando etiqueta…</p>}
    <canvas ref={canvas} hidden={!ready || Boolean(error)} aria-label="Prévia da etiqueta importada" className="mx-auto h-auto max-w-full bg-white" />
  </EditorModal>;
}

export default function WorkshopManualOrders({ api, fonts, owner, onQueue, queuedBarcodes = [], automaticQueuedBarcodes = [], active = true }: { active?: boolean; api: StaffPdfApi; fonts: PersonalizationFont[]; owner?: string; onQueue(manual: PreparedManualPdf, marketplace?: StaffPdfMarketplace): Promise<string>; queuedBarcodes?: string[]; automaticQueuedBarcodes?: string[] }) {
  const [entries, setEntries] = React.useState<ManualLabelEntry[]>([]), [directory, setDirectory] = React.useState<LabelCategoryDirectory>({ categories: [], assignments: {} });
  const [marking, setMarking] = React.useState<{ entry: ManualLabelEntry; stage: 'done' | 'packed' }>();
  const [editorBusy, setEditorBusy] = React.useState(false);
  const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [progress, setProgress] = React.useState(''), [revision, setRevision] = React.useState(0);
  const [category, setCategory] = React.useState(''), [query, setQuery] = React.useState(''), [file, setFile] = React.useState(''), [sort, setSort] = React.useState<ManualCategorySort>('name-asc');
  const [statusFilter, setStatusFilter] = React.useState<'todo' | 'done' | 'packed'>('todo');
  const [preview, setPreview] = React.useState<ManualLabelEntry>(), [editing, setEditing] = React.useState<{ entry: ManualLabelEntry; project: FreePdfProject; link: ManualLabelLink }>();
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
  const queued = new Set(queuedBarcodes);
  function canEdit(entry: ManualLabelEntry) {
    const code = entry.label.tracking?.barcode;
    const status = code ? statuses[code] : undefined;
    return Boolean(code && status && !status.done && !status.inBatch && !queued.has(code) &&
      isManualPending(status) && !routingBusy && !routingError);
  }
  async function mark() {
    if (!marking || !api.manualOrders?.mark || locked.current) return;
    const { entry, stage } = marking, code = entry.label.tracking?.barcode;
    if (!code) return;
    locked.current = true; setBusy(true); setError('');
    try {
      await api.manualOrders.mark({ importId: entry.header.id, revision: entry.header.revision, number: entry.label.number!, barcode: code }, stage);
      setMarking(undefined); setPreview(undefined); setRoutingRevision(n => n + 1);
      window.dispatchEvent(new Event('gb:manual-orders-updated'));
    } catch (failure) { setError((failure as Error).message); setMarking(undefined); }
    finally { locked.current = false; setBusy(false); }
  }
  async function edit(entry: ManualLabelEntry) {
    if (locked.current || !entry.label.tracking?.barcode || !canEdit(entry)) return;
    locked.current = true; setPreview(undefined); setBusy(true); setError(''); setProgress('Preparando pedido com rastreio…');
    try {
      const unitCount = manualLabelUnitCount(entry.label) ?? 0, minimum = manualMinimumPages(unitCount);
      const link: ManualLabelLink = { importId: entry.header.id, revision: entry.header.revision, number: entry.label.number!, barcode: entry.label.tracking.barcode, unitCount };
      const library = await api.list();
      const template = await defaultFreePdfProject();
      const project = await withManualTracking(fillFreePdfPages(template, template, minimum), link.barcode, library.barcodeDefault);
      project.name = staffPdfOutputName(entry.title.slice(0, 70) + ' ' + link.barcode);
      if (alive.current) setEditing({ entry, project, link });
    } catch (error) { if (alive.current) setError((error as Error).message); }
    finally { locked.current = false; if (alive.current) { setBusy(false); setProgress(''); } }
  }
  async function enqueue(manual: PreparedManualPdf) {
    const code = manual.manifest.manualLabel!.barcode;
    const message = await onQueue(manual, statuses[code]?.marketplace);
    setEditing(undefined); return message;
  }
  if (!api.labelCategories) return <p className="text-sm text-gray-400">A importação de etiquetas não está disponível nesta sessão.</p>;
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
  const labels = filterManualLabels(selected?.entries ?? [], deadlines, query, '', deadlineError ? 'name-asc' : labelSort);
  const uncategorized = groups.find(group => group.id === 'manual:uncategorized')?.entries.length ?? 0;
  const files = [...new Map<string, LabelArchiveHeader>((entries as ManualLabelEntry[]).map(entry => [entry.header.id, entry.header])).values()].sort((a, b) => b.importedAt - a.importedAt);
  return <section aria-label="Pedidos manuais" className="min-w-0 space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-xl font-bold">Pedidos manuais</h3><p className="mt-1 max-w-3xl text-sm text-gray-400">Pendentes: somente pedidos manuais. Feitos e embalados: pedidos de todas as origens.</p></div><button className={button} disabled={busy} onClick={() => setRevision(n => n + 1)}>Atualizar pedidos manuais</button></header>
    {error && <p role="alert" className="rounded-lg border border-red-500/40 p-3 text-red-200">{error}</p>}
    {progress && <p role="status" className="text-sm text-pink-200">{progress}</p>}
    {routingBusy && <p role="status" className="text-sm text-pink-200">Verificando pedidos da planilha…</p>}
    {routingError && <p role="alert" className="rounded-lg border border-amber-500/40 p-3 text-sm text-amber-200">{routingError} A classificação fica suspensa até a consulta ser concluída. Use Atualizar pedidos manuais para tentar novamente.</p>}

    {editing ? <>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-700 p-3"><button className={button} disabled={editorBusy} onClick={() => setEditing(undefined)}>Voltar às categorias</button><p className="min-w-0 flex-1 break-words text-sm">{editing.entry.title}<span className="block break-all text-pink-200">{editing.link.barcode}</span></p></div>
      <React.Suspense fallback={<p role="status">Abrindo editor do pedido…</p>}><FreePdfEditor fonts={fonts} api={api} owner={owner} initialProject={editing.project} draftKey={'manual-order-v1:' + editing.entry.key} manualLabel={editing.link} onQueue={enqueue} onBusyChange={setEditorBusy} /></React.Suspense>
    </> : <>
      <details className="rounded-xl border border-gray-800 p-4" open><summary className="cursor-pointer font-semibold">Categorias · {directory.categories.length}</summary>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4"><label className="grid gap-1 text-sm">Situação do pedido<select className={field} value={statusFilter} onChange={event => setStatusFilter(event.target.value as typeof statusFilter)}><option value="todo">Pedidos manuais pendentes</option><option value="done">Pedido Feito</option><option value="packed">Pedido Embalado</option></select></label><label className="grid gap-1 text-sm">Ordenar categorias<select className={field} value={sort} onChange={event => setSort(event.target.value as ManualCategorySort)}><option value="name-asc">Nome · 0–9 / A–Z</option><option value="name-desc">Nome · Z–A / 9–0</option><option value="count-asc">Quantidade · crescente</option><option value="count-desc">Quantidade · decrescente</option></select></label><label className="grid gap-1 text-sm">Arquivo de etiquetas<select className={field} value={file} onChange={event => setFile(event.target.value)}><option value="">Todos os arquivos</option>{files.map(header => <option key={header.id} value={header.id}>{header.name} · {new Date(header.importedAt).toLocaleDateString('pt-BR')}</option>)}</select></label><ManualDeadlineFilter value={shippingRange} onChange={setShippingRange} disabled={routingBusy || Boolean(routingError)} /></div>
        <div className="mt-4 grid max-h-[45dvh] gap-2 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3">{groups.map(group => <button key={group.id} disabled={busy || routingBusy || Boolean(routingError)} className={button + ' flex min-w-0 items-center justify-between gap-3 text-left ' + (category === group.id ? 'border-pink-400 bg-pink-500/10' : '')} aria-pressed={category === group.id} onClick={() => { setCategory(group.id); setQuery(''); }}><span className="break-words">{group.name}</span><span className="shrink-0 rounded-full bg-pink-500/15 px-2 py-1 text-xs text-pink-200">{group.entries.length} etiqueta(s)</span></button>)}</div>
        {!busy && !groups.length && <p className="mt-3 text-sm text-gray-400">Nenhuma categoria encontrada. Cadastre as categorias em Importar etiquetas.</p>}
      </details>
      {uncategorized > 0 && <p className="text-sm text-amber-200">{uncategorized} etiqueta(s) ainda sem categoria. Categorize em Importar etiquetas para organizá-las por categoria.</p>}
      {selected && <section aria-label={'Etiquetas de ' + selected.name} className="space-y-3 rounded-xl border border-gray-800 p-4"><h4 className="font-semibold">{selected.name} · {selected.entries.length} etiqueta(s)</h4><div className="grid gap-3 md:grid-cols-2"><label className="grid gap-1 text-sm">Buscar etiquetas<input className={field} value={query} onChange={event => setQuery(event.target.value)} placeholder="Produto, SKU ou rastreio" /></label>
        <label className="grid gap-1 text-sm">Ordenar etiquetas<select className={field} value={labelSort} disabled={loadingDates || Boolean(deadlineError)} onChange={event => setLabelSort(event.target.value as ManualLabelSort)}><option value="name-asc">Nome · 0–9 / A–Z</option><option value="deadline-asc">Prazo de postagem · crescente</option><option value="deadline-desc">Prazo de postagem · decrescente</option></select></label></div>
        {loadingDates ? <p role="status" className="text-sm text-gray-400">Consultando prazos de postagem…</p> : deadlineError ? <p role="alert" className="text-sm text-amber-200">{deadlineError} Use Atualizar pedidos manuais para tentar novamente.</p> : !shippingRange && labelSort !== 'name-asc' ? <p className="text-xs text-gray-400">Etiquetas sem prazo aparecem no fim da lista.</p> : null}
        <ol className="max-h-[60dvh] space-y-2 overflow-y-auto">{labels.map(entry => { const status = statuses[entry.label.tracking?.barcode ?? '']; const actionable = status && (isManualPending(status) || status.done); return <li key={entry.key} className="rounded-lg border border-gray-700"><button className={button + ' w-full text-left' + (manualOrderStage(entry, statuses, queued) === 'done' ? ' border-emerald-400! hover:border-emerald-300!' : manualOrderStage(entry, statuses, queued) === 'review' ? ' border-amber-400! hover:border-amber-300!' : '')} disabled={busy || routingBusy || Boolean(routingError)} onClick={() => setPreview(entry)}><span className="block break-words">{entry.title}</span><CompositionBadge entry={entry} />{manualOrderStage(entry, statuses, queued) === 'review' && <span className="mt-1 block text-xs font-semibold text-amber-300">Em revisão · aguardando conclusão do lote{queued.has(entry.label.tracking?.barcode ?? '') ? ' · Na fila principal' : ''}</span>}{statuses[entry.label.tracking?.barcode ?? '']?.packedDay && <span className="mt-1 block text-xs font-semibold text-pink-200">Pedido Embalado · {statuses[entry.label.tracking?.barcode ?? '']!.packedDay!.split('-').reverse().join('/')}</span>}{statuses[entry.label.tracking?.barcode ?? '']?.done && <span className="mt-1 block text-xs font-semibold text-emerald-300">Pedido Feito{statuses[entry.label.tracking?.barcode ?? '']?.completedAt ? ' · ' + new Date(statuses[entry.label.tracking?.barcode ?? '']!.completedAt!).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : ''}</span>}<span className="mt-1 block break-all text-xs text-pink-200">{entry.label.tracking?.barcode || 'Rastreio não identificado'}</span><span className="mt-1 block text-xs text-gray-300">{loadingDates ? 'Consultando prazo…' : deadlineError ? 'Prazo indisponível' : deadlines[entry.label.tracking?.barcode ?? ''] ? 'Postar até ' + deadlines[entry.label.tracking?.barcode ?? '']!.split('-').reverse().join('/') : 'Prazo de postagem não identificado'}</span><span className="mt-1 block break-words text-xs text-gray-400">{entry.header.name} · Página {entry.label.number} · Importada em {new Date(entry.header.importedAt).toLocaleDateString('pt-BR')}</span></button>{api.manualOrders?.mark && actionable && <div className="flex flex-wrap justify-end gap-2 border-t border-gray-800 px-3 py-2">
          {!status.done && <button className={button} disabled={busy || routingBusy || Boolean(routingError)} onClick={() => setMarking({ entry, stage: 'done' })}>Pedido Feito</button>}
          {status.canMarkPacked !== false && !status.packedDay && <button className={button} disabled={busy || routingBusy || Boolean(routingError)} onClick={() => setMarking({ entry, stage: 'packed' })}>Pedido Embalado</button>}
        </div>}</li>; })}</ol>{!labels.length && <p className="text-sm text-gray-400">Nenhuma etiqueta encontrada nesta categoria.</p>}
      </section>}
      {!busy && !entries.length && <p className="text-sm text-gray-400">Importe e classifique as etiquetas para começar.</p>}
    </>}
    {marking && <ConfirmDialog title={marking.stage === 'done' ? 'Marcar pedido como feito?' : 'Marcar pedido como embalado e enviado?'} message={marking.entry.title + ' · ' + marking.entry.label.tracking?.barcode + (marking.stage === 'done' ? '. Registra a produção concluída sem imprimir PDF ou etiqueta.' : '. Conclui produção, embalagem e envio sem acionar a impressora.')} confirmLabel="Confirmar" busy={busy} onConfirm={() => void mark()} onCancel={() => setMarking(undefined)} />}
    {preview && <LabelPreview entry={preview} api={api.labelCategories} canEdit={canEdit(preview)} onClose={() => setPreview(undefined)} onEdit={() => void edit(preview)} />}
  </section>;
}
