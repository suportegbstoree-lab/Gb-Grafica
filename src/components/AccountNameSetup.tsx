import React from 'react';
import { UserRound } from 'lucide-react';
import type { User } from 'firebase/auth';
import { logout } from '../firebase';
import { validFullName } from '../lib/customerProfile';
import { customerApi, type CustomerApi } from '../services/customerService';
import { saveAccountDisplayName } from '../services/accountAuthentication';

export default function AccountNameSetup({ user, onComplete, api = customerApi, saveDisplayName = saveAccountDisplayName }: {
  user: User; onComplete: () => void; api?: CustomerApi; saveDisplayName?: typeof saveAccountDisplayName;
}) {
  const [name, setName] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const lock = React.useRef(false);
  const id = React.useId();
  return <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
    <section className="w-full max-w-md space-y-5 rounded-2xl border border-gray-200 bg-white p-6 text-gray-900 shadow-sm">
      <UserRound size={28} className="text-pink-600" aria-hidden="true" />
      <div>
        <h1 className="text-xl font-bold">Complete seu cadastro</h1>
        <p className="mt-2 text-sm text-gray-600">Seu e-mail foi confirmado. Informe seu nome completo para continuar.</p>
      </div>
      <form className="space-y-3" onSubmit={async event => {
        event.preventDefault();
        if (lock.current || !validFullName(name)) return;
        lock.current = true; setBusy(true); setError('');
        const fullName = name.trim().replace(/\s+/g, ' ');
        try {
          // Read the current revision and preserve all previously saved fields.
          const profile = await api.profile();
          await api.saveProfile({ ...profile, fullName });
          await saveDisplayName(user, fullName);
          onComplete();
        } catch { setError('Não foi possível salvar seu nome. Tente novamente.'); }
        finally { lock.current = false; setBusy(false); }
      }}>
        <label htmlFor={id} className="block text-sm font-medium">Nome completo</label>
        <input id={id} className="ui-field w-full" autoComplete="name" required maxLength={160} value={name} onChange={e => setName(e.target.value)} disabled={busy} />
        {name && !validFullName(name) && <p className="text-sm text-gray-600">Informe nome e sobrenome.</p>}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <button type="submit" className="ui-button ui-button--primary w-full" disabled={busy || !validFullName(name)}>{busy ? 'Salvando...' : 'Concluir cadastro'}</button>
      </form>
      <button type="button" className="ui-button ui-button--secondary w-full" disabled={busy} onClick={() => void logout().catch(() => setError('Não foi possível sair. Tente novamente.'))}>Sair / trocar conta</button>
    </section>
  </main>;
}
