import React from 'react';
import { CheckCircle2, Circle, Minus, Plus } from 'lucide-react';
import { checkoutUnitGroups, type CheckoutSession } from '../lib/workshopCheckout';

type Group = ReturnType<typeof checkoutUnitGroups>[number];
function VerifiedQuantity({ group, disabled, onChange }: { group: Group; disabled: boolean; onChange: (id: string, quantity: number) => void }) {
  const [draft, setDraft] = React.useState(String(group.verified));
  const [invalid, setInvalid] = React.useState(false);
  const total = group.units.length, id = group.units[0].id;
  React.useEffect(() => { setDraft(String(group.verified)); setInvalid(false); }, [group.verified, total, disabled]);
  const commit = () => {
    if (disabled) return;
    const valid = /^\d+$/.test(draft) && Number.isSafeInteger(Number(draft)) && Number(draft) <= total;
    if (!valid) { setInvalid(true); setDraft(String(group.verified)); return; }
    setInvalid(false);
    if (Number(draft) !== group.verified) onChange(id, Number(draft));
  };
  const adjust = (delta: number) => { setInvalid(false); setDraft(String(group.verified)); onChange(id, group.verified + delta); };
  return <div className="min-w-0">
    <div className="inline-flex max-w-full items-center overflow-hidden rounded-lg border border-gray-700 bg-black">
      <button type="button" aria-label={'Retirar unidade conferida: ' + group.title} title="Retirar unidade" disabled={disabled || group.verified === 0} onMouseDown={event => event.preventDefault()} onClick={() => adjust(-1)} className="flex h-10 w-10 shrink-0 items-center justify-center text-gray-300 hover:bg-white/10 disabled:opacity-30"><Minus size={18} /></button>
      <input type="text" inputMode="numeric" pattern="[0-9]*" aria-label={'Quantidade conferida: ' + group.title} aria-invalid={invalid}
        className="h-10 w-14 min-w-0 border-x border-gray-700 bg-transparent text-center font-semibold tabular-nums text-white disabled:opacity-70"
        value={draft} disabled={disabled} onChange={event => { setDraft(event.target.value); setInvalid(false); }} onBlur={commit}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } if (event.key === 'Escape') { event.stopPropagation(); setDraft(String(group.verified)); setInvalid(false); } }} />
      <button type="button" aria-label={'Conferir mais uma unidade: ' + group.title} title="Conferir mais uma unidade" disabled={disabled || group.verified >= total} onMouseDown={event => event.preventDefault()} onClick={() => adjust(1)} className="flex h-10 w-10 shrink-0 items-center justify-center text-pink-200 hover:bg-pink-400/10 disabled:opacity-30"><Plus size={18} /></button>
    </div>
    {invalid && <p role="alert" className="mt-1 text-xs text-red-300">Use de 0 a {total}.</p>}
  </div>;
}

export default function CheckoutVerificationTable({ session, disabled, singleUnit, onChange }: { key?: string; session: CheckoutSession; disabled: boolean; singleUnit?: boolean; onChange: (unitId: string, quantity: number) => void }) {
  const groups = checkoutUnitGroups(session.units, session.confirmed);
  const packed = session.status === 'packed';
  return <div aria-label="Itens para conferência" className="min-w-0 overflow-hidden rounded-lg border border-gray-800">
    <div className="hidden grid-cols-[minmax(0,1fr)_5rem_9rem_6rem] items-center gap-3 bg-[#1c1c20] px-4 py-3 text-xs font-semibold text-gray-400 md:grid">
      <span>Produto / SKU ou modelo</span><span className="text-center">Total</span><span className="text-center">Conferido</span><span className="text-center">Estado</span>
    </div>
    <ul className="divide-y divide-gray-800">{groups.map(group => {
      const sku = session.labelItems?.find(item => item.groupKey && group.key === 'group:' + item.groupKey)?.sku;
      const total = group.units.length, complete = group.verified === total;
      return <li key={group.key} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 bg-[#151518] p-3 md:grid-cols-[minmax(0,1fr)_5rem_9rem_6rem] md:px-4" aria-label={group.title}>
        <div className="col-span-2 min-w-0 md:col-span-1">
          {sku && <p className="mb-1 break-all font-mono text-xs font-medium text-pink-200">SKU {sku}</p>}
          <p className="break-words text-sm font-semibold">{sku && group.title.endsWith(" · SKU " + sku) ? group.title.slice(0, -(" · SKU " + sku).length) : group.title}</p>
        </div>
        <div className="flex items-center gap-2 text-sm md:justify-center"><span className="text-xs text-gray-400 md:hidden">Total</span><strong data-testid="expected-quantity" className="text-lg font-bold tabular-nums">× {total}</strong></div>
        <div className="row-span-2 flex flex-col items-center gap-1 md:row-span-1"><span className="text-xs text-gray-400 md:hidden">Conferido</span>{singleUnit ? <span className="text-xs text-gray-400">Dispensado</span> : <VerifiedQuantity group={group} disabled={disabled} onChange={onChange} />}</div>
        <span className={`flex items-center gap-1.5 text-xs font-medium md:justify-center ${complete ? 'text-emerald-300' : 'text-gray-400'}`}>
          {complete ? <><CheckCircle2 size={16} />Conferido</> : <><Circle size={14} />{packed ? 'Embalado' : singleUnit ? 'Dispensado' : 'Pendente'}</>}
        </span>
      </li>;
    })}</ul>
  </div>;
}
