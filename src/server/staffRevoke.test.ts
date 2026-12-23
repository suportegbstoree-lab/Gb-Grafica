import assert from 'node:assert/strict';
import test from 'node:test';
import { type AdminAccessBackend } from './adminAccess.js';
import { revokeStaffAccess } from './staffAccess.js';
import { type StaffAccessRecord, type StaffRoleRecord, staffPermissions } from '../lib/staffAccess.js';
import { type AdminAccessRecord } from '../lib/adminAccess.js';

function fixture(roleId = 'designer') {
  const account = { uid: 'employee', email: 'employee@example.test', disabled: false, emailVerified: true, customClaims: {
    admin: false, staffRole: roleId, gbStaffEpoch: 'a'.repeat(32), unrelated: 'preserved',
  } as Record<string, unknown> };
  const profile = { role: 'user', name: 'Funcionário', email: account.email };
  const initial: StaffAccessRecord = { schemaVersion: 1, enabled: true, epoch: 'a'.repeat(32), roleId, updatedAt: '', updatedBy: 'admin' };
  const staff = [new Map([['employee', { ...initial }], ['other', { ...initial }]]), new Map([['employee', { ...initial }], ['other', { ...initial }]])];
  const root = [new Map<string, AdminAccessRecord>(), new Map<string, AdminAccessRecord>()];
  const policy: StaffRoleRecord = { schemaVersion: 1, enabled: true, revision: 'b'.repeat(32), permissions: ['products.images'], updatedAt: '', updatedBy: 'admin' };
  const events: string[] = [];
  let failedMirror = -1;
  const backend: AdminAccessBackend = {
    stores: root.map((data, index) => ({ name: index ? '(default)' : 'named', read: async uid => data.get(uid) ?? null,
      async write(uid, value) { data.set(uid, { ...value }); events.push('root:' + index); },
    })),
    async getAccount(uid) { assert.equal(uid, account.uid); return structuredClone(account); },
    async getProfileRole(uid) { assert.equal(uid, account.uid); return profile.role; },
    async closeStaffAccess(uid) {
      let failed = false;
      for (const [index, data] of staff.entries()) {
        if (index === failedMirror) { failed = true; continue; }
        data.set(uid, { ...data.get(uid)!, enabled: false, epoch: 'c'.repeat(32) }); events.push('staff:' + index);
      }
      if (failed) throw new Error('Mirror unavailable');
    },
    async setProfile(uid, email, role) { assert.equal(uid, account.uid); assert.equal(email, ''); profile.role = role; events.push('profile'); },
    async setClaims(uid, claims) { assert.equal(uid, account.uid); account.customClaims = { ...claims }; events.push('claims'); },
    async revokeSessions(uid) { assert.equal(uid, account.uid); events.push('sessions'); },
  };
  return { account, profile, staff, root, policy, backend, events, failMirror: (index: number) => { failedMirror = index; } };
}

test('generic staff revocation closes stale tokens for default and custom roles while preserving customers, policies and other employees', async () => {
  for (const role of ['designer', 'product-manager', 'custom-checkout']) {
    const f = fixture(role), stale = { ...f.account.customClaims }, profile = { ...f.profile }, policy = structuredClone(f.policy);
    const others = f.staff.map(data => structuredClone(data.get('other')));
    assert.deepEqual(staffPermissions(f.staff[0].get('employee'), f.policy, stale), ['products.images']);
    await revokeStaffAccess(f.backend, 'employee');
    for (const [index, data] of f.staff.entries()) {
      assert.equal(data.get('employee')?.enabled, false);
      assert.deepEqual(staffPermissions(data.get('employee'), f.policy, stale), []);
      assert.deepEqual(data.get('other'), others[index]);
    }
    assert.ok(f.root.every(data => data.get('employee')?.enabled === false));
    assert.deepEqual(f.account.customClaims, { admin: false, unrelated: 'preserved' });
    assert.deepEqual(f.profile, profile); assert.deepEqual(f.policy, policy);
    assert.equal(f.account.disabled, false); assert.equal(f.events.at(-1), 'sessions');
    await revokeStaffAccess(f.backend, 'employee');
    assert.ok(f.staff.every(data => data.get('employee')?.enabled === false), 'repeating revocation never restores the role');
  }
});

test('staff revocation dry-run reads the account without altering any registry, claim, profile or session', async () => {
  const f = fixture(), before = structuredClone([f.account, f.profile, f.staff, f.root, f.policy]);
  await revokeStaffAccess(f.backend, 'employee', { dryRun: true });
  assert.deepEqual([f.account, f.profile, f.staff, f.root, f.policy], before); assert.deepEqual(f.events, []);
});

test('administrative claim or legacy profile requires admin:set in both normal and dry-run modes', async () => {
  for (const adminClaim of [true, false]) for (const dryRun of [true, false]) {
    const f = fixture();
    if (adminClaim) f.account.customClaims.admin = true;
    else f.profile.role = 'admin';
    const before = structuredClone([f.account, f.profile, f.staff, f.root]);
    await assert.rejects(() => revokeStaffAccess(f.backend, 'employee', { dryRun }), /admin:set/);
    assert.deepEqual([f.account, f.profile, f.staff, f.root], before); assert.deepEqual(f.events, []);
  }
});

test('a staff mirror failure is not reported as success; claims and sessions are still revoked and a retry completes closure', async () => {
  const f = fixture(), stale = { ...f.account.customClaims };
  f.failMirror(1);
  await assert.rejects(() => revokeStaffAccess(f.backend, 'employee'), /incomplete.*staff-registry/);
  assert.deepEqual(f.account.customClaims, { admin: false, unrelated: 'preserved' });
  assert.equal(f.events.at(-1), 'sessions');
  assert.deepEqual(staffPermissions(f.staff[0].get('employee'), f.policy, stale), []);
  f.failMirror(-1); await revokeStaffAccess(f.backend, 'employee');
  assert.ok(f.staff.every(data => data.get('employee')?.enabled === false));
});

test('read failures and a backend without staff closure cannot trigger a partial unintended mutation', async () => {
  for (const failure of ['account', 'profile', 'unsupported']) {
    const f = fixture();
    if (failure === 'account') f.backend.getAccount = async () => { throw new Error('Auth unavailable'); };
    else if (failure === 'profile') f.backend.getProfileRole = async () => { throw new Error('Firestore unavailable'); };
    else f.backend.closeStaffAccess = undefined;
    await assert.rejects(() => revokeStaffAccess(f.backend, 'employee'));
    assert.deepEqual(f.events, []);
  }
});
