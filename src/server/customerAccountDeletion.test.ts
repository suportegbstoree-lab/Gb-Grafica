import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryFirestore } from '../../test/helpers/memoryFirestore';
import { closeCustomerAccount } from './customerAccountDeletion';

const now = 1_800_000_000_000;
const recent = { uid: 'alice', auth_time: now / 1000 };
function fixture(claims: Record<string, unknown> = {}, team = false, role = 'user') {
  const { db, docs } = memoryFirestore([
    ['users/alice', { uid: 'alice', role }], ['_customerProfiles/alice', { fullName: 'Ana Silva' }],
    ['_emailPreferences/alice', { promotions: true }], ['_emailPreferences/alice/consents/old', { promotions: true }],
    ['orders/paid', { userId: 'alice', paymentStatus: 'pago' }], ['users/bob', { role: 'user' }],
    ['_customerProfiles/bob', { fullName: 'Outra Pessoa' }], ['_reviewOwners/old', { uid: 'alice' }],
  ]);
  const deleted: string[] = [];
  const deps = {
    db, getAccount: async () => ({ emailVerified: true, disabled: false, customClaims: claims }),
    hasTeamAccess: async () => team,
    deleteAuth: async (uid: string) => { deleted.push(uid); },
  };
  return { docs, deps, deleted };
}
test('account deletion affects only the authenticated customer and preserves operational records', async () => {
  const { docs, deps, deleted } = fixture();
  await closeCustomerAccount(deps, recent, { confirmation: 'EXCLUIR' }, now);
  assert.deepEqual(deleted, ['alice']);
  for (const path of ['users/alice', '_customerProfiles/alice', '_emailPreferences/alice']) assert.equal(docs.has(path), false);
  for (const path of ['_closedCustomerAccounts/alice', 'orders/paid', 'users/bob', '_customerProfiles/bob', '_emailPreferences/alice/consents/old', '_reviewOwners/old']) assert.equal(docs.has(path), true);
});
test('account deletion fails closed on stale sessions, other UIDs, staff or admin accounts', async () => {
  for (const [claims, team, role] of [[{ admin: true }, false, 'user'], [{ staffRole: 'designer' }, false, 'user'], [{}, true, 'user'], [{}, false, 'admin']] as const) {
    const { docs, deps, deleted } = fixture(claims, team, role);
    await assert.rejects(closeCustomerAccount(deps, recent, { confirmation: 'EXCLUIR' }, now), { status: 403 });
    assert.equal(docs.has('users/alice'), true);
    assert.deepEqual(deleted, []);
  }
  const { deps, deleted, docs } = fixture();
  await assert.rejects(closeCustomerAccount(deps, { ...recent, auth_time: (now-301_000)/1000 }, { confirmation: 'EXCLUIR' }, now), { status: 403 });
  await assert.rejects(closeCustomerAccount(deps, recent, { confirmation: 'EXCLUIR', uid: 'bob' }, now), { status: 422 });
  assert.deepEqual(deleted, []);
  assert.equal(docs.has('users/alice'), true);
});
test('auth deletion failure never reports success; retries are safe', async () => {
  const { deps, docs, deleted } = fixture();
  await assert.rejects(closeCustomerAccount({ ...deps, deleteAuth: async () => { throw new Error('unavailable'); } }, recent, { confirmation: 'EXCLUIR' }, now), { status: 503 });
  assert.ok(docs.has('_closedCustomerAccounts/alice'));
  await closeCustomerAccount(deps, recent, { confirmation: 'EXCLUIR' }, now);
  assert.deepEqual(deleted, ['alice']);
});
