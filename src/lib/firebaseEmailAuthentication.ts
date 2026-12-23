import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, updatePassword,
  reload, type User, type Auth,
} from 'firebase/auth';

export interface EmailAuthentication {
  signIn(email: string, password: string): Promise<boolean>;
  signUp(email: string, password: string): Promise<unknown>;
  reset(email: string): Promise<void>;
}

export function createEmailAuthentication(auth: Auth): EmailAuthentication {
  auth.languageCode = 'pt-BR';
  return {
    async signIn(email, password) {
      const { user } = await signInWithEmailAndPassword(auth, email, password);
      return user.emailVerified;
    },
    async signUp(email, password) {
      const { user } = await createUserWithEmailAndPassword(auth, email, password);
      // The verification screen remains available even if delivery is throttled or fails.
      // Never retry account creation after the account has already been created.
      try { await sendEmailVerification(user); } catch { /* allow explicit resend */ }
    },
    async reset(email) {
      try { await sendPasswordResetEmail(auth, email); }
      catch (error) {
        // Preserve identical feedback for unknown/disabled accounts on older projects.
        if (!['auth/user-not-found', 'auth/user-disabled'].includes(String((error as { code?: unknown })?.code))) throw error;
      }
    },
  };
}

export const resendAccountVerification = (user: User) => sendEmailVerification(user);
export async function refreshAccountVerification(user: User) {
  await reload(user);
  if (!user.emailVerified) return false;
  await user.getIdToken(true);
  return true;
}

/** Add a password to the authenticated account without changing UID or merging accounts. */
export async function defineAccountPassword(auth: Auth, user: User, password: string) {
  if (auth.currentUser?.uid !== user.uid || !user.emailVerified || !user.email) throw new Error('Invalid session');
  await updatePassword(user, password);
  await reload(user);
}
