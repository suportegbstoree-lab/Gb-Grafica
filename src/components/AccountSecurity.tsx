import React from 'react';
import type { User } from 'firebase/auth';
import { ChevronDown, LockKeyhole, Mail, ShieldCheck, Trash2 } from 'lucide-react';
import PasswordRequirements from './PasswordRequirements';
import PasswordInput from './PasswordInput';
import { authenticationError } from '../lib/accountAuthentication';
import { hasGoogleProvider, hasPasswordProvider, type Reauthentication } from '../lib/firebaseEmailAuthentication';
import { isValidAccountPassword, MIN_PASSWORD_LENGTH } from '../lib/passwordPolicy';
import { accountManagementApi, type AccountManagementApi } from '../services/accountAuthentication';

type Action = 'email' | 'password' | 'delete';

export default function AccountSecurity({ user, canDelete, api = accountManagementApi, onPreferences, onLogout }: {
  user: User; canDelete: boolean; api?: AccountManagementApi; onPreferences: () => void; onLogout: () => Promise<void>;
}) {
  const hasPassword = hasPasswordProvider(user), hasGoogle = hasGoogleProvider(user);
  const [action, setAction] = React.useState<Action | null>(null);
  const [method, setMethod] = React.useState<'password' | 'google'>(hasPassword ? 'password' : 'google');
  const [currentPassword, setCurrentPassword] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [confirm, setConfirm] = React.useState('');
  const [deletion, setDeletion] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [error, setError] = React.useState('');
  const lock = React.useRef(false);
  const id = React.useId();
  const toggle = (next: Action) => {
    if (busy) return;
    setAction(current => current === next ? null : next);
    setMethod(hasPassword ? 'password' : 'google'); setCurrentPassword(''); setEmail(''); setPassword(''); setConfirm(''); setDeletion(''); setError(''); setMessage('');
  };
  const ready = Boolean(action && user.emailVerified && (method === 'google' ? hasGoogle : hasPassword && currentPassword) &&
    (action === 'email' ? email.trim() && email.trim().toLowerCase() !== user.email?.toLowerCase() :
      action === 'password' ? isValidAccountPassword(password) && password === confirm : canDelete && deletion === 'EXCLUIR'));
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (lock.current || !ready || !action) return;
    lock.current = true; setBusy(true); setError(''); setMessage('');
    const credentials: Reauthentication = method === 'password' ? { method, password: currentPassword } : { method };
    try {
      if (action === 'email') {
        await api.changeEmail(user, credentials, email);
        setMessage('Enviamos um link ao novo endereço. Seu e-mail atual permanece válido até a confirmação. Entre novamente após confirmar.');
      } else if (action === 'password') {
        await api.changePassword(user, credentials, password);
        setMessage('Senha atualizada com sucesso.');
      } else {
        await api.deleteAccount(user, credentials);
        setMessage('Conta excluída.');
      }
      setAction(null); setPassword(''); setConfirm(''); setEmail(''); setDeletion('');
    } catch (err) {
      const code = (err as { code?: string })?.code;
      setError(code === 'account/delete-failed' && err instanceof Error ? err.message : authenticationError(err));
    } finally { setCurrentPassword(''); lock.current = false; setBusy(false); }
  }
  function row(next: Action, title: string, description: string, Icon: typeof Mail) {
    return <button type="button" disabled={busy} aria-expanded={action === next} aria-controls={id + '-form'} onClick={() => toggle(next)}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-gray-50 focus-visible:outline disabled:opacity-50">
      <Icon size={19} aria-hidden="true" className={next === 'delete' ? 'text-red-600 shrink-0' : 'text-gray-600 shrink-0'} />
      <span className="min-w-0 flex-1"><span className={`block font-semibold ${next === 'delete' ? 'text-red-600' : ''}`}>{title}</span><span className="block text-xs text-gray-500">{description}</span></span>
      <ChevronDown size={16} aria-hidden="true" className={action === next ? 'rotate-180 shrink-0' : 'shrink-0'} />
    </button>;
  }
  return <section aria-label="Segurança e acesso" className="space-y-4 rounded-2xl border border-gray-200 bg-white p-4 text-gray-900 sm:p-6">
    <header>
      <h2 className="text-xl font-bold">Segurança e acesso</h2>
      <p className="mt-1 break-all text-sm text-gray-600">{user.email}</p>
      {user.emailVerified && <p className="mt-1 flex items-center gap-1 text-xs text-green-700"><ShieldCheck size={15} aria-hidden="true" />E-mail confirmado</p>}
    </header>
    {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{message}</p>}
    {!user.emailVerified && <p className="text-sm text-gray-600">Confirme seu e-mail antes de alterar os dados de acesso.</p>}
    <div className="divide-y divide-gray-100">
      {row('email', 'Alterar e-mail', 'Confirme seu novo endereço antes da alteração.', Mail)}
      {row('password', hasPassword ? 'Alterar senha' : 'Definir senha de acesso', 'Escolha uma nova senha para entrar na conta.', LockKeyhole)}
      {canDelete && row('delete', 'Excluir conta', 'Encerre permanentemente seu acesso à loja.', Trash2)}
    </div>
    {action && <form id={id + '-form'} className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-4" onSubmit={submit}>
      <h3 className="font-semibold">{action === 'email' ? 'Novo endereço de e-mail' : action === 'password' ? 'Nova senha de acesso' : 'Confirme a exclusão da conta'}</h3>
      {action === 'email' && <>
        <label htmlFor={id + '-email'} className="block text-sm">Novo e-mail</label>
        <input id={id + '-email'} type="email" required autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} className="ui-field w-full" value={email} onChange={e => setEmail(e.target.value)} disabled={busy} />
        {hasGoogle && <p className="text-xs text-gray-600">O vínculo com a conta Google permanece. Alterar o e-mail da loja não altera seu endereço no Google.</p>}
      </>}
      {action === 'password' && <>
        <label htmlFor={id + '-new-password'} className="block text-sm">Nova senha</label>
        <PasswordInput id={id + '-new-password'} value={password} onChange={setPassword} autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} describedBy={id + '-requirements'} disabled={busy} />
        <PasswordRequirements id={id + '-requirements'} password={password} />
        <label htmlFor={id + '-confirm'} className="block text-sm">Confirmar nova senha</label>
        <PasswordInput id={id + '-confirm'} value={confirm} onChange={setConfirm} autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} disabled={busy} />
        {confirm && <p className={password === confirm ? 'text-green-700 text-xs' : 'text-red-600 text-xs'}>{password === confirm ? 'As senhas coincidem.' : 'As senhas não coincidem.'}</p>}
      </>}
      {action === 'delete' && <>
        <p className="text-sm text-gray-700">Seu acesso, perfil e preferências de e-mail serão removidos. Pedidos, pagamentos e documentos fiscais necessários serão preservados; a exclusão não cancela compras em andamento. Seus pedidos deixarão de aparecer em Minha conta.</p>
        <label htmlFor={id + '-delete'} className="block text-sm font-semibold">Digite EXCLUIR para confirmar</label>
        <input id={id + '-delete'} className="ui-field w-full" autoComplete="off" value={deletion} onChange={e => setDeletion(e.target.value)} disabled={busy} />
      </>}
      <fieldset className="space-y-2 border-t border-gray-200 pt-3" disabled={busy}>
        <legend className="pr-2 text-sm font-semibold">Confirme sua identidade</legend>
        {hasPassword && hasGoogle && <label className="block text-sm">Método de confirmação
          <select className="ui-field mt-1 w-full" value={method} onChange={e => { setMethod(e.target.value as 'password' | 'google'); setCurrentPassword(''); }}>
            <option value="password">Senha atual</option><option value="google">Google</option>
          </select>
        </label>}
        {method === 'password' ? <>
          <label htmlFor={id + '-current'} className="block text-sm">Senha atual</label>
          <PasswordInput id={id + '-current'} value={currentPassword} onChange={setCurrentPassword} autoComplete="current-password" disabled={busy} />
        </> : <p className="text-sm text-gray-600">Confirme a operação com a mesma conta Google utilizada no login.</p>}
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={`ui-button ${action === 'delete' ? 'ui-button--danger' : 'ui-button--primary'}`} disabled={busy || !ready}>
          {busy ? 'Aguarde...' : action === 'delete' ? 'Excluir definitivamente' : action === 'email' ? 'Enviar confirmação' : 'Salvar senha'}
        </button>
        <button type="button" disabled={busy} className="ui-button ui-button--secondary" onClick={() => toggle(action)}>Cancelar</button>
      </div>
    </form>}
    <div className="flex flex-wrap gap-2 border-t border-gray-200 pt-3">
      <button type="button" disabled={busy} onClick={onPreferences} className="ui-button ui-button--secondary">Preferências de e-mail</button>
      <button type="button" disabled={busy} onClick={() => void onLogout().catch(() => setError('Não foi possível sair da conta.'))} className="ui-button ui-button--secondary">Sair da conta</button>
    </div>
    {!action && error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    {!canDelete && <p className="text-xs text-gray-500">Contas da equipe devem ser removidas pelo fluxo de administração.</p>}
  </section>;
}
