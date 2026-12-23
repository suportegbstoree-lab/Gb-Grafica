import React from 'react';
import type { StaffPdfApi } from '../services/staffPdfService';
import { worksheetUnitIdentity, type WorksheetSelection } from '../lib/workshopWorksheet';
import type { StaffPdfCsvOrder } from './StaffPdfCsvImport';
import { staffWorkbookReportPdf } from '../services/staffWorkbookReportPdf';
import { downloadPersonalization } from '../services/personalizationExport';
import { UNCATEGORIZED_PDFS } from '../lib/staffPdfCategory';
import { staffPdfOutputName, compareStaffPdfNames } from '../lib/staffPdf';

const button = 'rounded-lg border border-gray-700 px-4 py-2 text-sm disabled:opacity-40';
const dayLabel = (day: string) => day ? day.split('-').reverse().join('/') : 'Sem prazo identificado';
export default function WorkshopWorksheet({ api, active, disabled, queued, onAdd, onReview, batchName }: {
  api: StaffPdfApi; active: boolean; disabled: boolean; queued: ReadonlySet<string>;
  onAdd(orders: StaffPdfCsvOrder[]): Promise<void>; onReview(): void; batchName: string;
}) {
  const [orders, setOrders] = React.useState<WorksheetSelection[]>([]);
  const [days, setDays] = React.useState<string[]>([]);
  const [loading, setLoading] = React.useState(false), [working, setWorking] = React.useState(false);
  const [error, setError] = React.useState(''), [revision, setRevision] = React.useState(0);
  React.useEffect(() => {
    if (!active) return;
    let live = true;
    setLoading(true); setError('');
    void api.manualOrders!.listSharedWorksheet!().then(items => { if (live) setOrders(items); })
      .catch(error => { if (live) { setOrders([]); setError(error.message); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [active, api, revision]);
  React.useEffect(() => {
    const refresh = () => { if (active) setRevision(n => n + 1); };
    window.addEventListener('focus', refresh); window.addEventListener('gb:manual-orders-updated', refresh);
    return () => { window.removeEventListener('focus', refresh); window.removeEventListener('gb:manual-orders-updated', refresh); };
  }, [active]);
  const available = orders.filter(order => order.route === 'automatic').map(order => ({
    ...order, items: order.items.filter(item => !queued.has(worksheetUnitIdentity(order.barcode, item.unitKey))),
  })).filter(order => order.items.length);
  const grouped = new Map<string, { orders: number; units: number }>();
  for (const order of available) {
    const day = order.dueDay ?? '', count = grouped.get(day) ?? { orders: 0, units: 0 };
    count.orders++; count.units += order.items.length; grouped.set(day, count);
  }
  const dates = [...grouped.keys()].sort((a, b) => !a ? 1 : !b ? -1 : a.localeCompare(b));
  const selected = available.filter(order => days.includes(order.dueDay ?? ''));
  const count = selected.reduce((sum, order) => sum + order.items.length, 0);
  const pending = orders.filter(order => order.route === 'unlinked').length;
  const review = orders.filter(order => order.route === 'review').length;
  const manual = orders.filter(order => order.route === 'manual').length;
  async function add() {
    if (!count || working || loading || disabled) return;
    setWorking(true); setError('');
    try {
      // Refresh server state at submission; stale selections never bypass the shared routing.
      const latest = await api.manualOrders!.listSharedWorksheet!();
      const next = latest.filter(order => order.route === 'automatic' && days.includes(order.dueDay ?? ''));
      const jobs: StaffPdfCsvOrder[] = next.flatMap(order => order.items.filter(item => !queued.has(worksheetUnitIdentity(order.barcode, item.unitKey))).map((item, index) => ({
        baseId: item.baseId, layoutId: item.layoutId, text: item.text, barcode: order.barcode,
        ...(order.marketplace ? { marketplace: order.marketplace } : {}),
        csvRow: { sourceId: order.sourceId, index, textIsName: true, sharedWorksheet: true as const, ...(order.marketplacePending ? { marketplacePending: true as const } : {}),
          production: { barcode: order.barcode, unitKey: item.unitKey, worksheetVersion: order.version } },
        csvWarning: item.text.trim() ? '' : 'Nome',
      })));
      if (!jobs.length) { setOrders(latest); throw new Error('Os pedidos selecionados já foram encaminhados ou não estão mais disponíveis.'); }
      await onAdd(jobs); setOrders(latest); onReview();
    } catch (error) { setError((error as Error).message); }
    finally { setWorking(false); }
  }
  async function report() {
    setWorking(true); setError('');
    try {
      const categories = new Map<string, number>();
      const library = await api.list();
      for (const base of library.bases) categories.set(base.category || (base.source === 'catalog' ? 'Produtos' : UNCATEGORIZED_PDFS), 0);
      for (const order of selected) for (const item of order.items) categories.set(item.category, (categories.get(item.category) ?? 0) + 1);
      const name = batchName.trim() || 'Planilha - ' + days.map(dayLabel).join(', ');
      downloadPersonalization(await staffWorkbookReportPdf({ name, createdAt: Date.now(), matched: count, unmatched: 0,
        categories: [...categories].map(([category, quantity]) => ({ category, quantity })).sort((a, b) => compareStaffPdfNames(a.category, b.category)) }),
        `relatorio-${staffPdfOutputName(name) || 'lote'}.pdf`);
    } catch (error) { setError((error as Error).message); }
    finally { setWorking(false); }
  }
  if (!active) return null;
  return <section aria-label="Fazer planilha" className="space-y-4 rounded-xl border border-gray-800 p-4">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-bold">Fazer planilha</h3><p className="text-2xl font-semibold text-pink-300">{available.length} pedidos disponíveis</p></div><button className={button} disabled={loading || working} onClick={() => setRevision(n => n + 1)}>Atualizar pedidos</button></header>
    {loading && <p role="status">Consultando etiquetas e bases…</p>}
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {!loading && !error && <p className="text-sm text-gray-400">{manual} manuais · {pending} aguardando etiqueta{review ? ` · ${review} precisam de revisão` : ''}</p>}
    {!loading && (pending > 0 || review > 0) && <details className="rounded-lg border border-gray-800 p-3">
      <summary className="cursor-pointer text-sm font-medium">Pedidos aguardando vínculo ou revisão</summary>
      <p className="mt-2 text-xs text-gray-400">Importe as etiquetas faltantes. Pedidos já iniciados com alteração de base ou biblioteca incompleta não são reenviados automaticamente.</p>
      <ul className="mt-2 max-h-64 space-y-2 overflow-y-auto">{orders.filter(order => order.route === 'unlinked' || order.route === 'review').map(order => <li key={order.barcode} className="flex flex-wrap justify-between gap-2 border-b border-gray-800 p-2 text-sm"><span className="break-all">{order.reference} · {order.barcode}</span><span className="text-gray-400">{dayLabel(order.dueDay ?? '')} · {order.route === 'unlinked' ? 'Sem etiqueta ativa' : 'Revisar vínculos'}</span></li>)}</ul>
    </details>}
    <fieldset className="space-y-3" disabled={loading || working || disabled}>
      <legend className="font-semibold">Prazo de postagem</legend>
      <div className="flex flex-wrap gap-2"><button type="button" className={button} onClick={() => setDays(dates)}>Selecionar todos</button><button type="button" className={button} onClick={() => setDays([])}>Limpar seleção</button></div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{dates.map(day => <label key={day} className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-700 p-3 has-checked:border-pink-400">
        <input type="checkbox" checked={days.includes(day)} onChange={event => setDays(old => event.target.checked ? [...old, day] : old.filter(value => value !== day))}/>
        <span><span className="block font-medium">{dayLabel(day)}</span><span className="text-xs text-gray-400">{grouped.get(day)!.orders} pedidos · {grouped.get(day)!.units} unidades</span></span>
      </label>)}</div>
      {!loading && !dates.length && <p className="text-sm text-gray-400">Nenhum pedido disponível. Importe o XLSX e os PDFs em Importar etiquetas.</p>}
      <div className="flex flex-wrap items-center gap-3"><button type="button" className="admin-primary-action" disabled={!count} onClick={() => void add()}>Enviar {count} unidades à fila de fabricação</button><button type="button" className={button} disabled={!count} onClick={() => void report()}>Baixar relatório PDF</button></div>
    </fieldset>
  </section>;
}
