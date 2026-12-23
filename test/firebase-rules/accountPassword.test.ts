import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, applyActionCode, confirmPasswordReset, signOut, signInWithCredential, GoogleAuthProvider, reload } from 'firebase/auth';
import { createEmailAuthentication, refreshAccountVerification, defineAccountPassword, needsAccountName, updateAccountDisplayName, reauthenticateAccount, requestAccountEmailChange } from '../../src/lib/firebaseEmailAuthentication';
import { requiresVerifiedEmail } from '../../src/lib/accountAuthentication';

test('Auth emulator: registration, email confirmation, reset and password login preserve account UID', async () => {
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  assert.ok(host && /^(127\.0\.0\.1|localhost):\d+$/.test(host), 'Use only a local Auth emulator.');
  const projectId = 'demo-gb-grafica-rules';
  const app = initializeApp({ projectId, apiKey: 'fake' }, randomUUID());
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://' + host, { disableWarnings: true });
  const api = createEmailAuthentication(auth);
  const email = randomUUID() + '@example.test', initial = 'Emulator-password-123', changed = 'New-emulator-password-123';
  async function codeFor(mode: string) {
    const response = await fetch(`http://${host}/emulator/v1/projects/${projectId}/oobCodes`);
    assert.equal(response.status, 200);
    const data = await response.json() as { oobCodes: { email: string; requestType: string; oobCode: string }[] };
    const code = data.oobCodes.find(item => item.email === email && item.requestType === mode)?.oobCode;
    assert.ok(code, 'Auth emulator must issue the requested action code');
    return code;
  }
  try {
    await api.signUp(email, initial);
    const user = auth.currentUser!;
    assert.ok(user && !user.emailVerified);
    const uid = user.uid;
    assert.equal(requiresVerifiedEmail((await user.getIdTokenResult()).claims), true);
    assert.equal(await refreshAccountVerification(user), false);
    await applyActionCode(auth, await codeFor('VERIFY_EMAIL'));
    assert.equal(await refreshAccountVerification(user), true);
    assert.equal(requiresVerifiedEmail((await user.getIdTokenResult()).claims), false);
    assert.equal(needsAccountName(user), true);
    await updateAccountDisplayName(auth, user, 'Ana Cliente');
    assert.equal(needsAccountName(user), false);
    await assert.rejects(reauthenticateAccount(auth, user, { method: 'password', password: 'Wrong-password-123' }));
    await reauthenticateAccount(auth, user, { method: 'password', password: initial });
    await defineAccountPassword(auth, user, changed);
    await signOut(auth);
    await assert.rejects(api.signIn(email, initial));
    assert.equal(await api.signIn(email, changed), true);
    assert.equal(auth.currentUser?.uid, uid);
    await signOut(auth);
    await api.reset(email);
    await confirmPasswordReset(auth, await codeFor('PASSWORD_RESET'), initial);
    assert.equal(await api.signIn(email, initial), true);
    assert.equal(auth.currentUser?.uid, uid);
    assert.equal(auth.currentUser?.displayName, 'Ana Cliente');
    const current = auth.currentUser!;
    await reauthenticateAccount(auth, current, { method: 'password', password: initial });
    assert.ok((await current.getIdTokenResult()).claims.auth_time);
    const nextEmail = randomUUID() + '@example.test';
    await requestAccountEmailChange(auth, current, nextEmail);
    assert.equal(current.email, email, 'old email remains until verification');
    const response = await fetch(`http://${host}/emulator/v1/projects/${projectId}/oobCodes`);
    const oob = await response.json() as { oobCodes: { requestType: string; email: string; newEmail?: string; oobCode: string }[] };
    const changeCode = oob.oobCodes.find(item => item.requestType === 'VERIFY_AND_CHANGE_EMAIL' && (item.email === nextEmail || item.newEmail === nextEmail || item.email === email));
    assert.ok(changeCode, JSON.stringify(oob.oobCodes.map(item => ({ requestType: item.requestType }))));
    await applyActionCode(auth, changeCode.oobCode);
    await reload(current);
    assert.equal(current.email, nextEmail);
    assert.equal(current.uid, uid);
    await signOut(auth);
    assert.equal(await api.signIn(nextEmail, initial), true);
    assert.equal(auth.currentUser?.uid, uid);
  } finally { await signOut(auth); await deleteApp(app); }
});

test('Auth emulator: adding a password to a verified Google account keeps the same Google identity', async () => {
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  assert.ok(host && /^(127\.0\.0\.1|localhost):\d+$/.test(host), 'Use only a local Auth emulator.');
  const app = initializeApp({ projectId: 'demo-gb-grafica-rules', apiKey: 'fake' }, randomUUID());
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://' + host, { disableWarnings: true });
  const api = createEmailAuthentication(auth);
  const email = randomUUID() + '@example.test', password = 'Emulator-password-123';
  const credential = GoogleAuthProvider.credential(JSON.stringify({ sub: randomUUID(), email, email_verified: true }));
  try {
    const { user } = await signInWithCredential(auth, credential);
    const uid = user.uid;
    assert.equal(user.emailVerified, true);
    assert.equal(user.providerData.some(item => item.providerId === 'password'), false);
    await defineAccountPassword(auth, user, password);
    await signOut(auth);
    assert.equal(await api.signIn(email, password), true);
    assert.equal(auth.currentUser?.uid, uid);
    await signOut(auth);
    assert.equal((await signInWithCredential(auth, credential)).user.uid, uid);
  } finally { await signOut(auth); await deleteApp(app); }
});
