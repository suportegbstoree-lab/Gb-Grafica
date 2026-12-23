import test from 'node:test';
import assert from 'node:assert/strict';
import { authenticationError, requiresVerifiedEmail } from './accountAuthentication';

test('password sign-in fails closed without verified email; existing Google sessions remain compatible', () => {
  const firebase = { sign_in_provider: 'password' };
  assert.equal(requiresVerifiedEmail({ firebase }), true);
  assert.equal(requiresVerifiedEmail({ firebase, email_verified: false }), true);
  assert.equal(requiresVerifiedEmail({ firebase, email_verified: 'true' }), true);
  assert.equal(requiresVerifiedEmail({ firebase, email_verified: true }), false);
  assert.equal(requiresVerifiedEmail({ firebase: { sign_in_provider: 'google.com' }, email_verified: true }), false);
});
test('unknown email, invalid password and disabled account have the same login feedback', () => {
  const message = authenticationError({ code: 'auth/invalid-credential' });
  for (const code of ['auth/user-not-found', 'auth/wrong-password', 'auth/user-disabled']) {
    assert.equal(authenticationError({ code }), message);
  }
  assert.equal(authenticationError({ code: 'auth/popup-closed-by-user' }), '');
});
