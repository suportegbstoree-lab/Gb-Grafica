import test from 'node:test';
import assert from 'node:assert/strict';
import { activationCodeFromHash, isInvalidActivationCode } from './accountActivation.js';

test('only an unambiguous password reset action and code are accepted from the fragment', () => {
  assert.equal(activationCodeFromHash('#mode=resetPassword&oobCode=opaque%2Bcode'), 'opaque+code');
  assert.equal(activationCodeFromHash('#mode=resetPassword&oobCode=abc&apiKey=ignored&continueUrl=https://evil.example.test'), 'abc');
  for (const input of ['', '#mode=verifyEmail&oobCode=abc', '#oobCode=abc', '#mode=resetPassword&oobCode=', '#mode=resetPassword&oobCode=abc&oobCode=def', '#mode=resetPassword&mode=verifyEmail&oobCode=abc', '#mode=resetPassword&oobCode=%0aabc', '#mode=resetPassword&oobCode='+'a'.repeat(2049)]) {
    assert.equal(activationCodeFromHash(input), null);
  }
  assert.equal(isInvalidActivationCode({ code: 'auth/expired-action-code' }), true);
  assert.equal(isInvalidActivationCode({ code: 'auth/invalid-action-code' }), true);
  assert.equal(isInvalidActivationCode({ code: 'auth/network-request-failed' }), false);
});
