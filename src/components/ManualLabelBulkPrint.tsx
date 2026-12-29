import React from 'react';
import { Printer } from 'lucide-react';
import type { CheckoutApi, CheckoutSession, PrintStationView } from '../lib/workshopCheckout';
import { manualLabelUnitCount, type ManualLabelEntry } from '../lib/workshopManualOrders';
import EditorModal from './EditorModal';
import { useCheckoutPrintQueue } from './useCheckoutPrintQueue';

const button = 'ui-button border border-gray-700 hover:border-pink-400 disabled:opacity-40';
const field = 'ui-field min-w-0 w-full border border-gray-700 bg-black';

/** Real printer jobs use the same checkout lock, packing marker and receipt
 * processing as the scanner. Never mark sent merely because a PDF was opened. */
export default function ManualLabelBulkPrint({ api, owner, entries, onClose, onPrinted }: {
  api: CheckoutApi; owner?: string; entries?: ManualLabelEntry[]; onClose(): void; onPrinted(): void;
}) {
  const key = 'gb-checkout:' + (owner || 'current'), preferences = key.split(':reset:')[0];
  const [stationId, setStationId] = React.useState(() => localStorage.getItem(preferences + ':station') || '');
  const [printer, setPrinter] = React.useState(() => localStorage.getItem(preferences + ':printer') || '');
  const [stations, setStations] = React.useState<PrintStationView[]>([]);
  const [error, setError] = React.useState(''), [message, setMessage] = React.useState('');
  const [confirmed, setConfirmed] = React.useState(false), [busy, setBusy] = React.useState(false);
  const [clock, setClock] = React.useState(Date.now());
  const lock = React.useRef(false);
  const printQueue = useCheckoutPrintQueue(api, key + ':print-queue', setError);
  const observed = React.useRef(new Set<string>());
  const printed = React.useRef(onPrinted); printed.current = onPrinted;
  React.useEffect(() => {
    const values = printQueue.rows.filter(row => row.status === 'packed' && !observed.current.has(row.id));
    if (values.length) { values.forEach(row => observed.current.add(row.id)); printed.current(); }
  }, [printQueue.rows]);
  React.useEffect(() => {
    if (!entries) return;
    setConfirmed(false); setError(''); setMessage(''); setClock(Date.now());
    const stop = api.stations(setStations, failure => setError(failure.message));
    const timer = setInterval(() => setClock(Date.now()), 5000);
    return () => { stop(); clearInterval(timer); };
  }, [api, entries]);
  const station = stations.find(value => value.id === stationId);
  const online = Boolean(station?.enabled && clock - station.lastSeenAt < 45000 && station.printers.includes(printer));
  async function submit() {
    if (!entries?.length || !online || !confirmed || lock.current) return;
    lock.current = true; setBusy(true); setError(''); setMessage('');
    const failures: string[] = []; let accepted = 0;
    try { localStorage.setItem(preferences + ':station', stationId); localStorage.setItem(preferences + ':printer', printer); } catch { /* Printing works without local preference storage. */ }
    try {
      for (let start = 0; start < entries.length; start += 3) {
        await Promise.all(entries.slice(start, start + 3).map(async entry => {
          const barcode = entry.label.tracking!.barcode;
          let session: CheckoutSession | undefined, attempted = false;
          try {
            // Never reuse or disturb a session already opened by the scanner or another batch.
            session = await api.scan(barcode, stationId, printer, crypto.randomUUID(), true);
            if (session.status !== 'checking') { session = undefined; throw new Error('Pedido já embalado ou com impressão pendente. Confira no checkout.'); }
            const label = session.labels.find(label => label.importId === entry.header.id && label.revision === entry.header.revision && label.number === entry.label.number);
            const quantity = manualLabelUnitCount(entry.label);
            if (!label || !quantity || session.quantityReview?.length || session.units.length !== quantity)
              throw new Error('Etiqueta ou quantidade mudou. Atualize os pedidos e confira os itens.');
            // The operator explicitly confirms every physical item in the dialog
            // before bulk printing. Do not obtain or bypass a checkout grant.
            if (session.units.length > 1) for (const unit of session.units) if (!session.confirmed.includes(unit.id)) await api.confirm(session.id, unit.id);
            attempted = true;
            printQueue.track(session);
            await api.print(session.id, crypto.randomUUID(), label);
            accepted++;
          } catch (failure) {
            if (session && !attempted) await api.cancel(session.id).catch(() => printQueue.track(session!));
            failures.push(barcode + ': ' + (failure as Error).message + (attempted ? ' Confira a fila do checkout antes de tentar novamente.' : ''));
          }
        }));
        setMessage(`Enviando etiquetas · ${Math.min(start + 3, entries.length)} de ${entries.length}…`);
      }
      setMessage(`${accepted} etiqueta(s) enviada(s) à fila de impressão. Embalagem e envio serão registrados pelo retorno do agente.`);
      if (failures.length) setError(failures.join(' · '));
      onClose();
    } finally { lock.current = false; setBusy(false); }
  }
  return <>
    {(message || error || printQueue.rows.length > 0 || printQueue.restoring) && !entries && <section aria-label="Impressões de etiquetas" className="space-y-2 rounded-xl border border-gray-700 p-3">
      <h4 className="font-semibold">Impressões de etiquetas</h4>
      {message && <p role="status" className="text-sm">{message}</p>}
      {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
      {printQueue.restoring && <p className="text-sm">Recuperando impressões…</p>}
      {printQueue.rows.map(row => <p className="break-words text-sm" key={row.id}>{row.barcode} · {row.status === 'packed' ? 'Pedido embalado e enviado' : row.status === 'printing' ? 'Aguardando impressão' : row.status === 'failed' ? 'Falha de impressão; confira no checkout' : row.status === 'uncertain' ? 'Impressão incerta; confira no checkout' : row.status === 'checking' ? 'Conferência aberta; confira no checkout' : 'Cancelado'}</p>)}
    </section>}
    {entries && <EditorModal title="Imprimir etiquetas selecionadas" busy={busy} onClose={onClose} doneLabel="Cancelar" footerText="O pedido só será concluído após o agente confirmar a impressão." footerActions={<button className={button + ' ui-button--primary'} disabled={busy || !online || !confirmed} onClick={() => void submit()}><Printer size={16} /> Imprimir {entries.length} etiqueta(s)</button>}>
      <div className="space-y-4">
        <p className="text-sm">{entries.length} etiqueta(s) · {entries.reduce((sum, entry) => sum + (manualLabelUnitCount(entry.label) ?? 0), 0)} item(ns). Confira os produtos físicos antes de enviar à impressão.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">Estação de impressão<select className={field} disabled={busy} value={stationId} onChange={event => { setStationId(event.target.value); setPrinter(''); }}><option value="">Selecione a estação</option>{stations.filter(value => value.enabled).map(value => <option key={value.id} value={value.id}>{value.name}</option>)}</select></label>
          <label className="grid gap-1 text-sm">Impressora de etiquetas<select className={field} disabled={busy} value={printer} onChange={event => setPrinter(event.target.value)}><option value="">Selecione a impressora</option>{station?.printers.map(value => <option key={value}>{value}</option>)}</select></label>
        </div>
        {!online && <p className="text-sm text-amber-200">Selecione uma estação conectada ao Agente GB e uma impressora.</p>}
        <ul className="max-h-48 space-y-1 overflow-y-auto text-xs text-gray-300">{entries.map(entry => <li key={entry.key}>{entry.label.tracking?.barcode} · {entry.title} · {manualLabelUnitCount(entry.label)} item(ns)</li>)}</ul>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />Conferi todos os itens físicos dos pedidos selecionados.</label>
        {message && <p role="status">{message}</p>}
        {error && <p role="alert" className="text-red-200">{error}</p>}
      </div>
    </EditorModal>}
  </>;
}
