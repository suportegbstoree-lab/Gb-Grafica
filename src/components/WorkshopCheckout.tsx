import React from 'react';
import { ScanBarcode, Printer, Check, ShieldCheck } from 'lucide-react';
import type { CheckoutApi, CheckoutGrant, CheckoutSession, CheckoutSettings, PrintStationView } from '../lib/workshopCheckout';
import CheckoutLabelPreview from './CheckoutLabelPreview';
import WorkshopPackedHistory from './WorkshopPackedHistory';
import ConfirmDialog from './ConfirmDialog';
import EditorModal from './EditorModal';

const button = 'rounded-lg border border-gray-700 px-4 py-2.5 text-sm font-semibold hover:border-pink-400 disabled:opacity-40';
const primary = button + ' bg-pink-600 hover:bg-pink-500';
const field = 'min-w-0 w-full rounded-lg border border-gray-700 bg-black p-3';
const labelKey = (label: CheckoutSession['labels'][number]) => `${label.importId}:${label.revision}:${label.number}`;
export default function WorkshopCheckout({ api, owner = 'current', canManage = false, canBypass = false }: {
  api?: CheckoutApi; owner?: string; canManage?: boolean; canBypass?: boolean;
}) {
  const storageKey = 'gb-checkout:' + owner;
  const [preview, setPreview] = React.useState<{ id: string; label: CheckoutSession['labels'][number] }>();
  const [tab, setTab] = React.useState<'checking' | 'packed'>('checking');
  const [quantities, setQuantities] = React.useState<Record<string, string>>({});
  const [pending, setPending] = React.useState<CheckoutSession[]>([]);
  const [stations, setStations] = React.useState<PrintStationView[]>([]);
  const [stationId, setStationId] = React.useState(() => localStorage.getItem(storageKey + ':station') || '');
  const [printer, setPrinter] = React.useState(() => localStorage.getItem(storageKey + ':printer') || '');
  const [activeId, setActiveId] = React.useState(() => sessionStorage.getItem(storageKey + ':active') || '');
  const [dialogOpen, setDialogOpen] = React.useState(Boolean(activeId));
  const [session, setSession] = React.useState<CheckoutSession>();
  const [code, setCode] = React.useState(''), [selectedLabel, setSelectedLabel] = React.useState('');
  const [error, setError] = React.useState(''), [message, setMessage] = React.useState('');
  const [busy, setBusy] = React.useState(false), [connected, setConnected] = React.useState(false);
  const [clock, setClock] = React.useState(Date.now());
  const [grant, setGrant] = React.useState<CheckoutGrant>();
  const [askPassword, setAskPassword] = React.useState(false), [secret, setSecret] = React.useState('');
  const [settings, setSettings] = React.useState<CheckoutSettings>();
  const [stationName, setStationName] = React.useState(''), [newPassword, setNewPassword] = React.useState('');
  const [pairing, setPairing] = React.useState<{ code: string; expiresAt: number }>();
  const [reason, setReason] = React.useState('');
  const [confirmation, setConfirmation] = React.useState<{ title: string; message: string; action: () => Promise<void> }>();
  const input = React.useRef<HTMLInputElement>(null), lock = React.useRef(false);
  const latest = React.useRef(session); latest.current = session;
  React.useEffect(() => { setQuantities(Object.fromEntries((session?.quantityReview ?? []).map(item => [item.id, item.quantity === null ? '' : String(item.quantity)]))); }, [session?.id, session?.quantityReview]);
  const enabledGrant = grant && grant.expiresAt > clock ? grant : undefined;
  const station = stations.find(value => value.id === stationId);
  const online = station?.enabled && clock - station.lastSeenAt < 45000;
  const bound = Boolean(activeId && (!session || ['checking', 'printing', 'uncertain', 'failed'].includes(session.status)));
  const readyLabels = session?.labels ?? [];
  const chosen = readyLabels.find(label => labelKey(label) === selectedLabel) ?? (readyLabels.length === 1 ? readyLabels[0] : undefined);

  React.useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); input.current?.focus(); return () => clearInterval(timer); }, []);
  React.useEffect(() => { setGrant(undefined); }, [stationId]);
  React.useEffect(() => {
    if (!api) return;
    return api.stations(value => { setStations(value); setConnected(true); }, failure => { setConnected(false); setError(failure.message); });
  }, [api]);
  React.useEffect(() => {
    if (!api || !activeId) { setSession(undefined); return; }
    return api.watch(activeId, value => { setSession(value); setStationId(value.stationId); setPrinter(value.printer); }, failure => setError(failure.message));
  }, [api, activeId]);
  React.useEffect(() => {
    if (!api || session?.status !== 'printing') return;
    const timer = setInterval(() => void api.refresh(session.id).catch(failure => setError(failure.message)), 10000);
    return () => clearInterval(timer);
  }, [api, session?.id, session?.status]);
  React.useEffect(() => { if (api && canManage) return api.pending(setPending, failure => setError(failure.message)); }, [api, canManage]);
  React.useEffect(() => { if (api) void api.settings().then(setSettings).catch(failure => setError(failure.message)); }, [api]);
  React.useEffect(() => { if (!busy && !askPassword && !confirmation && !preview && !dialogOpen && session?.status !== 'printing') input.current?.focus(); }, [busy, askPassword, confirmation, preview, dialogOpen, session?.status]);
  React.useEffect(() => { localStorage.setItem(storageKey + ':station', stationId); localStorage.setItem(storageKey + ':printer', printer); }, [storageKey, stationId, printer]);
  function activate(value: CheckoutSession) {
    setDialogOpen(true); setTab('checking'); setSession(value); latest.current = value; setActiveId(value.id); sessionStorage.setItem(storageKey + ':active', value.id); setSelectedLabel(''); setReason('');
  }
  function clear() {
    setDialogOpen(false); setSession(undefined); latest.current = undefined; setActiveId(''); setCode(''); setError(''); setMessage(''); setSelectedLabel(''); sessionStorage.removeItem(storageKey + ':active');
    requestAnimationFrame(() => input.current?.focus());
  }
  async function run(action: () => Promise<void>) {
    if (lock.current || !api) return;
    lock.current = true; setBusy(true); setError(''); setMessage('');
    try { await action(); setConfirmation(undefined); }
    catch (failure) { setError((failure as Error).message || 'Não foi possível concluir. Confira a conexão.'); }
    finally { lock.current = false; setBusy(false); }
  }
  async function send(value: CheckoutSession, reprint = false) {
    const label = value.labels.find(item => labelKey(item) === selectedLabel) ?? (value.labels.length === 1 ? value.labels[0] : undefined);
    if (!label || !api) return;
    const key = storageKey + ':request:' + value.id;
    // Keep the request identifier across retries, lost responses and reloads.
    let requestId = sessionStorage.getItem(key);
    if (!requestId || value.status === 'failed' || reprint) { requestId = crypto.randomUUID(); sessionStorage.setItem(key, requestId); }
    await api.print(value.id, requestId, label, enabledGrant?.id, reprint);
    setMessage('Etiqueta na fila da estação. Aguarde a confirmação do agente.');
  }
  async function scan(wanted = code.trim()) {
    if (!api || !wanted || busy || (activeId && !session)) return;
    const previous = latest.current;
    if (previous?.status === 'printing') { setError('Aguarde o envio da impressão atual antes de abrir outro pedido.'); return; }
    if (previous?.status === 'uncertain' && (previous.barcode === wanted.toUpperCase() || previous.reference === wanted)) { setCode(''); setDialogOpen(true); return; }
    if (previous && !['packed', 'cancelled', 'uncertain'].includes(previous.status)) {
      if (previous.barcode === wanted.toUpperCase() || previous.reference === wanted) { setCode(''); return; }
      setConfirmation({ title: 'Trocar de pedido?', message: 'A conferência atual será cancelada. Nenhuma etiqueta será impressa.', action: async () => { await api.cancel(previous.id); clear(); const value = await api.scan(wanted, stationId, printer, crypto.randomUUID()); activate(value); } }); return;
    }
    await run(async () => {
      const value = await api.scan(wanted, stationId, printer, crypto.randomUUID()); activate(value); setCode('');
      if (enabledGrant && !value.quantityReview?.length && value.status === 'checking' && value.labels.length === 1) await send(value);
    });
  }
  async function confirmUnit(unitId: string) {
    const value = latest.current;
    if (!api || !value || value.confirmed.includes(unitId)) return;
    await run(async () => {
      await api.confirm(value.id, unitId);
      const updated = { ...value, confirmed: [...value.confirmed, unitId] };
      if (updated.units.every(unit => updated.confirmed.includes(unit.id)) && updated.labels.length === 1) await send(updated);
    });
  }
  const allConfirmed = !session?.quantityReview?.length && Boolean(session?.units.length) && session.units.every(unit => session.confirmed.includes(unit.id));
  function resolvePrint(printed: boolean) {
    if (!session) return;
    const note = reason.trim();
    const record = note.length >= 3 ? note : (printed ? 'Responsável conferiu a saída física: etiqueta impressa.' : 'Responsável conferiu impressora e fila do Windows: etiqueta não impressa.') + (note ? ' Observação: ' + note : '');
    setConfirmation({ title: 'Confirmar conferência física?', message: printed ? 'Registrar que a etiqueta foi impressa e marcar o pedido como embalado?' : 'Confirma que a etiqueta não saiu e que não há impressão pendente na fila do Windows? A conferência será liberada para outra tentativa.', action: () => api!.resolve(session.id, printed, record) });
  }
  const sessionActions = session && (<div className="flex flex-wrap gap-3">
        {['checking', 'failed'].includes(session.status) && <><button className={primary} disabled={busy || !chosen || !online || Boolean(session.quantityReview?.length) || (!allConfirmed && !enabledGrant)} onClick={() => void run(() => send(session))}>{session.status === 'failed' ? 'Tentar imprimir novamente' : 'Imprimir etiqueta'}</button><button className={button} disabled={busy} onClick={() => setConfirmation({ title: 'Cancelar conferência?', message: 'Este pedido não será marcado como embalado.', action: async () => { await api!.cancel(session.id); clear(); } })}>Cancelar conferência</button></>}
        {(['packed', 'cancelled'].includes(session.status) || (canManage && session.ownerId !== owner && session.status === 'failed')) && <button className={primary} disabled={busy} onClick={clear}>Próximo pedido</button>}
        {session.status === 'packed' && <button className={button} disabled={busy || !chosen || !online} onClick={() => setConfirmation({ title: 'Reimprimir etiqueta?', message: 'O pedido já está embalado. Uma nova cópia será enviada à impressora e a contagem de embalados será preservada.', action: () => send(session, true) })}>Reimprimir etiqueta</button>}
        {session.status === 'uncertain' && <>{canManage && <><button className={primary} disabled={busy} onClick={() => resolvePrint(false)}>Não foi impressa</button><button className={button} disabled={busy} onClick={() => resolvePrint(true)}>Etiqueta foi impressa</button></>}<button className={button} disabled={busy} onClick={() => setDialogOpen(false)}>Continuar bipando outros pedidos</button></>}
      </div>);
  return <section aria-label="Checkout de pedidos" className="space-y-5 text-white">
    <header><p className="text-sm font-semibold uppercase tracking-widest text-pink-300">Conferência e embalagem</p><h2 className="mt-1 text-2xl font-bold">Checkout de pedidos</h2><p className="mt-2 text-sm text-gray-400">Bipe o rastreio da planilha ou de uma etiqueta avulsa, confira cada unidade e envie a etiqueta para a impressora. O painel registra a embalagem após a confirmação do agente.</p></header>
    {!api && <p role="alert">O serviço de checkout não está disponível nesta sessão.</p>}
    {!dialogOpen && error && <p role="alert" className="rounded-xl border border-red-400/40 bg-red-400/5 p-4 text-red-200">{error}</p>}
    {!dialogOpen && message && <p role="status" className="text-pink-200">{message}</p>}
    <div className="grid gap-4 rounded-xl border border-gray-800 bg-[#151518] p-5 md:grid-cols-2">
      <label className="grid gap-2 text-sm">Estação de impressão<select aria-label="Estação de impressão" className={field} value={stationId} disabled={busy || bound} onChange={event => { setStationId(event.target.value); setPrinter(''); }}><option value="">Selecione a estação</option>{stations.filter(value => value.enabled || value.id === stationId).map(value => <option key={value.id} value={value.id}>{value.name}{!value.enabled ? ' · Revogada' : clock - value.lastSeenAt >= 45000 ? ' · Desconectada' : ''}</option>)}</select></label>
      <label className="grid gap-2 text-sm">Impressora de etiquetas<select aria-label="Impressora de etiquetas" className={field} value={printer} disabled={busy || bound} onChange={event => setPrinter(event.target.value)}><option value="">Selecione a impressora</option>{station?.printers.map(name => <option key={name}>{name}</option>)}</select></label>
      <p role="status" className={`text-sm md:col-span-2 ${online && connected ? 'text-emerald-300' : 'text-amber-200'}`}><Printer className="mr-2 inline" size={16} />{online && connected ? 'Estação conectada' : 'Abra o Agente GB no Windows para conectar a impressora.'}</p>
    </div>
    <div className="rounded-xl border border-gray-800 bg-[#111113] p-5">
      <form onSubmit={event => { event.preventDefault(); void scan(); }} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="grid min-w-0 flex-1 gap-2 font-semibold"><span><ScanBarcode className="mr-2 inline" size={20} />Código de rastreio ou número do pedido</span><input ref={input} value={code} onChange={event => setCode(event.target.value)} className={field + ' font-mono text-lg'} autoComplete="off" disabled={busy || session?.status === 'printing'} /></label>
        <button className={primary} disabled={busy || !online || !printer || !code.trim() || !connected}>Buscar pedido</button>
      </form>
      {canBypass && <label className="mt-5 flex cursor-pointer items-center gap-3 text-sm"><input type="checkbox" checked={Boolean(enabledGrant)} disabled={busy || !stationId || session?.status === 'printing'} onChange={event => { if (event.target.checked) { setSecret(''); setAskPassword(true); } else setGrant(undefined); }} />Pular conferência de itens <ShieldCheck size={16} />{enabledGrant && <span className="text-amber-200">Liberado por {Math.ceil((enabledGrant.expiresAt - clock) / 60000)} min</span>}</label>}
    </div>
    {session && !dialogOpen && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pink-400/30 p-4">
      <div className="min-w-0"><strong className="block break-all">{session.reference}</strong><p className="text-sm text-gray-400">{session.status === 'printing' ? 'Impressão em andamento' : session.status === 'packed' ? 'Pedido embalado' : session.status === 'uncertain' ? 'Conferir impressão pendente' : `${session.confirmed.length}/${session.units.length} unidades conferidas`}</p></div>
      <button className={primary} disabled={busy} onClick={() => setDialogOpen(true)}>Retomar conferência</button>
    </div>}
    <nav aria-label="Etapas do checkout" className="flex flex-wrap gap-2">
      <button className={tab === 'checking' ? primary : button} aria-pressed={tab === 'checking'} onClick={() => setTab('checking')}>Conferência</button>
      <button className={tab === 'packed' ? primary : button} aria-pressed={tab === 'packed'} onClick={() => setTab('packed')}>Embalados</button>
    </nav>
    {tab === 'packed' && api && <WorkshopPackedHistory api={api} disabled={busy || !online || !printer || Boolean(activeId && (!session || session.status === 'printing'))} onOpen={barcode => void scan(barcode)} />}
    <div hidden={tab !== 'checking'} className="space-y-5">
    {canManage && pending.length > 0 && <div className="rounded-xl border border-amber-400/40 p-4"><h3 className="font-semibold text-amber-200">Impressões que precisam de um responsável</h3><p className="mt-2 text-sm text-gray-400">A pendência fica neste pedido. Você pode continuar bipando outros; nenhuma nova cópia deste será enviada sem conferência.</p><ul className="mt-3 space-y-2">{pending.map(value => <li key={value.id} className="flex flex-wrap items-center justify-between gap-3"><span>{value.reference} · {value.barcode}</span><button className={button} disabled={busy || Boolean(activeId && activeId !== value.id && !['packed', 'cancelled', 'uncertain'].includes(session?.status || ''))} onClick={() => activate(value)}>Conferir impressão pendente</button></li>)}</ul></div>}
    {activeId && !session && <p role="status">Recuperando a conferência…</p>}
    {session && dialogOpen && <EditorModal title="Conferência do pedido" wide initialFocus="dialog" closeLabel="Minimizar conferência" doneLabel="Minimizar" busy={busy}
      footerText={error || `${session.confirmed.length}/${session.units.length} unidades conferidas · ${online ? 'Estação conectada' : 'Estação desconectada'}`}
      footerActions={sessionActions} onClose={() => setDialogOpen(false)}>
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-400/40 p-3 text-red-200">{error}</p>}
      {message && <p role="status" className="mb-4 text-sm text-pink-200">{message}</p>}
      <article className="space-y-4 rounded-xl border border-pink-400/30 bg-[#151518] p-5" aria-label="Pedido em conferência">
      <header className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-xl font-bold">{session.reference}</h3><p className="break-all font-mono text-sm text-gray-400">{session.barcode}</p></div></header>
      <p className="text-sm text-gray-400">{session.source === 'label' ? 'Etiqueta avulsa · conferência sem XLSX/CSV' : 'Pedido da planilha / lote'}</p>
      {Boolean(session.quantityReview?.length) && <form className="space-y-3 rounded-lg border border-amber-400/40 p-4" onSubmit={event => {
        event.preventDefault(); void run(async () => { await api!.quantities(session.id, session.quantityReview!.map(item => ({ id: item.id, quantity: Number(quantities[item.id]) }))); });
      }}><p className="text-sm text-amber-200">A quantidade não foi lida com segurança nesta etiqueta. Confira o PDF importado e informe a quantidade de cada produto antes de conferir as unidades.</p>
        {session.quantityReview!.map(item => <label key={item.id} className="grid gap-2 text-sm">Quantidade · {item.title}<input type="number" min={1} max={1000} step={1} required className={field} value={quantities[item.id] ?? ''} onChange={event => setQuantities(old => ({ ...old, [item.id]: event.target.value }))} /></label>)}
        <button className={primary} disabled={busy || session.quantityReview!.some(item => !Number.isInteger(Number(quantities[item.id])) || Number(quantities[item.id]) < 1)}>Salvar quantidades para conferência</button>
      </form>}
      {session.status === 'failed' && !allConfirmed && !enabledGrant && <p role="status" className="text-sm text-pink-200">A tentativa foi liberada. Confirme as unidades pendentes abaixo para reenviar a etiqueta.</p>}
      <ol className="space-y-3">{session.units.map((unit, index) => <li key={unit.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-700 p-4"><div className="min-w-0"><p className="break-words font-semibold">{unit.title}</p><p className="text-sm text-gray-400">Unidade {index + 1} de {session.units.length}</p></div><button className={session.confirmed.includes(unit.id) ? button + ' text-emerald-300' : primary} disabled={busy || !['checking', 'failed'].includes(session.status) || session.confirmed.includes(unit.id)} onClick={() => void confirmUnit(unit.id)}>{session.confirmed.includes(unit.id) ? <><Check className="mr-1 inline" size={16} />Conferida</> : 'Confirmar unidade ' + (index + 1)}</button></li>)}</ol>
      {readyLabels.length > 1 && <label className="grid gap-2 text-sm">Etiqueta para imprimir<select aria-label="Etiqueta para imprimir" className={field} value={selectedLabel} disabled={busy || ['printing', 'uncertain'].includes(session.status)} onChange={event => setSelectedLabel(event.target.value)}><option value="">Há várias etiquetas para o rastreio. Selecione uma.</option>{readyLabels.map(label => <option key={labelKey(label)} value={labelKey(label)}>{label.name} · Página {label.number}</option>)}</select></label>}
      {chosen && <button className={button} disabled={busy} onClick={() => setPreview({ id: session.id, label: chosen })}>Visualizar etiqueta aqui</button>}
      {session.error && <p role="alert" className="text-amber-200">{session.error.startsWith('O agente nao confirmou uma tarefa na fila do Windows.') ? 'Esta tentativa antiga ficou sem confirmação de envio. Confira se a etiqueta saiu e registre abaixo. Atualizar o agente não reenvia essa tentativa. Você pode continuar bipando outros pedidos.' : session.error}</p>}
      {session.status === 'printing' && <p role="status" className="rounded-lg border border-purple-400/40 p-4 text-purple-200">Aguardando o agente de impressão. Não envie outra cópia.</p>}
      {session.status === 'packed' && <p role="status" className="rounded-lg border border-emerald-400/40 p-4 text-emerald-200">Pedido embalado. Confira se a etiqueta saiu corretamente antes de colar na embalagem.</p>}
      {session.status === 'cancelled' && <p role="status">Conferência cancelada.</p>}

      {session.status === 'uncertain' && (canManage ? <div className="space-y-3 border-t border-gray-700 pt-4"><p className="text-sm text-amber-200">Confira a impressora e a fila do Windows. Use “Não foi impressa” no rodapé para liberar outra tentativa ou “Etiqueta foi impressa” para registrar a saída.</p><label className="grid gap-2 text-sm">Registro da conferência física (opcional)<input className={field} value={reason} onChange={event => setReason(event.target.value)} maxLength={500} /></label></div> : <p className="text-amber-200">Peça a um responsável para conferir e liberar esta impressão.</p>)}
    </article></EditorModal>}
    </div>
    {canManage && <details className="space-y-4 rounded-xl border border-gray-800 p-5"><summary className="cursor-pointer font-semibold">Configurar checkout e estações</summary><p className="text-sm text-gray-400">Instale o agente uma vez no Windows da impressora. Configure o tamanho da etiqueta no driver e faça uma impressão de teste.</p>
      <button disabled={busy} onClick={() => void run(() => api!.downloadAgent())} className={button}>Baixar Agente GB para Windows</button>
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void run(async () => { setPairing(await api!.pair(stationName)); setStationName(''); }); }}><label className="grid flex-1 gap-2 text-sm">Nome da nova estação<input className={field} maxLength={80} value={stationName} onChange={event => setStationName(event.target.value)} placeholder="Ex.: Embalagem 1" /></label><button className={button} disabled={busy || !stationName.trim()}>Gerar código de pareamento</button></form>
      {pairing && <div className="rounded-lg border border-purple-400/40 p-4"><p className="text-sm">Execute Instalar.cmd no Windows e informe este código. Válido por 10 minutos, uso único.</p><code className="mt-2 block break-all text-lg text-purple-200">{pairing.expiresAt > clock ? pairing.code : 'Código expirado. Gere outra estação.'}</code></div>}
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void run(async () => { await api!.password(newPassword, settings!.version); setNewPassword(''); setSettings(await api!.settings()); setGrant(undefined); setMessage('Senha atualizada. As liberações anteriores foram revogadas.'); }); }}><label className="grid flex-1 gap-2 text-sm">{settings?.passwordConfigured ? 'Nova senha para pular conferência' : 'Senha para pular conferência'}<input type="password" autoComplete="new-password" className={field} minLength={8} maxLength={128} value={newPassword} onChange={event => setNewPassword(event.target.value)} /></label><button className={button} disabled={busy || !settings || newPassword.length < 8}>Salvar senha</button></form>
      <ul className="space-y-2">{stations.filter(value => value.enabled).map(value => <li key={value.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-800 py-3"><span>{value.name} · {value.printers.length} impressora(s)</span><button className={button} disabled={busy} onClick={() => setConfirmation({ title: 'Revogar estação?', message: `O computador ${value.name} perderá acesso à impressão. Confira tarefas pendentes antes de revogar.`, action: () => api!.revoke(value.id) })}>Revogar estação</button></li>)}</ul>
    </details>}
    {preview && api && <CheckoutLabelPreview api={api} sessionId={preview.id} label={preview.label} onClose={() => setPreview(undefined)} />}
    {askPassword && <EditorModal title="Autorizar pular conferência" doneLabel="Voltar" closeLabel="Fechar autorização" footerText="A autorização dura 15 minutos e vale apenas nesta estação." busy={busy} onClose={() => { setAskPassword(false); setSecret(''); }}><form className="space-y-4" onSubmit={event => { event.preventDefault(); void run(async () => { setGrant(await api!.bypass(stationId, secret)); setSecret(''); setAskPassword(false); }); }}><label className="grid gap-2">Senha de autorização<input autoFocus type="password" autoComplete="off" className={field} value={secret} maxLength={128} onChange={event => setSecret(event.target.value)} /></label>{error && <p role="alert" className="text-red-300">{error}</p>}<button className={primary} disabled={busy || !stationId || !secret}>Autorizar por 15 minutos</button></form></EditorModal>}
    {confirmation && <ConfirmDialog title={confirmation.title} message={confirmation.message} confirmLabel="Confirmar" busy={busy} onCancel={() => setConfirmation(undefined)} onConfirm={() => void run(confirmation.action)} />}
  </section>;
}
