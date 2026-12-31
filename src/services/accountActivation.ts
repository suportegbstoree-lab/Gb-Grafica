import { checkActionCode, confirmPasswordReset } from 'firebase/auth';
import { auth } from '../firebase';
import type { AccountActivationApi } from '../lib/accountActivation';
import { assertAccountPassword } from '../lib/passwordPolicy';

/** The configured Firebase project, not any API key or redirect in the URL,
 * is authoritative for the one-time password reset. */
export const accountActivationApi: AccountActivationApi = {
  async verify(code) {
    const action = await checkActionCode(auth, code);
    if (action.operation !== 'PASSWORD_RESET' || !action.data.email) {
      throw Object.assign(new Error('Invalid reset action'), { code: 'auth/invalid-action-code' });
    }
    return action.data.email;
  },
  async confirm(code, password) {
    assertAccountPassword(password);
    await confirmPasswordReset(auth, code, password);
  },
};
