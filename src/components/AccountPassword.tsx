import React from 'react';
import type { User } from 'firebase/auth';
import { defineAccountPassword } from '../services/accountAuthentication';
import { authenticationError } from '../lib/accountAuthentication';

/** Google users can add a password to their existing UID, not create another account. */
export default function AccountPassword({ user }: { user: User }) {
  const [password, setPassword] = React.useState('');
  const [confirm, setConfirm] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [error, setError] = React.useState('');
  const id = React.useId();
  const hasPassword = user.providerData.some(provider => provider.providerId === 'password');
  return <section className="mx-auto mt-6 max-w-6xl rounded-2xl border border-gray-200 bg-white p-4 text-gray-900 sm:p-6">
    <details>
      <summary className="cursor-pointer font-bold">{hasPassword ? 'Alterar senha de acesso' : 'Definir senha de acesso'}</summary>
      <form className="mt-4 max-w-md space-y-3" onSubmit={async event => {
        event.preventDefault(); if (busy) return;
        setError(''); setMessage('');
        if (password !== confirm) { setError('As senhas não coincidem.'); return; }
        setBusy(true);
        try { await defineAccountPassword(user, password); setPassword(''); setConfirm(''); setMessage('Senha atualizada. Você pode entrar com seu e-mail e senha ou com o Google.'); }
        catch (err) { setError(authenticationError(err)); }
        finally { setBusy(false); }
      }}>
        <p className="text-sm text-gray-600">Use o mesmo e-mail da sua conta Google. Seus pedidos e permissões permanecem nesta conta.</p>
        <label className="block text-sm" htmlFor={id + '-password'}>Nova senha (mínimo de 8 caracteres)</label>
        <input className="ui-field w-full" id={id + '-password'} type="password" autoComplete="new-password" required minLength={8} disabled={busy} value={password} onChange={e => setPassword(e.target.value)} />
        <label className="block text-sm" htmlFor={id + '-confirm'}>Confirmar nova senha</label>
        <input className="ui-field w-full" id={id + '-confirm'} type="password" autoComplete="new-password" required minLength={8} disabled={busy} value={confirm} onChange={e => setConfirm(e.target.value)} />
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {message && <p role="status" className="text-sm text-green-700">{message}</p>}
        <button type="submit" disabled={busy} className="ui-button ui-button--primary">{busy ? 'Salvando...' : 'Salvar senha'}</button>
      </form>
    </details>
  </section>;
}
