import React from 'react';
import ConfirmDialog from './ConfirmDialog';
import type { StaffPdfApi } from '../services/staffPdfService';
import { worksheetCsvRows, worksheetUnitIdentity, type WorksheetSelection, type WorksheetClearTarget } from '../lib/workshopWorksheet';
import { selectedColumnsCsv } from '../lib/spreadsheetCsv';
import type { StaffPdfCsvOrder } from './StaffPdfCsvImport';
import { staffWorkbookReportPdf } from '../services/staffWorkbookReportPdf';
import { downloadPersonalization } from '../services/personalizationExport';
import { UNCATEGORIZED_PDFS } from '../lib/staffPdfCategory';
import { staffPdfOutputName, compareStaffPdfNames } from '../lib/staffPdf';

const button = 'ui-button border border-gray-700 disabled:opacity-40';
const dayLabel = (day: string) => day ? day.split('-').reverse().join('/') : 'Sem prazo identificado';
export default function WorkshopWorksheet({ api, active, disabled, queued, onAdd, onReview, onReviewDates, batchName, orders, setOrders, loading, loadError }: {
  api: StaffPdfApi; active: boolean; disabled: boolean; queued: ReadonlySet<string>;
  orders: WorksheetSelection[]; setOrders: React.Dispatch<React.SetStateAction<WorksheetSelection[]>>; loading: boolean; loadError: string;
  onAdd(orders: StaffPdfCsvOrder[]): Promise<void>; onReview(): void; onReviewDates(orders: WorksheetSelection[], days: string[], name: string, confirmReplace: () => Promise<boolean>): Promise<void>; batchName: string;
}) {
  const [days, setDays] = React.useState<string[]>([]);
  const [working, setWorking] = React.useState(false);
  const [error, setError] = React.useState('');
  const [clearSelection, setClearSelection] = React.useState<string[]>([]);
  const [confirmClear, setConfirmClear] = React.useState<WorksheetClearTarget[] | null>(null);
  const [notice, setNotice] = React.useState('');
  const [replaceReview, setReplaceReview] = React.useState(false);
  const replaceResolver = React.useRef<(confirmed: boolean) => void>(undefined);
  React.useEffect(() => () => { replaceResolver.current?.(false); }, []);
  const confirmReplace = () => new Promise<boolean>(resolve => {
    replaceResolver.current = resolve; setReplaceReview(true);
  });
  const finishReplace = (confirmed: boolean) => {
    const resolve = replaceResolver.current;
    replaceResolver.current = undefined; setReplaceReview(false); resolve?.(confirmed);
  };
  const available = orders.filter(order => order.route === 'automatic').map(order => ({
    ...order, items: order.items.filter(item => !queued.has(worksheetUnitIdentity(order.barcode, item.unitKey))),
  })).filter(order => order.items.length);
  const csvUnits = (order: WorksheetSelection) => order.csvItems ?? order.items;
  const exportable = available;
  const grouped = new Map<string, { orders: number; units: number; ready: number }>();
  for (const order of exportable) {
    const day = order.dueDay ?? '', count = grouped.get(day) ?? { orders: 0, units: 0, ready: 0 };
    count.orders++; count.units += order.items.length; grouped.set(day, count);
  }
  for (const order of available) {
    const count = grouped.get(order.dueDay ?? '');
    if (count) count.ready += order.items.length;
  }
  const dates = [...grouped.keys()].sort((a, b) => !a ? 1 : !b ? -1 : a.localeCompare(b));
  const selected = available.filter(order => days.includes(order.dueDay ?? ''));
  const count = selected.reduce((sum, order) => sum + order.items.length, 0);
  const csvCount = count;
  const missingLabel = (order: WorksheetSelection) => order.labelLinked === false || order.route === 'unlinked';
  const pendingOrders = orders.filter(order => order.route !== 'finished' && order.route !== 'manual' && (missingLabel(order) || order.route === 'review'));
  const pending = pendingOrders.filter(missingLabel).length;
  const review = orders.filter(order => order.route === 'review').length;
  const manualOrders = orders.filter(order => order.route === 'manual');
  const manual = manualOrders.length;
  const manualReasons = new Map<string, number>();
  for (const order of manualOrders) {
    const reason = order.routingIssue ?? 'Sem receita identificada';
    manualReasons.set(reason, (manualReasons.get(reason) ?? 0) + 1);
  }
  const clearable = pendingOrders.filter(order => order.clearable && !csvUnits(order).some(item => queued.has(worksheetUnitIdentity(order.barcode, item.unitKey))));
  const clearableCodes = new Set(clearable.map(order => order.barcode));
  const clearTargets = clearable.filter(order => clearSelection.includes(order.barcode)).map(({ barcode, version }) => ({ barcode, version }));
  const clearEnabled = Boolean(api.manualOrders?.clearSharedWorksheet) && !loading && !loadError && !working && !disabled;
  async function clearPending() {
    if (!confirmClear?.length || !clearEnabled) return;
    setWorking(true); setError(''); setNotice('');
    try {
      const result = await api.manualOrders!.clearSharedWorksheet!(confirmClear);
      const removed = new Set(result.removed);
      setOrders(previous => previous.filter(order => !removed.has(order.barcode)));
      setNotice(`${result.removed.length} pedido(s) removido(s) da planilha compartilhada.${result.skipped.length ? ` ${result.skipped.length} preservado(s): ${[...new Set(result.skipped.map(item => item.reason))].join(' ')}` : ''}`);
      setClearSelection([]);
      window.dispatchEvent(new Event('gb:manual-orders-updated'));
    } catch (error) {
      setError(`A limpeza foi interrompida: ${(error as Error).message}`);
      // Earlier chunks may already have succeeded. Reload rather than assuming all failed.
      try { setOrders(await api.manualOrders!.listSharedWorksheet!()); } catch { /* Keep the error visible. */ }
      setClearSelection([]);
    } finally { setConfirmClear(null); setWorking(false); }
  }
  async function exportCsv() {
    if (!csvCount || working || loading || disabled) return;
    setWorking(true); setError('');
    try {
      const latest = await api.manualOrders!.listSharedWorksheet!();
      setOrders(latest);
      const rows = worksheetCsvRows(latest.filter(order => days.includes(order.dueDay ?? '')).map(order => ({ ...order, items: order.items.filter(item => !queued.has(worksheetUnitIdentity(order.barcode, item.unitKey))) })));
      if (rows.length < 2) throw new Error('Nenhum pedido pendente nos prazos selecionados.');
      const name = staffPdfOutputName(batchName.trim() || 'planilha-' + days.map(day => day || 'sem-prazo').join('-')) || 'planilha';
      downloadPersonalization(new Blob([selectedColumnsCsv(rows, rows[0].map((_, i) => i), ',')], { type: 'text/csv;charset=utf-8' }), name + '.csv');
    } catch (error) { setError((error as Error).message); }
    finally { setWorking(false); }
  }
  async function reviewDates() {
    if (!csvCount || working || loading || disabled) return;
    setWorking(true); setError('');
    try {
      const latest = await api.manualOrders!.listSharedWorksheet!();
      setOrders(latest);
      const name = staffPdfOutputName(batchName.trim() || 'planilha-' + days.map(day => day || 'sem-prazo').join('-')) || 'planilha';
      await onReviewDates(latest, days, name + '.csv', confirmReplace);
    } catch (error) { setError((error as Error).message); }
    finally { setWorking(false); }
  }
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
    <header className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-bold">Fazer planilha</h3><p className="text-2xl font-semibold text-pink-300">{available.length} pedidos disponíveis</p></div></header>
    {loading && <p role="status">Consultando etiquetas e bases…</p>}
    {(error || loadError) && <p role="alert" className="text-red-300">{error || loadError}</p>}
    {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}
    {!loading && !error && <p className="text-sm text-gray-400">{manual} encaminhados para pedidos manuais · {pending} aguardando etiqueta{review ? ` · ${review} precisam de revisão` : ''}{pending > 0 && ' (não bloqueia o CSV)'}</p>}
    {!loading && !loadError && manual > 0 && <details className="rounded-lg border border-gray-800 p-3">
      <summary className="cursor-pointer text-sm font-medium">Motivos dos pedidos manuais</summary>
      <ul className="mt-2 space-y-1 text-sm text-gray-300">{[...manualReasons].map(([reason, count]) => <li key={reason}>{reason} · {count} pedido(s)</li>)}</ul>
      <ul className="mt-3 max-h-56 space-y-2 overflow-y-auto text-xs">{manualOrders.map(order => <li key={order.barcode} className="border-b border-gray-800 p-2">
        <p className="break-all font-medium">{order.reference} · {order.barcode}</p><p className="text-gray-400">{order.routingIssue ?? 'Sem receita identificada'}</p>
        <p className="break-words text-gray-400">{[...new Set(csvUnits(order).map(item => [item.sku, item.variation].filter(Boolean).join(' · ')))].join(' / ')}</p>
      </li>)}</ul>
    </details>}
    {!loading && (pendingOrders.length > 0 || confirmClear) && <details className="rounded-lg border border-gray-800 p-3">
      <summary className="cursor-pointer text-sm font-medium">Registros aguardando etiqueta ou revisão · {pendingOrders.length}</summary>
      <p className="mt-2 text-xs text-gray-400">Somente pedidos com base e molde válidos entram no CSV. Registros sem etiqueta podem ser removidos aqui.</p>
      <fieldset className="mt-3 space-y-2" disabled={!clearEnabled || !!confirmClear}>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={clearable.length > 0 && clearTargets.length === clearable.length} disabled={!clearable.length} onChange={event => setClearSelection(event.target.checked ? clearable.map(order => order.barcode) : [])}/>Selecionar todas as pendências removíveis</label>
          <button type="button" className={button + ' text-red-300'} disabled={!clearTargets.length} onClick={() => setConfirmClear(clearTargets)}>Excluir selecionados ({clearTargets.length})</button>
        </div>
        <ul className="max-h-64 space-y-2 overflow-y-auto">{pendingOrders.map(order => {
          const canClear = clearableCodes.has(order.barcode);
          return <li key={order.barcode} className="flex flex-wrap justify-between gap-2 border-b border-gray-800 p-2 text-sm">
            <label className="flex min-w-0 items-center gap-2"><input type="checkbox" aria-label={`Selecionar pedido ${order.barcode}`} disabled={!canClear} checked={canClear && clearSelection.includes(order.barcode)} onChange={event => setClearSelection(old => event.target.checked ? [...old.filter(value => value !== order.barcode), order.barcode] : old.filter(value => value !== order.barcode))}/><span className="break-all">{order.reference} · {order.barcode}</span></label>
            <span className="text-gray-400">{dayLabel(order.dueDay ?? '')} · {order.route === 'review' ? order.routingIssue ?? 'Revisar vínculos' : 'Sem etiqueta ativa'}{!canClear ? ' · Protegido' : order.route === 'automatic' ? ' · Disponível para fabricação' : ''}</span>
          </li>;
        })}</ul>
      </fieldset>
      {confirmClear && <div role="group" aria-label="Confirmar exclusão de pendências" className="mt-3 space-y-2 rounded-lg border border-red-900 p-3">
        <p className="text-sm">Remover {confirmClear.length} pedido(s) da planilha compartilhada? As etiquetas, PDFs e lotes já iniciados serão preservados. Os pedidos removidos poderão ser reimportados.</p>
        <div className="flex flex-wrap gap-2"><button type="button" className={button + ' border-red-700 text-red-300'} disabled={!clearEnabled} onClick={() => void clearPending()}>Confirmar exclusão</button><button type="button" className={button} disabled={working} onClick={() => setConfirmClear(null)}>Cancelar</button></div>
      </div>}
    </details>}
    <fieldset className="space-y-3" disabled={loading || !!loadError || working || disabled || !!confirmClear}>
      <legend className="font-semibold">Prazo de postagem</legend>
      <div className="flex flex-wrap gap-2"><button type="button" className={button} onClick={() => setDays(dates)}>Selecionar todos</button><button type="button" className={button} onClick={() => setDays([])}>Limpar seleção</button></div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{dates.map(day => <label key={day} className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-700 p-3 has-checked:border-pink-400">
        <input type="checkbox" checked={days.includes(day)} onChange={event => setDays(old => event.target.checked ? [...old, day] : old.filter(value => value !== day))}/>
        <span><span className="block font-medium">{dayLabel(day)}</span><span className="text-xs text-gray-400">{grouped.get(day)!.orders} pedidos · {grouped.get(day)!.units} unidades · {grouped.get(day)!.ready} para fabricação</span></span>
      </label>)}</div>
      {!loading && !dates.length && <p className="text-sm text-gray-400">Nenhum pedido pendente. Importe o XLSX em Importar etiquetas.</p>}
      <div className="flex flex-wrap items-center gap-3"><button type="button" className="admin-primary-action" disabled={!csvCount} onClick={() => void reviewDates()}>Enviar para revisão CSV</button><button type="button" className={button} disabled={!count} onClick={() => void add()}>Enviar {count} unidades à fila de fabricação</button><button type="button" className={button} disabled={!csvCount} onClick={() => void exportCsv()}>Baixar CSV</button><button type="button" className={button} disabled={!count} onClick={() => void report()}>Baixar relatório PDF</button></div>
    </fieldset>
    {replaceReview && <ConfirmDialog title="Substituir revisão CSV?"
      message="A revisão atual possui linhas pendentes. Abrir os novos prazos substituirá o rascunho, mas manterá a fila, os pedidos em observação e a planilha compartilhada."
      confirmLabel="Abrir nova revisão" onCancel={() => finishReplace(false)} onConfirm={() => finishReplace(true)} />}
  </section>;
}
