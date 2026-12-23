import test from 'node:test';
import assert from 'node:assert/strict';
import type { UserRecord } from 'firebase-admin/auth';
import { memoryFirestore } from '../../test/helpers/memoryFirestore.js';
import { cancelCorporateStaffDeletion, scheduleCorporateStaffDeletion, processCorporateStaffDeletion, processDueCorporateStaffDeletions, pendingCorporateStaffDeletion, type CorporateDeletionDeps } from './corporateStaffDeletion.js';
import { corporateInviteId } from './corporateStaff.js';

const start = Date.parse('2026-12-23T12:00:00Z');
const due = start + 30 * 86_400_000;
const uid = 'corp-abcd', email = 'ana@gblgrafica.com.br', path = '_corporateStaffDeletions/' + uid;
function fixture() {
  const initial: Array<[string, Record<string, unknown>]> = [['users/' + uid,{ role: 'user' }], ['_staffProfiles/' + uid,{ name: 'Ana' }], ['_staffAccess/' + uid,{ enabled: true }], ['_corporateStaffInvites/' + corporateInviteId(email),{ uid }], ['orders/keep',{ uid }]];
  const { db, docs } = memoryFirestore(initial);
  const mirror = memoryFirestore([['_staffAccess/' + uid, { enabled: true }]]);
  let current: UserRecord | null = { uid, email, emailVerified: true, disabled: false, displayName: 'Ana Teste' } as UserRecord;
  let users = [email];
  let granted = true;
  const calls = { revoked: 0, mailboxDeleted: 0, authDeleted: 0 };
  const notFound = () => Object.assign(new Error('missing'), { code: 'auth/user-not-found' });
  const deps: CorporateDeletionDeps = {
    db, mirrors: [mirror.db],
    auth: {
      async getUser(target) { if (!current || target !== uid) throw notFound(); return current; },
      async getUserByEmail(target) { if (!current || target !== current.email) throw notFound(); return current; },
      async updateUser(target, fields) { if (!current || target !== uid) throw notFound(); current = { ...current, ...fields } as UserRecord; return current; },
      async revokeRefreshTokens() {},
      async deleteUser(target) { assert.equal(target, uid); calls.authDeleted++; current = null; },
    },
    async protectedAdmin() { return false; }, async isStaff() { return granted; }, async hasAccess() { return granted; },
    async revoke() { calls.revoked++; granted = false; },
    async checkDomain() {}, async listMailboxes() { return users; },
    async deleteMailbox(address) { assert.equal(address, email); calls.mailboxDeleted++; users = []; },
  };
  return { deps, docs, mirror: mirror.docs, calls, user: () => current };
}

test('revokes access and disables login now, deletes mailbox and all account links only after 30 days', async () => {
  const { deps, docs, mirror, calls, user } = fixture();
  const scheduled = await scheduleCorporateStaffDeletion(deps, uid, 'actor', start);
  assert.equal(scheduled.deleteAt, new Date(due).toISOString());
  assert.equal(user()?.disabled, true);
  assert.deepEqual(calls, { revoked: 1, mailboxDeleted: 0, authDeleted: 0 });
  assert.equal(await pendingCorporateStaffDeletion(deps.db, uid), true);
  assert.equal(await processCorporateStaffDeletion(deps, uid, due - 1), false);
  assert.equal(await processCorporateStaffDeletion(deps, uid, due), true);
  assert.equal(calls.mailboxDeleted, 1); assert.equal(calls.authDeleted, 1);
  assert.equal(user(), null);
  assert.ok(docs.has('_closedCustomerAccounts/' + uid)); assert.ok(docs.has('orders/keep'));
  assert.ok(!docs.has('_staffProfiles/' + uid)); assert.ok(!docs.has('users/' + uid)); assert.ok(!docs.has('_corporateStaffInvites/' + corporateInviteId(email)));
  assert.ok(!mirror.has('_staffAccess/' + uid)); assert.equal(docs.get(path)?.stage, 'done');
  assert.equal(await processCorporateStaffDeletion(deps, uid, due + 1), false);
});
test('cancel within grace preserves mailbox and Auth; does not grant a role', async () => {
  const { deps, calls, user } = fixture();
  await scheduleCorporateStaffDeletion(deps, uid, 'actor', start);
  await cancelCorporateStaffDeletion(deps, uid, due - 1);
  assert.equal(user()?.disabled, false);
  assert.equal(await deps.hasAccess(uid), false);
  assert.equal(await processCorporateStaffDeletion(deps, uid, due + 1), false);
  assert.equal(calls.mailboxDeleted, 0); assert.equal(calls.authDeleted, 0);
});
test('protected administrators, reactivated accounts and expired cancellation are blocked', async () => {
  const { deps, calls } = fixture();
  deps.protectedAdmin = async () => true;
  await assert.rejects(scheduleCorporateStaffDeletion(deps, uid, 'actor', start));
  assert.equal(calls.revoked, 0);
  deps.protectedAdmin = async () => false;
  await scheduleCorporateStaffDeletion(deps, uid, 'actor', start);
  await assert.rejects(cancelCorporateStaffDeletion(deps, uid, due));
  await deps.auth.updateUser(uid, { disabled: false });
  const result = await processDueCorporateStaffDeletions(deps, due);
  assert.equal(result.failed, 1); assert.equal(calls.mailboxDeleted, 0); assert.equal(calls.authDeleted, 0);
});
test('provider failure preserves Firebase, while later Auth failure retries without deleting mailbox twice', async () => {
  const { deps, calls, docs } = fixture();
  await scheduleCorporateStaffDeletion(deps, uid, 'actor', start);
  const remove = deps.deleteMailbox;
  deps.deleteMailbox = async () => { throw new Error('provider unavailable'); };
  assert.equal((await processDueCorporateStaffDeletions(deps, due)).failed, 1);
  assert.ok(docs.has('users/' + uid));
  deps.deleteMailbox = remove;
  const deleteAuth = deps.auth.deleteUser;
  deps.auth.deleteUser = async () => { throw new Error('Auth unavailable'); };
  assert.equal((await processDueCorporateStaffDeletions(deps, due)).failed, 1);
  assert.equal(calls.mailboxDeleted, 1);
  deps.auth.deleteUser = deleteAuth;
  assert.equal((await processDueCorporateStaffDeletions(deps, due)).completed, 1);
  assert.equal(calls.mailboxDeleted, 1); assert.equal(calls.authDeleted, 1);
});
