import React from 'react';
import type { CheckoutApi } from '../lib/workshopCheckout';
import type { ProductionOrder } from '../lib/workshopProduction';
const button = 'rounded-lg border border-gray-700 px-3 py-2 text-sm hover:border-pink-400 disabled:opacity-40';
const field = 'min-w-0 w-full rounded-lg border border-gray-700 bg-black p-2';
export default function WorkshopPackedHistory({ api, disabled, onOpen }: {
  api: CheckoutApi; disabled: boolean; onOpen: (barcode: string) => void;
}) {
  const [rows, setRows] = React.useState<ProductionOrder[]>(), [count, setCount] = React.useState(100);
  const [term, setTerm] = React.useState(''), [day, setDay] = React.useState(''), [error, setError] = React.useState('');
  React.useEffect(() => {
    setError('');
    return api.packed(count + 1, setRows, failure => setError(failure.message));
  }, [api, count]);
  const search = term.trim().toLocaleLowerCase('pt-BR');
  const visible = rows?.slice(0, count).filter(order => (!day || order.packedDay === day) &&
    [order.barcode, order.reference, ...Object.values(order.unitTitles ?? {}), ...(order.labelCheckout?.items.map(item => item.title) ?? [])].some(value => value.toLocaleLowerCase('pt-BR').includes(search)));
  return <section aria-label="Histórico de embalados" className="space-y-4 rounded-xl border border-gray-800 bg-[#111113] p-5">
    <div><h3 className="text-lg font-bold">Embalados</h3><p className="mt-1 text-sm text-gray-400">Planilhas e etiquetas avulsas no mesmo histórico. Reimprimir preserva a data e a contagem de embalagem.</p></div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-2 text-sm">Filtrar embalados carregados<input className={field} value={term} onChange={event => setTerm(event.target.value)} placeholder="Rastreio, pedido ou produto" /></label>
      <label className="grid gap-2 text-sm">Data da embalagem<input type="date" className={field} value={day} onChange={event => setDay(event.target.value)} /></label>
    </div>
    {error && <p role="alert" className="text-red-200">{error}</p>}
    {!rows && !error && <p role="status">Carregando embalados…</p>}
    {rows && !visible?.length && <p className="text-sm text-gray-400">Nenhum embalado neste filtro.</p>}
    <ul className="space-y-3">{visible?.map(order => <li key={order.id} className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-gray-800 p-4">
      <div className="min-w-0"><strong className="block break-words">{order.reference}</strong><span className="block break-all font-mono text-sm text-gray-300">{order.barcode}</span><p className="mt-1 text-xs text-gray-400">{order.packedDay?.split('-').reverse().join('/')} · {order.imported ? 'Planilha / lote' : 'Etiqueta avulsa'}{order.shippedDay ? ' · Enviado' : ''}{order.cancelled ? ' · Cancelado' : ''}</p></div>
      <button className={button} disabled={disabled || order.cancelled} onClick={() => onOpen(order.barcode)}>Abrir para reimprimir</button>
    </li>)}</ul>
    {rows && rows.length > count && <div className="space-y-2"><p className="text-xs text-gray-400">Exibindo os {count} registros mais recentes. Carregue os anteriores para ampliar o filtro ou bipe o rastreio acima.</p><button className={button} onClick={() => setCount(value => value + 100)}>Carregar embalados anteriores</button></div>}
    <p className="text-xs text-gray-400">O registro permanece após a retenção dos arquivos. Para reimprimir, a etiqueta precisa continuar ativa no Firebase; se expirou, importe o PDF novamente.</p>
  </section>;
}
