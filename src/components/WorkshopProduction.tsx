import { createPortal, flushSync } from 'react-dom';
import type { ManualDesignMetrics, ManualDesignMetric } from '../lib/workshopManualMetrics';
import React from 'react';
import { Maximize2, Minimize2, List } from 'lucide-react';
import { productionDay, productionMetricOrders, hasActiveProductionLabel, productionPeriod, type ProductionMetric, type ProductionOrder, type ProductionSnapshot, type ProductionStage, type WorkshopProductionApi } from '../lib/workshopProduction';
import type { LabelCategoryApi } from '../lib/staffLabelImport';
import { retryStaffPdfRateLimit } from '../services/staffPdfBatchService';
import { findStaffLabelMatches } from '../services/staffLabelMatches';
import ConfirmDialog from './ConfirmDialog';
import ProductionMetricDetails from './ProductionMetricDetails';

const button = 'ui-button border border-gray-700 hover:border-pink-400 disabled:opacity-40';
const dateLabel = (day: string | null) => day ? day.split('-').reverse().join('/') : 'Sem prazo';
export default function WorkshopProduction({ api, canManage = false, labelCategories }: { api?: WorkshopProductionApi; canManage?: boolean; labelCategories?: LabelCategoryApi }) {
  const [day, setDay] = React.useState(() => productionDay());
  const [snapshot, setSnapshot] = React.useState<ProductionSnapshot>();
  const [manualMetrics, setManualMetrics] = React.useState<ManualDesignMetrics>(), [manualError, setManualError] = React.useState('');
  const [error, setError] = React.useState(''), [message, setMessage] = React.useState('');
  const [linkStatus, setLinkStatus] = React.useState('');
  const linkController = React.useRef<AbortController>();
  React.useEffect(() => () => linkController.current?.abort(), []);
  const [revision, setRevision] = React.useState(0), [busy, setBusy] = React.useState(false);
  const [presentation, setPresentation] = React.useState(false), [filter, setFilter] = React.useState('open');
  const [detail, setDetail] = React.useState<{ label: string; description: string } & ({ kind: 'orders'; metric: ProductionMetric } | { kind: 'manual'; metric: ManualDesignMetric })>();
  const [search, setSearch] = React.useState(''), [page, setPage] = React.useState(0);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [recordDay, setRecordDay] = React.useState(day);
  const [action, setAction] = React.useState<{ rows: ProductionOrder[]; stage: ProductionStage; day: string | null }>();
  const root = React.useRef<HTMLElement>(null), lock = React.useRef(false), mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    const timer = setInterval(() => setDay(productionDay()), 1000);
    return () => { mounted.current = false; clearInterval(timer); };
  }, []);
  React.useEffect(() => { setRecordDay(day); }, [day]);
  React.useEffect(() => {
    setSnapshot(undefined); setError('');
    if (!api) return;
    return api.watch(day, value => { setSnapshot(value); setError(''); }, failure => {
      setError(failure.message || 'Não foi possível acompanhar a produção. Confira a conexão e as permissões.');
    });
  }, [api, day, revision]);
  React.useEffect(() => {
    setManualMetrics(undefined); setManualError('');
    return api?.watchManualDesigns?.(day, value => { setManualMetrics(value); setManualError(''); }, failure => setManualError(failure.message));
  }, [api, day, revision]);
  React.useEffect(() => {
    if (!presentation) return;
    const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.fullscreenElement) setPresentation(false); };
    document.addEventListener('keydown', key);
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', key); };
  }, [presentation]);
  React.useEffect(() => {
    const changed = () => { if (!document.fullscreenElement) setPresentation(false); };
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  const orders = snapshot?.orders.filter(order => order.imported || order.labelCheckout) ?? [];
  const groups = productionMetricOrders(orders, day);
  const metrics = Object.fromEntries(Object.entries(groups).map(([key, rows]) => [key, rows.length])) as Record<ProductionMetric, number>;
  const cards: [ProductionMetric, string, string][] = [
    ['today', 'Pedidos para hoje', 'Prazo de envio para hoje'],
    ['designed', 'Designs feitos', 'Concluídos hoje, inclusive atrasados'],
    ['pendingDesign', 'Designs a fazer', 'Com prazo para hoje'],
    ['printed', 'Pedidos impressos', 'Consolidados concluídos hoje'],
    ['pendingPack', 'Pedidos a ser embalados hoje', 'Prazo de hoje, ainda sem embalagem ou envio'],
    ['packed', 'Pedidos embalados', 'Embalagem registrada hoje'],
  ];
  const detailsButton = (label: string, description: string, metric: ProductionMetric | ManualDesignMetric, manual = false) => !presentation && <button type="button" className="admin-icon-action shrink-0" title="Ver pedidos" aria-label={'Ver pedidos: ' + label}
    disabled={manual ? !manualMetrics || !api?.manualDetails : !snapshot} onClick={() => setDetail(manual ? { kind: 'manual', metric: metric as ManualDesignMetric, label, description } : { kind: 'orders', metric: metric as ProductionMetric, label, description })}><List size={18} /></button>;
  const term = search.trim().toLocaleLowerCase('pt-BR');
  const visible = orders.filter(order => hasActiveProductionLabel(order) &&
    (filter === 'all' || (filter === 'cancelled' ? order.cancelled : !order.cancelled &&
      (filter === 'overdue' ? order.dueDay && order.dueDay < day && !order.shippedDay :
        filter === 'today' ? order.dueDay === day : !order.shippedDay))) &&
    [order.barcode, order.reference, order.marketplace ?? ''].some(value => value.toLocaleLowerCase('pt-BR').includes(term)),
  ).sort((a, b) => (a.dueDay ?? '9999').localeCompare(b.dueDay ?? '9999') || a.barcode.localeCompare(b.barcode));
  const pages = Math.max(1, Math.ceil(visible.length / 50)), currentPage = Math.min(page, pages - 1);
  const rows = visible.slice(currentPage * 50, currentPage * 50 + 50);
  const chosen = orders.filter(order => selected.has(order.id) && !order.cancelled && hasActiveProductionLabel(order));
  function select(id: string, checked: boolean) {
    setSelected(old => { const next = new Set(old); checked ? next.add(id) : next.delete(id); return next; });
  }
  async function save() {
    if (!api || !action || lock.current) return;
    lock.current = true; setBusy(true); setError(''); setMessage('');
    let done = 0;
    try {
      // Each success is final even if a later item fails. Other panels receive it immediately.
      for (const row of action.rows) {
        await api.mark(row.id, row.version, action.stage, action.day);
        done++;
        if (mounted.current) select(row.id, false);
      }
      if (mounted.current) setMessage(`${done} pedido(s) atualizado(s).`);
    } catch (failure) {
      if (mounted.current) setError(`${done ? done + ' pedido(s) já foram atualizados. ' : ''}${(failure as Error).message}`);
    } finally {
      lock.current = false;
      if (mounted.current) { setBusy(false); setAction(undefined); }
    }
  }
  async function repairLabels() {
    if (!api?.syncLabels || lock.current) return;
    lock.current = true; setBusy(true); setError(''); setMessage('');
    const controller = new AbortController(); linkController.current = controller;
    let checked = 0, linked = 0, failed = 0;
    try {
      if (labelCategories) {
        const result = await findStaffLabelMatches(labelCategories, [], controller.signal, setLinkStatus);
        failed = result.failed;
      }
      let cursor: string | undefined;
      do {
        controller.signal.throwIfAborted();
        const result = await retryStaffPdfRateLimit(() => api.syncLabels!(cursor ? { cursor } : {}), () => !controller.signal.aborted);
        checked += result.checked; linked += result.linked; cursor = result.next;
        if (mounted.current) setLinkStatus(`Conferindo etiquetas existentes · ${checked} pedido(s)…`);
      } while (cursor);
      if (mounted.current) setMessage(`${linked} de ${checked} pedido(s) com etiqueta ativa vinculada. ${checked - linked} sem correspondência ativa.${failed ? ' Não foi possível ler ' + failed + ' etiqueta(s) antiga(s); tente atualizar novamente.' : ''}`);
    } catch (failure) {
      if (!controller.signal.aborted && mounted.current) setError((failure as Error).message);
    } finally {
      lock.current = false;
      if (mounted.current) { setBusy(false); setLinkStatus(''); }
    }
  }
  async function togglePresentation() {
    if (presentation) { if (document.fullscreenElement) await document.exitFullscreen(); setPresentation(false); }
    else {
      flushSync(() => { setDetail(undefined); setPresentation(true); });
      await root.current?.requestFullscreen?.().catch(() => undefined);
    }
  }
  const panel = <section ref={root} aria-label="Painel de produção" className={`space-y-5 text-white ${presentation ? 'workshop-production-presentation admin-controls' : ''}`}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="mt-1 text-2xl font-bold lg:text-3xl">Painel de produção</h2>
        <p className="mt-2 text-sm text-gray-400">{dateLabel(day)} · Horário de São Paulo · Semana de segunda a domingo</p></div>
      <div className="flex flex-wrap items-center gap-3">
        <span role="status" className={`text-sm ${snapshot?.fromCache ? 'text-amber-200' : 'text-pink-200'}`}>
          {!snapshot ? 'Conectando…' : snapshot.fromCache ? 'Dados locais · aguardando conexão' : 'Atualizações em tempo real'}
        </span>
        {!presentation && api?.syncLabels && <button className={button} disabled={busy || snapshot?.fromCache} onClick={() => void repairLabels()}>Atualizar vínculos de etiquetas</button>}
        <button className={button} onClick={() => void togglePresentation()}>{presentation ? <Minimize2 className="mr-2 inline" size={16} /> : <Maximize2 className="mr-2 inline" size={16} />}{presentation ? 'Sair da apresentação' : 'Modo apresentação'}</button>
      </div>
    </header>
    {linkStatus && <p role="status" className="text-sm text-pink-200">{linkStatus}</p>}
    {message && <p role="status" className="text-sm text-pink-200">{message}</p>}
    {!api && <p role="alert">O serviço de produção não está disponível nesta sessão.</p>}
    {error && <div role="alert" className="rounded-xl border border-red-400/40 bg-red-400/5 p-4 text-red-200">{error}<button className={button + ' ml-3'} onClick={() => setRevision(value => value + 1)}>Reconectar painel</button></div>}
    {snapshot?.pending && <p role="status" className="rounded-lg border border-amber-400/40 p-3 text-sm text-amber-200">Há registros de produção com atualização pendente. Recuperando as alterações automaticamente.</p>}
    {metrics.missingDates > 0 && <p className="rounded-lg border border-amber-400/40 p-3 text-sm text-amber-200">{metrics.missingDates} pedido(s) sem prazo válido. Corrija o prazo na planilha e importe novamente. Eles não são classificados como pedidos de hoje ou atrasados.</p>}
    <div className="production-daily grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-6">
      {cards.map(([metric, label, description]) => <article key={label} aria-label={label} className={`flex min-h-40 flex-col rounded-xl border border-gray-800 bg-[#151518] p-4 sm:min-h-52 sm:p-5`}>
        <div className="flex items-start justify-between gap-1"><h3 className="min-h-12 text-sm font-semibold text-gray-200 sm:text-base">{label}</h3>{detailsButton(label, description, metric)}</div>
        <strong data-testid="metric-value" className="my-4 text-4xl font-bold tabular-nums tracking-tight text-pink-300 sm:text-5xl lg:text-6xl">{snapshot ? metrics[metric].toLocaleString('pt-BR') : '—'}</strong>
        <p className="mt-auto border-t border-pink-400/30 pt-3 text-xs leading-relaxed text-gray-400">{description}</p>
      </article>)}
    </div>
    <section aria-label="Design manual" className="production-manual space-y-3">
      <h3 className="text-sm font-semibold uppercase tracking-wider text-pink-200">Design manual</h3>
      {manualError && <p role="alert" className="text-sm text-amber-200">{manualError} <button className={button} onClick={() => setRevision(value => value + 1)}>Reconectar indicadores</button></p>}
      {!api?.watchManualDesigns && <p className="text-xs text-gray-400">Os indicadores manuais não estão disponíveis nesta sessão.</p>}
      <div className="production-manual-cards grid gap-3 sm:grid-cols-3">
        {([['pending', 'Designs manuais a fazer', 'Etiquetas que precisam de design manual'], ['doneToday', 'Designs manuais feitos hoje', 'Concluídos no lote hoje, inclusive atrasados'], ['overdue', 'Designs manuais atrasados', 'A fazer com prazo de postagem vencido']] as const).map(([metric, label, description]) => <article aria-label={label} key={label} className="flex flex-col rounded-xl border border-gray-800 bg-[#151518] p-5">
          <div className="flex items-center justify-between gap-2"><h4 className="text-sm font-semibold text-gray-200">{label}</h4>{detailsButton(label, description, metric, true)}</div><strong data-testid="metric-value" className={`my-3 text-4xl font-bold tabular-nums ${label.endsWith('atrasados') ? 'text-red-300' : 'text-purple-300'}`}>{manualMetrics ? manualMetrics[metric].toLocaleString('pt-BR') : '—'}</strong><p className="mt-auto text-xs leading-relaxed text-gray-400">{description}</p>
        </article>)}
      </div>
      {Boolean(manualMetrics?.withoutTracking) && <p className="text-xs text-amber-200">{manualMetrics!.withoutTracking} etiqueta(s) sem rastreio legível não entram nos indicadores manuais.</p>}
    </section>
    <div className="production-summary grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {([['overdue', 'Pedidos atrasados', 'Prazo vencido e envio não registrado'], ['shippedYesterday', 'Pedidos enviados ontem', dateLabel(productionPeriod(day).yesterday)], ['week', 'Pedidos enviados na semana', 'Semana atual'], ['month', 'Pedidos enviados no mês', 'Mês atual']] as const).map(([metric, label, description]) =>
        <article aria-label={label} key={label} className="flex items-center justify-between gap-4 rounded-xl border border-gray-800 bg-[#151518] p-5">
          <div className="min-w-0 flex-1"><h3 className="font-semibold">{label}</h3><p className="mt-1 text-xs text-gray-400">{description}</p></div>
          <strong data-testid="metric-value" className={`text-4xl font-bold tabular-nums ${label === 'Pedidos atrasados' ? 'text-red-300' : 'text-purple-300'}`}>{snapshot ? metrics[metric].toLocaleString('pt-BR') : '—'}</strong>{detailsButton(label, description, metric)}
        </article>)}
    </div>
    {!presentation && <details className="rounded-xl border border-gray-800 bg-[#111113] p-4" open>
      <summary className="cursor-pointer font-semibold">Pedidos e registros de embalagem e envio</summary>
      <p className="my-3 text-sm text-gray-400">Consulte os pedidos e atualize a embalagem ou o envio.</p>
      <div className="my-4 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">Buscar pedido ou rastreio<input className="ui-field border border-gray-700 bg-black" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} /></label>
        <label className="grid gap-1 text-sm">Mostrar<select aria-label="Mostrar" className="ui-field border border-gray-700 bg-black" value={filter} onChange={event => { setFilter(event.target.value); setPage(0); }}>
          <option value="open">Não enviados</option><option value="today">Prazo para hoje</option><option value="overdue">Atrasados</option><option value="all">Todos</option><option value="cancelled">Cancelados</option>
        </select></label>
        {canManage && <label className="grid gap-1 text-sm">Data do registro<input type="date" max={day} value={recordDay} className="ui-field border border-gray-700 bg-black" onChange={event => setRecordDay(event.target.value)} /></label>}
      </div>
      {canManage && <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm sm:hidden"><input aria-label="Selecionar pedidos desta página" type="checkbox" disabled={busy || !rows.some(row => !row.cancelled)} checked={rows.some(row => !row.cancelled) && rows.filter(row => !row.cancelled).every(row => selected.has(row.id))} onChange={event => rows.filter(row => !row.cancelled).forEach(row => select(row.id, event.target.checked))} />Selecionar esta página</label>
        <span className="mr-2 text-sm text-gray-400">{chosen.length} selecionado(s)</span>
        <button className={button} disabled={busy || !chosen.length || !recordDay || recordDay > day || snapshot?.fromCache} onClick={() => setAction({ rows: chosen, stage: 'packed', day: recordDay })}>Marcar selecionados como embalados</button>
        <button className={button} disabled={busy || !chosen.length || !recordDay || recordDay > day || snapshot?.fromCache} onClick={() => setAction({ rows: chosen, stage: 'shipped', day: recordDay })}>Marcar selecionados como enviados</button>
      </div>}

      <div className="max-w-full overflow-x-auto"><table className="admin-record-table w-full text-left text-sm"><thead className="text-gray-400"><tr>
        {canManage && <th className="p-3"><input aria-label="Selecionar pedidos desta página" type="checkbox" disabled={busy || !rows.some(row => !row.cancelled)} checked={rows.some(row => !row.cancelled) && rows.filter(row => !row.cancelled).every(row => selected.has(row.id))} onChange={event => rows.filter(row => !row.cancelled).forEach(row => select(row.id, event.target.checked))} /></th>}
        <th className="p-3">Pedido e rastreio</th><th className="p-3">Prazo</th><th className="p-3">Produção</th><th className="p-3">Embalagem</th><th className="p-3">Envio</th>
      </tr></thead><tbody>{rows.map(order => <tr key={order.id} className="border-t border-gray-800 align-top">
        {canManage && <td className="p-3" data-label="Selecionar"><input type="checkbox" aria-label={'Selecionar ' + order.barcode} disabled={busy || order.cancelled} checked={selected.has(order.id)} onChange={event => select(order.id, event.target.checked)} /></td>}
        <td className="p-3" data-label="Pedido"><strong className="block">{order.reference}</strong><span className="block font-mono text-xs text-gray-400">{order.barcode}</span><span className="text-xs text-gray-400">{order.marketplace === 'tiktok' ? 'TikTok' : order.marketplace === 'shopee' ? 'Shopee' : 'Origem não informada'} · {order.labels.length ? 'Etiqueta vinculada' : 'Sem etiqueta ativa vinculada'}</span></td>
        <td className="p-3" data-label="Prazo">{dateLabel(order.dueDay)}{order.cancelled ? <span className="block text-gray-400">Cancelado</span> : order.dueDay && order.dueDay < day && !order.shippedDay && <span className="block text-red-300">Atrasado</span>}</td>
        <td className="p-3" data-label="Produção">{!order.imported ? 'Produção personalizada · sem planilha' : order.productionComplete ? 'Design e impressão concluídos' : 'Aguardando consolidado'}<span className="block text-xs text-gray-400">{order.imported ? `${order.required.filter(key => Number.isFinite(order.completed[key])).length}/${order.required.length} itens` : `${order.labelCheckout?.units.length || '—'} unidade(s) na etiqueta`}</span></td>
        {(['packed', 'shipped'] as const).map(stage => { const value = stage === 'packed' ? order.packedDay : order.shippedDay; return <td key={stage} className="p-3" data-label={stage === "packed" ? "Embalagem" : "Envio"}>
          <span className="block">{value ? dateLabel(value) : 'Pendente'}</span>
          {canManage && !order.cancelled && <button className={button + ' mt-2 whitespace-nowrap'} disabled={busy || (!value && (!recordDay || recordDay > day)) || snapshot?.fromCache} onClick={() => setAction({ rows: [order], stage, day: value ? null : recordDay })}>{value ? 'Desfazer registro' : stage === 'packed' ? 'Marcar embalado' : 'Marcar enviado'}</button>}
        </td>; })}
      </tr>)}</tbody></table></div>
      {snapshot && !visible.length && <p className="p-4 text-sm text-gray-400">Nenhum pedido neste filtro.</p>}
      <div className="mt-4 flex items-center gap-3 text-sm"><button className={button} disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Anteriores</button><span>{visible.length} pedido(s) · Página {currentPage + 1} de {pages}</span><button className={button} disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>Próximos</button></div>
    </details>}
    {!presentation && detail && <ProductionMetricDetails key={detail.metric} day={day} api={api} manualMetrics={manualMetrics}
      selection={detail.kind === 'orders' ? { ...detail, orders: groups[detail.metric] } : detail} onClose={() => setDetail(undefined)} />}
    {action && <ConfirmDialog busy={busy} title={action?.day ? 'Confirmar registro de produção' : 'Desfazer registro'}
      message={`${action?.day ? 'Registrar' : 'Desfazer'} ${action?.stage === 'packed' ? 'embalagem' : 'envio'} de ${action?.rows.length ?? 0} pedido(s)${action?.day ? ' em ' + dateLabel(action.day) : ''}?`}
      confirmLabel="Confirmar registro" onConfirm={() => void save()} onCancel={() => { if (!busy) setAction(undefined); }} />}
  </section>;
  return presentation ? createPortal(panel, document.body) : panel;
}
