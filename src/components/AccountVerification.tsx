import React from 'react';
import { MailCheck } from 'lucide-react';
import type { User } from 'firebase/auth';
import { logout } from '../firebase';
import { authenticationError } from '../lib/accountAuthentication';
import { refreshAccountVerification, resendAccountVerification } from '../services/accountAuthentication';

export default function AccountVerification({ user, onVerified }: { user: User; onVerified: () => void }) {
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [error, setError] = React.useState('');
  const lock = React.useRef(false);
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage(''); setError('');
    try { await action(); } catch (err) { setError(authenticationError(err)); }
    finally { lock.current = false; setBusy(false); }
  }
  return <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
    <section className="w-full max-w-md space-y-4 rounded-2xl border border-gray-200 bg-white p-6 text-gray-900 shadow-sm">
      <MailCheck className="text-pink-600" size={28} />
      <h1 className="text-xl font-bold">Confirme seu e-mail</h1>
      <p className="break-words text-sm text-gray-600">Confirme o endereço <strong>{user.email}</strong> pelo link de verificação. Depois, volte aqui para continuar.</p>
      <p className="text-sm text-gray-600">Não recebeu o link? Confira o spam ou solicite outro abaixo.</p>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {message && <p role="status" className="text-sm text-green-700">{message}</p>}
      <button type="button" disabled={busy} className="ui-button ui-button--primary w-full" onClick={() => void run(async () => {
        if (await refreshAccountVerification(user)) onVerified();
        else setError('O e-mail ainda não foi confirmado. Abra o link de verificação e tente novamente.');
      })}>Já confirmei meu e-mail</button>
      <button type="button" disabled={busy} className="ui-button ui-button--secondary w-full" onClick={() => void run(async () => {
        await resendAccountVerification(user); setMessage('Link de confirmação enviado.');
      })}>Reenviar link de confirmação</button>
      <button type="button" disabled={busy} className="ui-button ui-button--secondary w-full" onClick={() => void run(logout)}>Sair / trocar conta</button>
    </section>
  </main>;
}
