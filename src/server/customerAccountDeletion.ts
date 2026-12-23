import type { Firestore } from 'firebase-admin/firestore';
import { OperationsError } from '../lib/operations.js';

export const CLOSED_CUSTOMER_ACCOUNTS = '_closedCustomerAccounts';

type Deps = {
  db: Firestore;
  getAccount: (uid: string) => Promise<{ emailVerified: boolean; disabled: boolean; customClaims?: Record<string, unknown> }>;
  hasTeamAccess: (uid: string) => Promise<boolean>;
  deleteAuth: (uid: string) => Promise<void>;
};

/** The UID comes exclusively from the verified ID token, never the request body. */
export async function closeCustomerAccount(deps: Deps, user: { uid: string; auth_time?: number }, body: unknown, now = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== 1 || (body as { confirmation?: unknown }).confirmation !== 'EXCLUIR') {
    throw new OperationsError('Confirme a exclusão da sua conta.', 422);
  }
  const authTime = user.auth_time;
  if (typeof authTime !== 'number' || !Number.isFinite(authTime) || authTime * 1000 > now + 30_000 || now - authTime * 1000 > 300_000) {
    throw new OperationsError('Confirme sua identidade novamente antes de excluir a conta.', 403);
  }
  const uid = user.uid;
  const account = await deps.getAccount(uid);
  if (!account.emailVerified || account.disabled) throw new OperationsError('A conta precisa estar ativa e com o e-mail confirmado.', 403);
  if (account.customClaims?.admin === true || account.customClaims?.staffRole || account.customClaims?.gbAdminEpoch || account.customClaims?.gbStaffEpoch || await deps.hasTeamAccess(uid)) {
    throw new OperationsError('Remova o acesso da equipe pelo painel antes de excluir esta conta.', 403);
  }
  const profile = deps.db.collection('users').doc(uid);
  const closed = deps.db.collection(CLOSED_CUSTOMER_ACCOUNTS).doc(uid);
  await deps.db.runTransaction(async tx => {
    const current = (await tx.get(profile)).data();
    if (current?.role === 'admin') throw new OperationsError('Contas administrativas não podem ser excluídas por esta tela.', 403);
    // Block stale client tokens from recreating the deleted profile or reading orders.
    tx.set(closed, { closedAt: new Date(now).toISOString() });
    tx.delete(profile);
    tx.delete(deps.db.collection('_customerProfiles').doc(uid));
    tx.delete(deps.db.collection('_emailPreferences').doc(uid));
  });
  // Do not delete orders, invoice data, payment records, or consent history.
  // If Auth deletion fails, the account may retry; never report partial deletion as successful.
  try { await deps.deleteAuth(uid); }
  catch (error) {
    if ((error as { code?: unknown })?.code !== 'auth/user-not-found')
      throw new OperationsError('Não foi possível concluir a exclusão da conta. Tente novamente.', 503);
  }
}
