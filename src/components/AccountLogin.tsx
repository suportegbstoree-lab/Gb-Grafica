import PasswordRequirements from './PasswordRequirements';
import PasswordInput from './PasswordInput';
import { isValidAccountPassword, MIN_PASSWORD_LENGTH } from '../lib/passwordPolicy';
import React from 'react';
import { X } from 'lucide-react';
import { authenticationError } from '../lib/accountAuthentication';
import { emailAuthentication, type EmailAuthentication } from '../services/accountAuthentication';

type Mode = 'login' | 'register' | 'reset';

export function AccountLogin({ onGoogle, onSuccess, emailApi = emailAuthentication, allowRegistration = true, onBusy }: {
  onGoogle: () => Promise<unknown>;
  onSuccess?: (authenticated: boolean) => void;
  emailApi?: EmailAuthentication;
  allowRegistration?: boolean;
  onBusy?: (busy: boolean) => void;
}) {
  const [mode, setMode] = React.useState<Mode>('login');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [confirm, setConfirm] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [message, setMessage] = React.useState('');
  const lock = React.useRef(false);
  const id = React.useId();
  function changeMode(next: Mode) {
    setMode(next); setPassword(''); setConfirm(''); setError(''); setMessage('');
  }
  async function run(action: () => Promise<unknown>, success: () => void) {
    if (lock.current) return;
    lock.current = true; setBusy(true); onBusy?.(true); setError(''); setMessage('');
    try { await action(); success(); }
    catch (err) { setError(authenticationError(err)); }
    finally { lock.current = false; setBusy(false); onBusy?.(false); }
  }
  function submit(event: React.FormEvent) {
    event.preventDefault();
    const address = email.trim();
    if (mode === 'register' && !isValidAccountPassword(password)) { setError('Atenda a todos os requisitos da senha.'); return; }
    if (mode === 'register' && password !== confirm) { setError('As senhas não coincidem.'); return; }
    if (mode === 'reset') {
      void run(() => emailApi.reset(address), () => setMessage('Se houver uma conta apta a recuperar a senha, você receberá as instruções por e-mail. Confira também o spam.'));
    } else {
      void run(async () => {
        const authenticated = mode === 'login' ? await emailApi.signIn(address, password) : (await emailApi.signUp(address, password), false);
        setPassword(''); setConfirm(''); onSuccess?.(authenticated);
      }, () => {});
    }
  }
  return <div className="space-y-4 text-sm text-gray-900">
    {mode === 'login' && <>
      <button type="button" disabled={busy} onClick={() => void run(onGoogle, () => onSuccess?.(true))} className="ui-button ui-button--secondary w-full">Entrar com Google</button>
      <div className="flex items-center gap-3 text-xs text-gray-500"><span className="h-px flex-1 bg-gray-200" />ou com e-mail<span className="h-px flex-1 bg-gray-200" /></div>
    </>}
    {mode !== 'login' && <h3 className="text-lg font-bold">{mode === 'register' ? 'Criar conta' : 'Recuperar senha'}</h3>}
    <form className="space-y-3" onSubmit={submit}>
      <label htmlFor={id + '-email'} className="block font-medium">E-mail</label>
      <input id={id + '-email'} className="ui-field w-full" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} required value={email} onChange={e => setEmail(e.target.value)} disabled={busy} />
      {mode !== 'reset' && <>
        <label htmlFor={id + '-password'} className="block font-medium">Senha</label>
        <PasswordInput id={id + '-password'} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} minLength={mode === 'register' ? MIN_PASSWORD_LENGTH : undefined} describedBy={mode === 'register' ? id + '-requirements' : undefined} value={password} onChange={setPassword} disabled={busy} />
      </>}
      {mode === 'register' && <>
        <PasswordRequirements password={password} id={id + '-requirements'} />
        <label htmlFor={id + '-confirm'} className="block font-medium">Confirmar senha</label>
        <PasswordInput id={id + '-confirm'} autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} value={confirm} onChange={setConfirm} disabled={busy} />
        {confirm && <p className={password === confirm ? 'text-green-700 text-xs' : 'text-red-600 text-xs'}>{password === confirm ? 'As senhas coincidem.' : 'As senhas não coincidem.'}</p>}
      </>}
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {message && <p role="status" className="text-green-700">{message}</p>}
      <button type="submit" disabled={busy || (mode === 'register' && (!isValidAccountPassword(password) || password !== confirm))} className="ui-button ui-button--primary w-full">{busy ? 'Aguarde...' : mode === 'login' ? 'Entrar' : mode === 'register' ? 'Cadastrar' : 'Enviar link de recuperação'}</button>
    </form>
    {mode === 'login' ? <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" disabled={busy} className="min-h-11 text-pink-600 font-semibold" onClick={() => changeMode('reset')}>Esqueci minha senha</button>
      {allowRegistration && <button type="button" disabled={busy} className="min-h-11 text-pink-600 font-semibold" onClick={() => changeMode('register')}>Criar conta</button>}
    </div> : <button type="button" disabled={busy} className="min-h-11 font-semibold text-pink-600" onClick={() => changeMode('login')}>Voltar ao login</button>}
  </div>;
}

export function AccountLoginDialog({ onClose, onGoogle, onSuccess, emailApi }: {
  onClose: () => void; onGoogle: () => Promise<unknown>; onSuccess: (authenticated: boolean) => void; emailApi?: EmailAuthentication;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = React.useState(false);
  const id = React.useId();
  React.useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => { dialog.close(); };
  }, []);
  return <dialog ref={ref} aria-labelledby={id} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-gray-200 bg-white p-5 text-gray-900 shadow-xl backdrop:bg-black/50 sm:p-6">
    <div className="mb-5 flex items-center justify-between gap-3">
      <h2 id={id} className="text-xl font-bold">Entrar na sua conta</h2>
      <button type="button" aria-label="Fechar login" disabled={busy} className="ui-button ui-button--secondary" onClick={onClose}><X size={18} /></button>
    </div>
    <AccountLogin onGoogle={onGoogle} onSuccess={onSuccess} emailApi={emailApi} onBusy={setBusy} />
  </dialog>;
}
