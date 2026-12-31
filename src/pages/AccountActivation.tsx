import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CircleCheck, Loader2, ShieldAlert } from 'lucide-react';
import AccountAccessLayout from '../components/AccountAccessLayout';
import PasswordInput from '../components/PasswordInput';
import PasswordRequirements from '../components/PasswordRequirements';
import { ACCOUNT_ACTIVATION_PATH, activationCodeFromHash, isInvalidActivationCode, type AccountActivationApi } from '../lib/accountActivation';
import { authenticationError } from '../lib/accountAuthentication';
import { isValidAccountPassword, MIN_PASSWORD_LENGTH } from '../lib/passwordPolicy';
import { usePageMetadata } from '../lib/seo';
import { accountActivationApi } from '../services/accountActivation';

type State = 'loading' | 'ready' | 'invalid' | 'retry' | 'success';

export default function AccountActivation({ api = accountActivationApi }: { api?: AccountActivationApi }) {
  const { hash, key } = useLocation();
  const navigate = useNavigate();
  const code = activationCodeFromHash(hash);
  const [state, setState] = React.useState<State>('loading');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [confirm, setConfirm] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [retry, setRetry] = React.useState(0);
  const lock = React.useRef(false);
  const completed = React.useRef(false);
  const verifiedCode = React.useRef<string | null>(null);
  const id = React.useId();
  usePageMetadata({ title: 'Ativar conta | GB Gráfica', description: 'Defina a senha da sua conta GB Gráfica.', path: ACCOUNT_ACTIVATION_PATH, noIndex: true });

  React.useEffect(() => {
    let live = true;
    verifiedCode.current = null;
    // Replacing the consumed link with the clean URL must not replace the
    // confirmation with the missing-code error. A new invitation is verified.
    if (!code && completed.current) return;
    completed.current = false;
    setEmail(''); setPassword(''); setConfirm(''); setError('');
    if (!code) { setState('invalid'); return; }
    setState('loading');
    // Verification is read-only; a mail scanner or merely opening the page
    // does not consume the invitation. Only confirming a new password does.
    void api.verify(code).then(address => {
      if (live) { verifiedCode.current = code; setEmail(address); setState('ready'); }
    }).catch(reason => {
      if (!live) return;
      if (isInvalidActivationCode(reason)) setState('invalid');
      else { setError(authenticationError(reason)); setState('retry'); }
    });
    return () => { live = false; };
  }, [api, code, hash, key, retry]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!code || verifiedCode.current !== code || state !== 'ready' || lock.current || !isValidAccountPassword(password) || password !== confirm) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await api.confirm(code, password);
      if (window.location.hash !== hash) return;
      completed.current = true;
      verifiedCode.current = null;
      setPassword(''); setConfirm(''); setEmail(''); setState('success');
      // Remove the consumed secret and update the router's location, so opening
      // the same or another invitation again performs a fresh verification.
      navigate(ACCOUNT_ACTIVATION_PATH, { replace: true });
    } catch (reason) {
      if (window.location.hash !== hash) return;
      if (isInvalidActivationCode(reason)) {
        setPassword(''); setConfirm(''); setEmail(''); setState('invalid');
      } else setError(authenticationError(reason));
    } finally { lock.current = false; setBusy(false); }
  }

  return <AccountAccessLayout>
    <p className="text-xs font-bold uppercase tracking-wider text-pink-600">Acesso à conta</p>
    {state === 'loading' && <div role="status" className="flex items-center gap-3 text-sm text-gray-600">
      <Loader2 size={22} className="animate-spin text-pink-600" aria-hidden="true" /> Verificando seu link de ativação…
    </div>}
    {state === 'ready' && <>
      <h1 className="text-2xl font-black">Defina sua senha</h1>
      <p className="break-words text-sm leading-relaxed text-gray-600">Crie uma senha exclusiva para acessar a GB Gráfica com <strong className="font-semibold text-gray-900">{email}</strong>. Ela é diferente da senha da caixa de e-mail.</p>
      <form className="space-y-4" onSubmit={submit}>
        <div className="space-y-2">
          <label htmlFor={id + '-password'} className="block text-sm font-semibold">Nova senha</label>
          <PasswordInput id={id + '-password'} autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} describedBy={id + '-requirements'} value={password} onChange={setPassword} disabled={busy} />
          <PasswordRequirements id={id + '-requirements'} password={password} />
        </div>
        <div className="space-y-2">
          <label htmlFor={id + '-confirm'} className="block text-sm font-semibold">Confirmar senha</label>
          <PasswordInput id={id + '-confirm'} autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} value={confirm} onChange={setConfirm} disabled={busy} />
          {confirm && <p className={password === confirm ? 'text-xs text-green-700' : 'text-xs text-red-600'}>{password === confirm ? 'As senhas coincidem.' : 'As senhas não coincidem.'}</p>}
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <button type="submit" className="ui-button ui-button--primary w-full" disabled={busy || !isValidAccountPassword(password) || password !== confirm}>{busy ? 'Salvando senha…' : 'Definir senha'}</button>
      </form>
    </>}
    {state === 'success' && <div role="status" className="space-y-4">
      <CircleCheck size={36} className="text-green-700" aria-hidden="true" />
      <h1 className="text-2xl font-black">Senha definida com sucesso</h1>
      <p className="text-sm leading-relaxed text-gray-600">Entre na loja com seu e-mail e a nova senha. Se a confirmação do e-mail for solicitada, conclua essa etapa para liberar seu acesso.</p>
      <Link className="ui-button ui-button--primary flex w-full items-center justify-center" to="/minha-conta">Entrar na loja</Link>
    </div>}
    {state === 'invalid' && <div className="space-y-4">
      <ShieldAlert size={36} className="text-pink-600" aria-hidden="true" />
      <h1 className="text-2xl font-black">Link inválido ou expirado</h1>
      <p role="alert" className="text-sm leading-relaxed text-gray-600">Este link pode ter expirado, já ter sido utilizado ou estar incompleto. Peça um novo convite à administração ou use “Esqueci minha senha” no login da loja.</p>
      <Link className="ui-button ui-button--primary flex w-full items-center justify-center" to="/minha-conta">Ir para minha conta</Link>
    </div>}
    {state === 'retry' && <div className="space-y-4">
      <h1 className="text-2xl font-black">Não foi possível verificar o link</h1>
      <p role="alert" className="text-sm text-red-600">{error}</p>
      <button type="button" className="ui-button ui-button--primary w-full" onClick={() => setRetry(value => value + 1)}>Tentar novamente</button>
      <Link to="/minha-conta" className="ui-button ui-button--secondary flex w-full items-center justify-center">Ir para minha conta</Link>
    </div>}
  </AccountAccessLayout>;
}
