import React from 'react';
import type { PersonalizationFont } from '../lib/textCustomization';
import { staffPdfOutputName } from '../lib/staffPdf';
import type { StaffPdfApi } from '../services/staffPdfService';
import type { FreePdfProject } from '../lib/freePdf';
import type { LabelCategoryDirectory, LabelArchiveHeader } from '../lib/staffLabelImport';
import { manualLabelEntries, manualCategories, manualOrderStage, type ManualOrderStatus, manualSearchText, filterManualLabels, type ManualLabelSort, type ManualLabelEntry, type ManualLabelLink, type ManualCategorySort } from '../lib/workshopManualOrders';
import { defaultFreePdfProject, withManualTracking } from '../services/freePdfDefault';
import { labelPdfFile } from '../services/staffLabelArchive';
import { staffPdfPreviewPage } from '../services/pdfPreview';
import type { PreparedManualPdf } from '../lib/staffPdfQueue';
import type { StaffPdfMarketplace } from '../lib/staffPdfMarketplace';
import EditorModal from './EditorModal';
const FreePdfEditor = React.lazy(() => import("./FreePdfEditor"));

const button = 'rounded-lg border border-gray-700 px-3 py-2.5 text-sm font-semibold hover:border-pink-400 disabled:opacity-40';
const field = 'min-w-0 w-full rounded-lg border border-gray-700 bg-black p-2.5 text-sm';

function LabelPreview({ entry, api, onClose, onEdit }: { entry: ManualLabelEntry; api: NonNullable<StaffPdfApi['labelCategories']>; onClose(): void; onEdit(): void }) {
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
    footerActions={<button className={button + ' bg-pink-600'} disabled={!entry.label.tracking?.barcode} onClick={onEdit}>Editar pedido</button>}
    footerText={entry.header.name + ' · Página ' + entry.label.number}>
    <p className="mb-2 break-words font-semibold">{entry.title}</p><p className="mb-4 break-all text-sm text-pink-200">{entry.label.tracking?.barcode || 'Rastreio não identificado'}</p>
    {!entry.label.tracking?.barcode && <p role="alert" className="mb-3 text-sm text-amber-200">Esta etiqueta precisa de um rastreio legível. Atualize a leitura em Importar etiquetas antes de editar o pedido.</p>}
    {error ? <div className="space-y-3"><p role="alert" className="text-red-200">{error}</p><button className={button} onClick={() => setAttempt(n => n + 1)}>Tentar carregar etiqueta</button></div> : !ready && <p role="status">Carregando etiqueta…</p>}
    <canvas ref={canvas} hidden={!ready || Boolean(error)} aria-label="Prévia da etiqueta importada" className="mx-auto h-auto max-w-full bg-white" />
  </EditorModal>;
}

export default function WorkshopManualOrders({ api, fonts, owner, onQueue, queuedBarcodes = [], active = true }: { active?: boolean; api: StaffPdfApi; fonts: PersonalizationFont[]; owner?: string; onQueue(manual: PreparedManualPdf, marketplace?: StaffPdfMarketplace): Promise<string>; queuedBarcodes?: string[] }) {
  const [entries, setEntries] = React.useState<ManualLabelEntry[]>([]), [directory, setDirectory] = React.useState<LabelCategoryDirectory>({ categories: [], assignments: {} });
  const [editorBusy, setEditorBusy] = React.useState(false);
  const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [progress, setProgress] = React.useState(''), [revision, setRevision] = React.useState(0);
  const [category, setCategory] = React.useState(''), [categoryQuery, setCategoryQuery] = React.useState(''), [query, setQuery] = React.useState(''), [file, setFile] = React.useState(''), [sort, setSort] = React.useState<ManualCategorySort>('name-asc'), [closed, setClosed] = React.useState(false);
  const [preview, setPreview] = React.useState<ManualLabelEntry>(), [editing, setEditing] = React.useState<{ entry: ManualLabelEntry; project: FreePdfProject; link: ManualLabelLink }>();
  const [statuses, setStatuses] = React.useState<Record<string, ManualOrderStatus>>({}), [routingError, setRoutingError] = React.useState(''), [routingBusy, setRoutingBusy] = React.useState(true), [routingRevision, setRoutingRevision] = React.useState(0);
  const [stage, setStage] = React.useState<'todo' | 'done'>('todo');
  const deadlines = Object.fromEntries((Object.entries(statuses) as [string, ManualOrderStatus][]).map(([code, status]) => [code, status.dueDay]));
  const loadingDates = routingBusy, deadlineError = routingError;
  const [shippingDay, setShippingDay] = React.useState(''), [labelSort, setLabelSort] = React.useState<ManualLabelSort>('name-asc');
  const locked = React.useRef(false), alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  React.useEffect(() => {
    const controller = new AbortController(), labels = api.labelCategories;
    if (!labels || !active) return;
    setBusy(true); setError(''); setProgress('Carregando etiquetas da equipe…');
    void (async () => {
      const headers = (await labels.archive.list()).filter(header => header.state === 'ready');
      const imports: Parameters<typeof manualLabelEntries>[0] = [];
      for (let i = 0; i < headers.length; i++) {
        controller.signal.throwIfAborted();
        setProgress(`Lendo ${headers[i].name} · ${i + 1} de ${headers.length}…`);
        imports.push({ header: headers[i], pages: await labels.archive.read(headers[i]) });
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
    const refresh = () => { if (active) setRoutingRevision(n => n + 1); };
    window.addEventListener('focus', refresh); window.addEventListener('gb:manual-orders-updated', refresh);
    return () => { window.removeEventListener('focus', refresh); window.removeEventListener('gb:manual-orders-updated', refresh); };
  }, [active]);
  async function edit(entry: ManualLabelEntry) {
    if (locked.current || !entry.label.tracking?.barcode) return;
    locked.current = true; setPreview(undefined); setBusy(true); setError(''); setProgress('Preparando pedido com rastreio…');
    try {
      const link: ManualLabelLink = { importId: entry.header.id, revision: entry.header.revision, number: entry.label.number!, barcode: entry.label.tracking.barcode };
      const library = await api.list();
      const project = await withManualTracking(await defaultFreePdfProject(), link.barcode, library.barcodeDefault);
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
  const available = entries.filter(entry => (closed || !entry.header.closedAt) && (!file || file === entry.header.id));
  const visible = available.filter(entry => manualOrderStage(entry, statuses) === stage);
  const todoCount = available.filter(entry => manualOrderStage(entry, statuses) === 'todo').length, doneCount = available.filter(entry => manualOrderStage(entry, statuses) === 'done').length;
  const automaticCount = available.filter(entry => manualOrderStage(entry, statuses) === 'automatic').length;

  const groups = manualCategories(directory, visible, sort).filter(group => manualSearchText(group.name).includes(manualSearchText(categoryQuery)));
  const selected = groups.find(group => group.id === category), labels = filterManualLabels(selected?.entries ?? [], deadlines, query, loadingDates || deadlineError ? '' : shippingDay, deadlineError ? 'name-asc' : labelSort);
  const uncategorized = visible.filter(entry => !entry.label.products.some(p => directory.assignments[p.key])).length;
  const files = [...new Map<string, LabelArchiveHeader>((entries as ManualLabelEntry[]).map(entry => [entry.header.id, entry.header])).values()].sort((a, b) => b.importedAt - a.importedAt);
  return <section aria-label="Pedidos manuais" className="min-w-0 space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-xl font-bold">Pedidos manuais</h3><p className="mt-1 max-w-3xl text-sm text-gray-400">Etiquetas sem pedido automático correspondente na planilha ficam em A fazer. Finalize a arte e adicione à fila principal. O pedido passa para Feitos após o processamento do lote.</p></div><button className={button} disabled={busy} onClick={() => setRevision(n => n + 1)}>Atualizar pedidos manuais</button></header>
    {error && <p role="alert" className="rounded-lg border border-red-500/40 p-3 text-red-200">{error}</p>}
    {progress && <p role="status" className="text-sm text-pink-200">{progress}</p>}
    {routingBusy && <p role="status" className="text-sm text-pink-200">Verificando pedidos da planilha…</p>}
    {routingError && <p role="alert" className="rounded-lg border border-amber-500/40 p-3 text-sm text-amber-200">{routingError} A classificação fica suspensa até a consulta ser concluída. Use Atualizar pedidos manuais para tentar novamente.</p>}
    {!editing && <div role="tablist" aria-label="Etapas dos pedidos manuais" className="flex flex-wrap gap-2"><button type="button" role="tab" aria-selected={stage === 'todo'} className={button + (stage === 'todo' ? ' border-pink-400 bg-pink-500/10' : '')} onClick={() => setStage('todo')}>A fazer · {todoCount}</button><button type="button" role="tab" aria-selected={stage === 'done'} className={button + (stage === 'done' ? ' border-pink-400 bg-pink-500/10' : '')} onClick={() => setStage('done')}>Feitos · {doneCount}</button></div>}
    {!editing && automaticCount > 0 && <p className="text-xs text-gray-400">{automaticCount} etiqueta(s) já correspondem à planilha automática e ficam fora de A fazer.</p>}

    {editing ? <>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-700 p-3"><button className={button} disabled={editorBusy} onClick={() => setEditing(undefined)}>Voltar às categorias</button><p className="min-w-0 flex-1 break-words text-sm">{editing.entry.title}<span className="block break-all text-pink-200">{editing.link.barcode}</span></p></div>
      <React.Suspense fallback={<p role="status">Abrindo editor do pedido…</p>}><FreePdfEditor fonts={fonts} api={api} owner={owner} initialProject={editing.project} draftKey={'manual-order-v1:' + editing.entry.key} manualLabel={editing.link} onQueue={enqueue} onBusyChange={setEditorBusy} /></React.Suspense>
    </> : <>
      <details className="rounded-xl border border-gray-800 p-4" open><summary className="cursor-pointer font-semibold">Categorias · {directory.categories.length}</summary>
        <div className="mt-4 grid gap-3 md:grid-cols-3"><label className="grid gap-1 text-sm">Filtrar categorias<input className={field} value={categoryQuery} onChange={event => setCategoryQuery(event.target.value)} /></label><label className="grid gap-1 text-sm">Ordenar categorias<select className={field} value={sort} onChange={event => setSort(event.target.value as ManualCategorySort)}><option value="name-asc">Nome · 0–9 / A–Z</option><option value="name-desc">Nome · Z–A / 9–0</option><option value="count-asc">Quantidade · crescente</option><option value="count-desc">Quantidade · decrescente</option></select></label><label className="grid gap-1 text-sm">Arquivo de etiquetas<select className={field} value={file} onChange={event => setFile(event.target.value)}><option value="">Todos os arquivos</option>{files.map(header => <option key={header.id} value={header.id}>{header.name} · {new Date(header.importedAt).toLocaleDateString('pt-BR')}</option>)}</select></label></div>
        <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={closed} onChange={event => setClosed(event.target.checked)} />Incluir arquivos encerrados</label>
        <div className="mt-4 grid max-h-[45dvh] gap-2 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3">{groups.map(group => <button key={group.id} disabled={busy || routingBusy || Boolean(routingError)} className={button + ' flex min-w-0 items-center justify-between gap-3 text-left ' + (category === group.id ? 'border-pink-400 bg-pink-500/10' : '')} aria-pressed={category === group.id} onClick={() => { setCategory(group.id); setQuery(''); setShippingDay(''); }}><span className="break-words">{group.name}</span><span className="shrink-0 rounded-full bg-pink-500/15 px-2 py-1 text-xs text-pink-200">{group.entries.length} etiqueta(s)</span></button>)}</div>
        {!busy && !groups.length && <p className="mt-3 text-sm text-gray-400">Nenhuma categoria encontrada. Cadastre as categorias em Importar etiquetas.</p>}
      </details>
      {uncategorized > 0 && <p className="text-sm text-amber-200">{uncategorized} etiqueta(s) ainda sem categoria. Categorize em Importar etiquetas para exibi-las aqui.</p>}
      {selected && <section aria-label={'Etiquetas de ' + selected.name} className="space-y-3 rounded-xl border border-gray-800 p-4"><h4 className="font-semibold">{selected.name} · {selected.entries.length} etiqueta(s)</h4><div className="grid gap-3 md:grid-cols-3"><label className="grid gap-1 text-sm">Buscar etiquetas<input className={field} value={query} onChange={event => setQuery(event.target.value)} placeholder="Produto, SKU ou rastreio" /></label>
        <label className="grid gap-1 text-sm">Prazo de postagem<input type="date" className={field} value={shippingDay} disabled={loadingDates || Boolean(deadlineError)} onChange={event => setShippingDay(event.target.value)} /></label>
        <label className="grid gap-1 text-sm">Ordenar etiquetas<select className={field} value={labelSort} disabled={loadingDates || Boolean(deadlineError)} onChange={event => setLabelSort(event.target.value as ManualLabelSort)}><option value="name-asc">Nome · 0–9 / A–Z</option><option value="deadline-asc">Prazo de postagem · crescente</option><option value="deadline-desc">Prazo de postagem · decrescente</option></select></label></div>
        {shippingDay && <button className={button} onClick={() => setShippingDay('')}>Limpar filtro de prazo</button>}
        {loadingDates ? <p role="status" className="text-sm text-gray-400">Consultando prazos de postagem…</p> : deadlineError ? <p role="alert" className="text-sm text-amber-200">{deadlineError} Use Atualizar pedidos manuais para tentar novamente.</p> : <p className="text-xs text-gray-400">Prazo do XLSX, vinculado pelo rastreio completo. Etiquetas sem prazo ficam no fim da ordenação por data.</p>}
        <ol className="max-h-[60dvh] space-y-2 overflow-y-auto">{labels.map(entry => <li key={entry.key}><button className={button + ' w-full text-left'} disabled={busy} onClick={() => setPreview(entry)}><span className="block break-words">{entry.title}</span>{queuedBarcodes.includes(entry.label.tracking?.barcode ?? '') && <span className="mt-1 block text-xs font-semibold text-pink-200">Na fila principal</span>}{statuses[entry.label.tracking?.barcode ?? '']?.done && <span className="mt-1 block text-xs font-semibold text-emerald-300">Pedido Feito · {new Date(statuses[entry.label.tracking?.barcode ?? '']!.completedAt!).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</span>}<span className="mt-1 block break-all text-xs text-pink-200">{entry.label.tracking?.barcode || 'Rastreio não identificado'}</span><span className="mt-1 block text-xs text-gray-300">{loadingDates ? 'Consultando prazo…' : deadlineError ? 'Prazo indisponível' : deadlines[entry.label.tracking?.barcode ?? ''] ? 'Postar até ' + deadlines[entry.label.tracking?.barcode ?? '']!.split('-').reverse().join('/') : 'Prazo de postagem não identificado'}</span><span className="mt-1 block break-words text-xs text-gray-400">{entry.header.name} · Página {entry.label.number} · Importada em {new Date(entry.header.importedAt).toLocaleDateString('pt-BR')}</span></button></li>)}</ol>{!labels.length && <p className="text-sm text-gray-400">Nenhuma etiqueta encontrada nesta categoria.</p>}
      </section>}
      {!busy && !entries.length && <p className="text-sm text-gray-400">As etiquetas enviadas em Importar etiquetas aparecem aqui após o upload e a categorização.</p>}
    </>}
    {preview && <LabelPreview entry={preview} api={api.labelCategories} onClose={() => setPreview(undefined)} onEdit={() => void edit(preview)} />}
  </section>;
}
