import { auth, logout } from '../firebase';
import { apiFetch } from './apiClient';
import { apiErrorMessage } from '../lib/apiError';
import {
  createEmailAuthentication, defineAccountPassword as setPassword,
  reauthenticateAccount, requestAccountEmailChange, updateAccountDisplayName,
  type Reauthentication,
} from '../lib/firebaseEmailAuthentication';
import type { User } from 'firebase/auth';

export type { EmailAuthentication } from '../lib/firebaseEmailAuthentication';
export { refreshAccountVerification, resendAccountVerification } from '../lib/firebaseEmailAuthentication';
export const emailAuthentication = createEmailAuthentication(auth);
export const defineAccountPassword = (user: User, password: string) => setPassword(auth, user, password);
export const saveAccountDisplayName = (user: User, name: string) => updateAccountDisplayName(auth, user, name);

export interface AccountManagementApi {
  changeEmail(user: User, credentials: Reauthentication, email: string): Promise<void>;
  changePassword(user: User, credentials: Reauthentication, password: string): Promise<void>;
  deleteAccount(user: User, credentials: Reauthentication): Promise<void>;
}

export const accountManagementApi: AccountManagementApi = {
  async changeEmail(user, credentials, email) {
    await reauthenticateAccount(auth, user, credentials);
    await requestAccountEmailChange(auth, user, email);
  },
  async changePassword(user, credentials, password) {
    await reauthenticateAccount(auth, user, credentials);
    await setPassword(auth, user, password);
  },
  async deleteAccount(user, credentials) {
    await reauthenticateAccount(auth, user, credentials);
    const response = await apiFetch('/api/account/delete', {
      method: 'POST',
      headers: { Authorization: `Bearer ${await user.getIdToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation: 'EXCLUIR' }),
    });
    if (!response.ok) {
      const message = apiErrorMessage(await response.json().catch(() => ({})), 'Não foi possível excluir a conta. Tente novamente.');
      throw Object.assign(new Error(message), { code: 'account/delete-failed' });
    }
    // The server has removed the account. Clear the local session even if the
    // revoked Auth session is already unavailable.
    if (auth.currentUser?.uid === user.uid) await logout();
  },
};
