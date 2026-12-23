import React from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { validDay } from '../lib/operations';
import { productionDay } from '../lib/workshopProduction';
import { deadlineCalendarDays, deadlinePresetRange, deadlineRange, formatDeadlineDay, manualDeadlinePresets, matchesDeadlineRange, shiftDeadlineMonth, type ManualDeadlineRange } from '../lib/manualDeadlineRange';

const field = 'min-w-0 w-full rounded-lg border border-gray-700 bg-black p-2.5 text-sm';
const action = 'rounded-lg border border-gray-700 px-3 py-2 text-sm font-semibold hover:border-pink-400 disabled:opacity-40';
const monthFormat = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const weekdays = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

export default function ManualDeadlineFilter({ value, onChange, disabled = false }: { value: ManualDeadlineRange | null; onChange(value: ManualDeadlineRange | null): void; disabled?: boolean }) {
  const id = React.useId(), root = React.useRef<HTMLDivElement>(null), trigger = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false), [start, setStart] = React.useState(''), [end, setEnd] = React.useState('');
  const [month, setMonth] = React.useState(() => shiftDeadlineMonth(productionDay(), 0));
  const today = productionDay(), draft = deadlineRange(start, end || start);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  const apply = (range: ManualDeadlineRange | null) => { onChange(range); close(); };
  React.useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  React.useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  function toggle() {
    if (open) { close(); return; }
    setStart(value?.start ?? ''); setEnd(value?.end ?? '');
    setMonth(shiftDeadlineMonth(value?.start || productionDay(), 0)); setOpen(true);
  }
  function selectDay(day: string) {
    if (!start || end) { setStart(day); setEnd(''); return; }
    const range = deadlineRange(start, day)!; setStart(range.start); setEnd(range.end);
  }
  function calendar(first: string, extra = false) {
    return <div className={'min-w-0 ' + (extra ? 'hidden xl:block' : '')}>
      <p className="mb-2 text-center text-sm font-semibold capitalize">{monthFormat.format(new Date(first + 'T00:00:00Z'))}</p>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {weekdays.map(day => <span key={day} className="py-1 text-[11px] text-gray-400">{day}</span>)}
        {deadlineCalendarDays(first).map((day, index) => day ? <button type="button" key={day} aria-label={formatDeadlineDay(day)}
          aria-current={day === today ? 'date' : undefined} aria-pressed={!!draft && matchesDeadlineRange(day, draft)}
          className={'min-w-0 rounded-md py-2 text-xs tabular-nums hover:bg-pink-500/25 focus-visible:outline-2 focus-visible:outline-pink-300 ' + (day === draft?.start || day === draft?.end ? 'bg-pink-600 text-white' : draft && matchesDeadlineRange(day, draft) ? 'bg-pink-500/15 text-pink-100' : '') + (day === today ? ' ring-1 ring-inset ring-pink-400' : '')}
          onClick={() => selectDay(day)}>{Number(day.slice(-2))}</button> : <span key={index} />)}
      </div>
    </div>;
  }
  return <div className="relative grid min-w-0 self-start gap-1 text-sm" ref={root}>
    <span id={id + '-label'}>Data de envio</span>
    <button type="button" ref={trigger} disabled={disabled} aria-labelledby={id + '-label ' + id + '-value'} aria-expanded={open} aria-controls={open ? id + '-calendar' : undefined}
      onClick={toggle} className={field + ' flex items-center justify-between gap-2 text-left disabled:opacity-40'}>
      <span id={id + '-value'} className="truncate">{value ? formatDeadlineDay(value.start) + (value.start !== value.end ? ' – ' + formatDeadlineDay(value.end) : '') : 'Todos os prazos'}</span><CalendarDays size={16} className="shrink-0 text-gray-400" />
    </button>
    {open && <div id={id + '-calendar'} role="region" aria-label="Selecionar prazo de envio" className="z-30 mt-2 w-full min-w-0 rounded-xl border border-gray-700 bg-[#17171b] p-3 shadow-xl md:absolute md:right-0 md:top-full md:w-[min(520px,75vw)] xl:w-[min(710px,75vw)]">
      <div className="grid gap-3 sm:grid-cols-[130px_minmax(0,1fr)]">
        <div className="flex flex-wrap gap-1 sm:flex-col sm:border-r sm:border-gray-700 sm:pr-3">
          {manualDeadlinePresets.map(([preset, title]) => <button type="button" key={preset} className="rounded-md px-2 py-2 text-left text-xs font-medium hover:bg-pink-500/15 hover:text-pink-200" onClick={() => apply(deadlinePresetRange(preset, productionDay()))}>{title}</button>)}
        </div>
        <div className="min-w-0 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="grid min-w-0 gap-1 text-xs">Data inicial<input type="date" className={field + ' p-1.5! text-xs! [color-scheme:dark]'} value={start} onChange={e => { setStart(e.target.value); if (validDay(e.target.value)) setMonth(shiftDeadlineMonth(e.target.value, 0)); }} /></label>
            <label className="grid min-w-0 gap-1 text-xs">Data final<input type="date" className={field + ' p-1.5! text-xs! [color-scheme:dark]'} value={end} onChange={e => { setEnd(e.target.value); if (!start && e.target.value) setStart(e.target.value); }} /></label>
          </div>
          <div className="flex items-center justify-between gap-2">
            <button type="button" className={action + ' p-2!'} aria-label="Mês anterior" onClick={() => setMonth(shiftDeadlineMonth(month, -1))}><ChevronLeft size={16}/></button>
            <button type="button" className={action + ' p-2!'} aria-label="Próximo mês" onClick={() => setMonth(shiftDeadlineMonth(month, 1))}><ChevronRight size={16}/></button>
          </div>
          <div className="grid gap-3 xl:grid-cols-2">{calendar(month)}{calendar(shiftDeadlineMonth(month, 1), true)}</div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap justify-end gap-2 border-t border-gray-700 pt-3">
        <button type="button" className={action} onClick={() => apply(null)}>Limpar</button>
        <button type="button" className={action + ' border-pink-600 bg-pink-600'} disabled={!draft} onClick={() => { if (draft) apply(draft); }}>Aplicar</button>
      </div>
    </div>}
  </div>;
}
