import { auth } from '../firebase';
import { createEmailAuthentication, defineAccountPassword as setPassword } from '../lib/firebaseEmailAuthentication';
import type { User } from 'firebase/auth';

export type { EmailAuthentication } from '../lib/firebaseEmailAuthentication';
export { refreshAccountVerification, resendAccountVerification } from '../lib/firebaseEmailAuthentication';
export const emailAuthentication = createEmailAuthentication(auth);
export const defineAccountPassword = (user: User, password: string) => setPassword(auth, user, password);
