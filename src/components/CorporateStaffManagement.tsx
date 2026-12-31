import React from 'react';
import { ChevronDown, Copy, Eye, EyeOff, ExternalLink, MailPlus, RefreshCw, X } from 'lucide-react';
import AdminActionButton from './AdminActionButton';
import ConfirmDialog from './ConfirmDialog';
import { validCorporateLocalPart, validCorporateStaffName, validCorporateMailboxPassword, type CorporateStaffConfiguration, type CorporateStaffInvite } from '../lib/corporateStaff';
import { staffRoleName, type StaffRoleView } from '../lib/staffAccess';
import type { StaffAdministrationApi } from '../services/staffService';

const field = 'ui-field mt-1 h-10 w-full min-w-0 border border-gray-700 bg-black text-white';
function generatePassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return 'Aa1!' + btoa(String.fromCharCode(...bytes));
}
const stageText: Record<CorporateStaffInvite['stage'], string> = {
  'mailbox-creating': 'Criação não confirmada',
  'mailbox-uncertain': 'Verificar no Purelymail',
  'mailbox-ready': 'Criação aceita · confirmação pendente',
  'awaiting-activation': 'Aguardando ativação',
  active: 'Ativo',
  cancelled: 'Cancelado',
};

export default function CorporateStaffManagement({ configuration, roles, api, onReload, disabled }: {
  configuration: CorporateStaffConfiguration; roles: StaffRoleView[]; api: StaffAdministrationApi; onReload: () => Promise<void>; disabled?: boolean;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const [name, setName] = React.useState(''), [localPart, setLocalPart] = React.useState('');
  const [role, setRole] = React.useState('designer'), [password, setPassword] = React.useState('');
  const [showPassword, setShowPassword] = React.useState(false);
  const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [notice, setNotice] = React.useState('');
  const [created, setCreated] = React.useState<CorporateStaffInvite | null>(null);
  const [cancel, setCancel] = React.useState<CorporateStaffInvite | null>(null);
  const lock = React.useRef(false);
  const panelId = React.useId();
  const options = roles.filter(item => item.enabled && !item.deletionPending);
  React.useEffect(() => {
    if (role !== 'administrator' && role !== 'none' && !options.some(item => item.id === role)) setRole('none');
  }, [roles, role]);
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setExpanded(true); setBusy(true); setError(''); setNotice('');
    try { await action(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Não foi possível concluir a operação.'); }
    finally {
      try { await onReload(); } catch { setError(current => current || 'Não foi possível atualizar a lista. Recarregue o painel.'); }
      lock.current = false; setBusy(false);
    }
  }
  function clear() {
    setCreated(null); setPassword(''); setShowPassword(false); setName(''); setLocalPart('');
  }
  async function copyPassword() {
    try { await navigator.clipboard.writeText(password); setNotice('Senha copiada. Entregue-a ao funcionário por um canal seguro.'); }
    catch { setShowPassword(true); setNotice('Copie a senha manualmente.'); }
  }
  const canCreate = configuration.enabled && Boolean(api.createCorporate) && !disabled;
  const ready = validCorporateStaffName(name) && validCorporateLocalPart(localPart) && validCorporateMailboxPassword(password);
  return <section className="min-w-0 rounded-xl border border-gray-800 bg-[#111111]">
    <button type="button" aria-expanded={expanded} aria-controls={panelId} disabled={busy}
      onClick={() => { if (expanded) clear(); setExpanded(value => !value); }}
      className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left text-sm font-semibold hover:bg-gray-800/40">
      <span className="flex min-w-0 items-center gap-2"><MailPlus size={18} className="shrink-0 text-pink-400" /> Criar e-mail corporativo</span>
      <ChevronDown size={18} className={`shrink-0 text-gray-400 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
    </button>
    <div id={panelId} hidden={!expanded} className="space-y-4 border-t border-gray-800 p-4">
      {!configuration.enabled && <p className="text-sm text-amber-300">Configure a integração Purelymail no servidor para criar caixas corporativas.</p>}
      {configuration.enabled && api.checkCorporate && <button type="button" disabled={busy || disabled} onClick={() => void run(async () => {
        const result = await api.checkCorporate!();
        setNotice(`Purelymail conectado. ${result.mailboxCount} caixa(s) encontrada(s) em @${result.domain}${result.truncated ? ' (lista limitada)' : ''}.${result.symbolicSubaddressing ? ' Use apenas letras e números no endereço.' : ''}`);
      })} className="ui-button ui-button--secondary text-xs">Testar conexão com Purelymail</button>}
      {!configuration.invitationConfigured && <p className="text-xs text-amber-300">Envio de convites indisponível. O funcionário poderá definir a senha do site em “Esqueci minha senha”.</p>}
      {error && <p role="alert" className="break-words text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}
      <form className="grid min-w-0 gap-4 sm:grid-cols-2" onSubmit={event => {
        event.preventDefault();
        if (!canCreate || !ready || created) return;
        void run(async () => {
          const result = await api.createCorporate!({ name, localPart, role, mailboxPassword: password });
          setCreated(result); setShowPassword(false);
          setNotice(result.invitation === 'accepted' ? 'Caixa criada. Convite aceito para envio.' : 'Caixa criada. Convite pendente de envio.');
        });
      }}>
        <label className="block min-w-0 text-xs text-gray-400">Nome do funcionário (sobrenome opcional)<input required maxLength={120} disabled={!canCreate || busy || !!created} value={name} onChange={event => setName(event.target.value)} autoComplete="off" className={field} /></label>
        <label className="block min-w-0 text-xs text-gray-400">Endereço corporativo
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
            <input aria-label="Nome do e-mail corporativo" required maxLength={64} autoCapitalize="none" autoComplete="off" spellCheck={false} disabled={!canCreate || busy || !!created} value={localPart} onChange={event => setLocalPart(event.target.value.toLowerCase().trim())} placeholder="nome" className="ui-field h-10 min-w-[7rem] flex-1 border border-gray-700 bg-black text-white" />
            <span className="break-all text-xs text-gray-300">@{configuration.domain}</span>
          </div>
        </label>
        <label className="block min-w-0 text-xs text-gray-400">Cargo<select aria-label="Cargo do novo funcionário" disabled={!canCreate || busy || !!created} value={role} onChange={event => setRole(event.target.value)} className={field}>
          {options.map(item => <option key={item.id} value={item.id}>{staffRoleName(item.id, item)}</option>)}<option value="administrator">Administrador</option><option value="none">Sem acesso ao painel</option>
        </select></label>
        <div className="min-w-0 space-y-1">
          <label className="block text-xs text-gray-400">Senha da caixa de e-mail<input required type={showPassword ? 'text' : 'password'} autoComplete="new-password" maxLength={128} disabled={!created && (!canCreate || busy)} readOnly={!!created} value={password} onChange={event => setPassword(event.target.value)} className={field} /></label>
          <div className="flex flex-wrap items-center gap-2">
            {!created && <button type="button" disabled={!canCreate || busy} onClick={() => { setPassword(generatePassword()); setShowPassword(true); }} className="ui-button ui-button--secondary text-xs">Gerar senha</button>}
            <AdminActionButton icon={showPassword ? EyeOff : Eye} label={showPassword ? 'Ocultar senha da caixa' : 'Mostrar senha da caixa'} onClick={() => setShowPassword(value => !value)} disabled={busy} />
            <AdminActionButton icon={Copy} label="Copiar senha da caixa" onClick={() => void copyPassword()} disabled={!password || busy} />
          </div>
          {!created && <p className="text-xs text-gray-400">Digite uma senha ou gere uma automaticamente. 12 a 128 caracteres ASCII, sem espaços, com maiúscula, minúscula, número e símbolo.</p>}
        </div>
        <p className="text-xs text-gray-400 sm:col-span-2">Entregue a senha da caixa ao funcionário de forma segura. Ele definirá outra senha para o site pelo convite. O cargo só será liberado após confirmar o e-mail e entrar.</p>
        {created && <a href="https://purelymail.com/user/login" target="_blank" rel="noopener noreferrer" className="ui-button ui-button--secondary sm:justify-self-start"><ExternalLink size={16} aria-hidden="true" /> Acessar Purelymail</a>}
        {created ? <button type="button" onClick={clear} className="ui-button ui-button--secondary sm:justify-self-end">Concluir e limpar senha</button> : <button type="submit" disabled={!canCreate || !ready || busy} className="admin-primary-action sm:col-span-2 sm:justify-self-end">{busy ? 'Criando...' : 'Criar e-mail e conta'}</button>}
      </form>
    </div>
    {!!configuration.invites.length && <div className="space-y-2 border-t border-gray-800 p-4">
      <h3 className="text-sm font-semibold">Convites pendentes · {configuration.invites.length}</h3>
      {configuration.invites.map(invite => <div key={invite.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-800 p-3">
        <div className="min-w-0 flex-1 text-xs"><p className="font-medium text-white [overflow-wrap:anywhere]">{invite.name} · {invite.email}</p>
          <p className="mt-1 text-amber-300">{stageText[invite.stage]} · {invite.role === 'administrator' ? 'Administrador' : invite.role === 'none' ? 'Sem acesso ao painel' : staffRoleName(invite.role, roles.find(item => item.id === invite.role))}</p>
          {invite.stage === 'awaiting-activation' && <p className="mt-1 text-gray-400">{invite.invitation === 'accepted' ? 'Convite aceito para envio' : 'Convite não enviado'}</p>}
          {['mailbox-creating', 'mailbox-uncertain'].includes(invite.stage) && <p className="mt-1 text-gray-400">Confira se a caixa existe no Purelymail. Se não existir, preencha novamente o formulário com o mesmo endereço para verificar e tentar criar.</p>}
        </div>
        <div className="flex items-center gap-1">
          {['mailbox-ready', 'awaiting-activation'].includes(invite.stage) && <AdminActionButton icon={RefreshCw} disabled={busy || !api.retryCorporate} label={invite.stage === 'mailbox-ready' ? 'Retomar convite' : 'Reenviar convite'} onClick={() => void run(async () => { const value = await api.retryCorporate!(invite.id); setExpanded(true); setNotice(value.invitation === 'accepted' ? 'Convite aceito para envio.' : 'Envio ainda pendente.'); })} />}
          <AdminActionButton icon={X} danger disabled={busy || !api.cancelCorporate} label="Cancelar convite" onClick={() => setCancel(invite)} />
        </div>
      </div>)}
    </div>}
    {cancel && <ConfirmDialog title="Cancelar convite" message={`Cancelar a liberação automática de acesso de ${cancel.email}? A caixa de e-mail e qualquer conta já criada serão preservadas.`} confirmLabel="Cancelar convite" busy={busy} danger onCancel={() => setCancel(null)} onConfirm={() => void run(async () => { await api.cancelCorporate!(cancel.id); setCancel(null); setExpanded(true); setNotice('Convite cancelado. Caixa preservada.'); })} />}
  </section>;
}
