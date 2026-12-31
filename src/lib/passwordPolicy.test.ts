import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertAccountPassword, isValidAccountPassword, passwordRequirements } from './passwordPolicy';
import { needsAccountName } from './firebaseEmailAuthentication';
import type { User } from 'firebase/auth';

test('password policy rejects each missing requirement independently', () => {
  assert.equal(isValidAccountPassword('SenhaSegura123!'), true);
  for (const [password, missing] of [
    ['Aa1!', 'length'], ['senhasegura123!', 'upper'], ['SENHASEGURA123!', 'lower'],
    ['SenhaBemSegura!', 'number'], ['SenhaSegura123', 'special'],
  ]) {
    assert.deepEqual(passwordRequirements(password).filter(item => !item.met).map(item => item.id), [missing]);
    assert.throws(() => assertAccountPassword(password), { code: 'auth/password-does-not-meet-requirements' });
  }
  assert.equal(isValidAccountPassword('SenhaSegura123+'), false);
  assert.equal(isValidAccountPassword('Aa1!' + 'a'.repeat(4093)), false);
});

test('verified email/password accounts without full names require onboarding; Google accounts remain unchanged', () => {
  const user = { providerData: [{ providerId: 'password' }], emailVerified: true, displayName: null } as Pick<User, 'providerData' | 'emailVerified' | 'displayName'>;
  assert.equal(needsAccountName(user), true);
  assert.equal(needsAccountName({ ...user, displayName: 'Ana' }), true);
  assert.equal(needsAccountName({ ...user, displayName: 'Ana Silva' }), false);
  assert.equal(needsAccountName({ ...user, emailVerified: false }), false);
  assert.equal(needsAccountName({ ...user, providerData: [{ providerId: 'google.com' }] as User['providerData'] }), false);
});

test('a provisioned corporate employee keeps a single name after activation without relaxing customer name rules', () => {
  const user = { uid: 'corp-12345678-1234-1234-1234-123456789abc', email: 'eduardo@gblgrafica.com.br', providerData: [{ providerId: 'password' }], emailVerified: true, displayName: 'Eduardo' } as User;
  assert.equal(needsAccountName(user), false);
  assert.equal(needsAccountName({ ...user, uid: 'customer-id' }), true);
  assert.equal(needsAccountName({ ...user, email: 'eduardo@example.test' }), true);
  assert.equal(needsAccountName({ ...user, displayName: null }), true);
});
