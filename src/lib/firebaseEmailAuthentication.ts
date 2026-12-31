import { assertAccountPassword } from './passwordPolicy';
import { validFullName } from './customerProfile';
import { CORPORATE_DOMAIN, validCorporateStaffName } from './corporateStaff';
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, updatePassword,
  reload, updateProfile, verifyBeforeUpdateEmail, reauthenticateWithCredential, reauthenticateWithPopup, EmailAuthProvider, GoogleAuthProvider, type User, type Auth,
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
      assertAccountPassword(password);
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
  assertAccountPassword(password);
  await updatePassword(user, password);
  await reload(user);
}

export type Reauthentication = { method: 'password'; password: string } | { method: 'google' };
export const hasPasswordProvider = (user: Pick<User, 'providerData'>) => user.providerData?.some(provider => provider.providerId === 'password') ?? false;
export const hasGoogleProvider = (user: Pick<User, 'providerData'>) => user.providerData?.some(provider => provider.providerId === 'google.com') ?? false;
export const needsAccountName = (user: Pick<User, 'emailVerified' | 'providerData' | 'displayName'> & Partial<Pick<User, 'uid' | 'email'>>) => {
  // A server-provisioned corporate account already has an administrator-chosen
  // staff name. Do not force a surname after an otherwise successful activation.
  // This is only a profile UI check, never an authorization or role grant.
  const corporate = /^corp-[a-f0-9-]{36}$/.test(user.uid ?? '') && user.email?.toLowerCase().endsWith('@' + CORPORATE_DOMAIN);
  return user.emailVerified && hasPasswordProvider(user) && !hasGoogleProvider(user) &&
    !(corporate ? validCorporateStaffName(user.displayName) : validFullName(user.displayName));
};

function assertCurrentUser(auth: Auth, user: User) {
  if (auth.currentUser?.uid !== user.uid || !user.emailVerified || !user.email) throw Object.assign(new Error('Invalid session'), { code: 'auth/requires-recent-login' });
}

export async function reauthenticateAccount(auth: Auth, user: User, credentials: Reauthentication) {
  assertCurrentUser(auth, user);
  if (credentials.method === 'google' && hasGoogleProvider(user)) {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await reauthenticateWithPopup(user, provider);
  } else if (credentials.method === 'password' && hasPasswordProvider(user)) {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email!, credentials.password));
  } else throw Object.assign(new Error('Unavailable provider'), { code: 'auth/invalid-credential' });
  assertCurrentUser(auth, user);
  await user.getIdToken(true);
}

export async function requestAccountEmailChange(auth: Auth, user: User, newEmail: string) {
  assertCurrentUser(auth, user);
  if (newEmail.trim().toLowerCase() === user.email!.toLowerCase()) throw Object.assign(new Error('Same email'), { code: 'auth/same-email' });
  await verifyBeforeUpdateEmail(user, newEmail.trim());
}

export async function updateAccountDisplayName(auth: Auth, user: User, fullName: string) {
  assertCurrentUser(auth, user);
  if (!validFullName(fullName)) throw Object.assign(new Error('Invalid name'), { code: 'auth/invalid-full-name' });
  await updateProfile(user, { displayName: fullName.trim().replace(/\s+/g, ' ') });
  await user.getIdToken(true);
}
