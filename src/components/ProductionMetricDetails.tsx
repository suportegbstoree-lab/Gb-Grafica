import React from 'react';
import { Copy, Search } from 'lucide-react';
import EditorModal from './EditorModal';
import { MANUAL_DETAIL_PAGE_SIZE, type ManualDesignDetailPage, type ManualDesignMetric, type ManualDesignMetrics } from '../lib/workshopManualMetrics';
import type { ProductionOrder, WorkshopProductionApi } from '../lib/workshopProduction';

export type ProductionMetricSelection = { label: string; description: string } & (
  { kind: 'orders'; orders: ProductionOrder[] } | { kind: 'manual'; metric: ManualDesignMetric }
);
const button = 'ui-button border border-gray-700 hover:border-pink-400 disabled:opacity-40';

export default function ProductionMetricDetails({ selection, day, api, manualMetrics, onClose }: {
  key?: string; selection: ProductionMetricSelection; day: string; api?: WorkshopProductionApi; manualMetrics?: ManualDesignMetrics; onClose: () => void;
}) {
  const [search, setSearch] = React.useState(''), [page, setPage] = React.useState(0);
  const [remote, setRemote] = React.useState<ManualDesignDetailPage>(), [failure, setFailure] = React.useState(''), [copyStatus, setCopyStatus] = React.useState('');
  const [refresh, setRefresh] = React.useState(0);
  const manualKey = selection.kind === 'manual' ? selection.metric : undefined;
  React.useEffect(() => {
    if (!manualKey || !api?.manualDetails) return;
    let active = true;
    setRemote(undefined); setFailure('');
    const timer = setTimeout(() => {
      void api.manualDetails!(day, manualKey, page, search).then(value => {
        if (!active) return;
        setRemote(value);
        if (page * MANUAL_DETAIL_PAGE_SIZE >= value.filtered && page > 0) setPage(Math.max(0, Math.ceil(value.filtered / MANUAL_DETAIL_PAGE_SIZE) - 1));
      }).catch(error => { if (active) setFailure(error.message || 'Não foi possível carregar os pedidos.'); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [api, manualKey, day, page, search, manualMetrics, refresh]);
  const term = search.trim().toLocaleLowerCase('pt-BR');
  const local = React.useMemo(() => selection.kind === 'orders' ? selection.orders
    .filter(row => [row.reference, row.barcode, row.id].some(value => value.toLocaleLowerCase('pt-BR').includes(term)))
    .sort((a, b) => a.barcode.localeCompare(b.barcode, 'pt-BR', { numeric: true })) : [], [selection, term]);
  const total = selection.kind === 'orders' ? selection.orders.length : remote?.total;
  const filtered = selection.kind === 'orders' ? local.length : remote?.filtered;
  const pages = Math.max(1, Math.ceil((filtered ?? 0) / MANUAL_DETAIL_PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const rows = selection.kind === 'orders' ? local.slice(current * MANUAL_DETAIL_PAGE_SIZE, (current + 1) * MANUAL_DETAIL_PAGE_SIZE).map(order => ({ id: order.id, reference: order.reference, barcode: order.barcode })) :
    (remote?.codes ?? []).map(barcode => ({ id: barcode, reference: '', barcode }));
  const copyCodes = async () => {
    try { await navigator.clipboard.writeText(rows.map(row => row.barcode).join('\n')); setCopyStatus('Rastreios desta página copiados.'); }
    catch { setCopyStatus('Não foi possível copiar. Selecione os códigos na lista.'); }
  };
  return <EditorModal title={selection.label} onClose={onClose} closeLabel="Fechar detalhes dos pedidos" doneLabel="Fechar" footerText={total === undefined ? selection.description : `${total.toLocaleString('pt-BR')} pedido(s) · ${selection.description}`} wide>
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="grid min-w-0 flex-1 gap-2 text-sm"><span><Search size={15} className="mr-2 inline" />Buscar pedido ou rastreio</span><input className="ui-field w-full border border-gray-700 bg-black" value={search} maxLength={120} onChange={event => { setSearch(event.target.value); setPage(0); setCopyStatus(''); }} /></label>
        <button type="button" className={button} disabled={!rows.length} onClick={() => void copyCodes()}><Copy size={15} className="mr-1 inline" />Copiar rastreios da página</button>
      </div>
      {copyStatus && <p className="text-sm text-gray-300" role="status">{copyStatus}</p>}
      {failure && <p role="alert" className="text-sm text-red-300">{failure} <button className={button} onClick={() => setRefresh(value => value + 1)}>Tentar novamente</button></p>}
      {manualKey && !failure && !remote && <p role="status" className="text-sm text-gray-400">Carregando pedidos…</p>}
      {filtered === 0 && <p className="rounded-lg border border-gray-800 p-4 text-sm text-gray-400">Nenhum pedido neste filtro.</p>}
      {rows.length > 0 && <div className="divide-y divide-gray-800 overflow-hidden rounded-lg border border-gray-800">
        <div className="grid grid-cols-1 gap-2 bg-[#1a1a1d] px-4 py-3 text-xs font-semibold text-gray-400 sm:grid-cols-2"><span>{manualKey ? 'Rastreio' : 'Número do pedido'}</span>{!manualKey && <span>Rastreio</span>}</div>
        {rows.map(row => <div key={row.id} className={`grid gap-1 px-4 py-3 text-sm ${manualKey ? '' : 'sm:grid-cols-2 sm:gap-4'}`}>
          {!manualKey && <span className="break-all font-medium">{row.reference || '—'}</span>}<code className="break-all select-all text-pink-200">{row.barcode}</code>
        </div>)}
      </div>}
      {filtered !== undefined && <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-400">
        <span>{filtered.toLocaleString('pt-BR')} pedido(s) · Página {current + 1} de {pages}</span>
        <div className="flex gap-2"><button className={button} disabled={!current} onClick={() => { setCopyStatus(''); setPage(current - 1); }}>Anteriores</button><button className={button} disabled={current + 1 >= pages} onClick={() => { setCopyStatus(''); setPage(current + 1); }}>Próximos</button></div>
      </div>}
    </div>
  </EditorModal>;
}
