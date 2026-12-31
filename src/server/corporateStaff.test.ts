import test from 'node:test';
import assert from 'node:assert/strict';
import type { UserRecord } from 'firebase-admin/auth';
import { memoryFirestore } from '../../test/helpers/memoryFirestore.js';
import { activateCorporateStaff, cancelCorporateStaffInvite, cancelCorporateStaffInviteForEmail, corporateStaffActivationPending, corporateInviteId, corporateStaffOverview, finishCorporateStaff, parseCorporateStaffInput, provisionCorporateStaff, sendCorporateStaffInvitation, type CorporateStaffDeps } from './corporateStaff.js';
import { PurelymailError } from './purelymail.js';

const input = { localPart: 'ana', name: 'Ana Teste', role: 'designer', mailboxPassword: 'MailboxLong1!234' };
const email = 'ana@gblgrafica.com.br';
const recordPath = '_corporateStaffInvites/' + corporateInviteId(email);
function fixture() {
  const { db, docs } = memoryFirestore();
  const accounts = new Map<string, UserRecord>();
  const calls = { mail: 0, auth: 0, invite: 0, grants: [] as string[] };
  const missing = () => Object.assign(new Error('missing'), { code: 'auth/user-not-found' });
  const deps: CorporateStaffDeps = {
    db, domain: 'gblgrafica.com.br',
    auth: {
      async getUser(uid: string) { const account = accounts.get(uid); if (!account) throw missing(); return account; },
      async getUserByEmail(target: string) { const account = [...accounts.values()].find(u => u.email === target); if (!account) throw missing(); return account; },
      async createUser(properties) {
        calls.auth++;
        assert.equal(properties.emailVerified, false);
        assert.notEqual(properties.password, input.mailboxPassword);
        const account = { uid: properties.uid, email: properties.email, emailVerified: false, disabled: false } as UserRecord;
        accounts.set(account.uid, account); return account;
      },
      async generatePasswordResetLink() { return 'https://example.invalid/action'; },
    },
    async createMailbox(localPart, password) { calls.mail++; assert.equal(localPart, input.localPart); assert.equal(password, input.mailboxPassword); },
    async verifyMailbox(target) { assert.equal(target, email); },
    async listMailboxes() { return []; },
    async validateDomain() {},
    async checkRole(role) { if (!['designer','administrator','none'].includes(role)) throw new Error('role unavailable'); },
    async creatorStillAdmin() { return true; },
    async hasExistingAccess() { return false; },
    async grantRole(uid, role) { calls.grants.push(uid + ':' + role); },
    async sendInvitation(target) { assert.equal(target, email); calls.invite++; return true; },
  };
  const identity = (verified = true) => {
    const uid = String(docs.get(recordPath)?.uid);
    const account = accounts.get(uid)!;
    accounts.set(uid, { ...account, emailVerified: verified } as UserRecord);
    return { uid, email, email_verified: verified };
  };
  return { deps, docs, calls, accounts, identity };
}
test('corporate input refuses other domains, aliases, invalid role and weak password', () => {
  for (const change of [{ localPart: 'ana@evil.com' }, { localPart: 'ana+alias' }, { localPart: '../ana' }, { role: 'root' }, { mailboxPassword: 'weak' }, { name: ' ' }, { name: '123' }, { name: 'Ana\nSilva' }, { domain: 'another.com' }]) assert.throws(() => parseCorporateStaffInput({ ...input, ...change }));
  assert.equal(parseCorporateStaffInput(input).localPart, 'ana');
  const manual = 'SenhaManual1#Teste';
  assert.deepEqual(parseCorporateStaffInput({ ...input, name: ' Eduardo ', mailboxPassword: manual }),
    { ...input, name: 'Eduardo', mailboxPassword: manual });
  assert.equal(parseCorporateStaffInput({ ...input, name: 'Érica' }).name, 'Érica');
});
test('creates mailbox and unverified Firebase user once, never persists credentials, then grants only to verified reserved UID', async () => {
  const { deps, docs, calls, identity } = fixture();
  const result = await provisionCorporateStaff(deps, 'creator', input);
  assert.equal(result.stage, 'awaiting-activation'); assert.equal(result.invitation, 'accepted');
  assert.equal(calls.mail, 1); assert.equal(calls.auth, 1); assert.equal(calls.grants.length, 0);
  assert.ok(!JSON.stringify([...docs]).includes(input.mailboxPassword));
  assert.ok(!JSON.stringify(result).includes(input.mailboxPassword));
  await assert.rejects(provisionCorporateStaff(deps, 'creator', input));
  assert.equal(await activateCorporateStaff(deps, identity(false)), false);
  assert.equal(await activateCorporateStaff(deps, { ...identity(), uid: 'other' }), false);
  assert.equal(await corporateStaffActivationPending(deps.db, identity()), true);
  assert.equal(await activateCorporateStaff(deps, identity()), true);
  assert.equal(calls.grants.length, 1);
  assert.equal(await activateCorporateStaff(deps, identity()), false);
  assert.equal((await corporateStaffOverview(deps.db)).invites.length, 0);
});
test('existing Firebase email is never adopted and invalid role has no mailbox side effects', async () => {
  const { deps, calls, accounts } = fixture();
  accounts.set('existing', { uid: 'existing', email, emailVerified: true } as UserRecord);
  await assert.rejects(provisionCorporateStaff(deps, 'creator', input));
  await assert.rejects(provisionCorporateStaff(deps, 'creator', { ...input, role: 'deleted-role' }));
  assert.equal(calls.mail, 0);
});
test('provider rejection is retryable but ambiguous creation is never retried automatically', async () => {
  const { deps, docs, calls } = fixture();
  deps.createMailbox = async () => { throw new PurelymailError(false); };
  await assert.rejects(provisionCorporateStaff(deps, 'creator', input));
  assert.equal(docs.has(recordPath), false);
  deps.createMailbox = async () => { throw new PurelymailError(true); };
  await assert.rejects(provisionCorporateStaff(deps, 'creator', input));
  assert.equal(docs.get(recordPath)?.stage, 'mailbox-uncertain');
  await assert.rejects(finishCorporateStaff(deps, corporateInviteId(email)));
  await assert.rejects(provisionCorporateStaff(deps, 'creator', input));
  assert.equal(calls.auth, 0);
});
test('Firebase outage and failed delivery preserve the mailbox and support a retry without duplicating it', async () => {
  const { deps, docs, calls } = fixture();
  const createUser = deps.auth.createUser;
  deps.auth.createUser = async () => { throw new Error('outage'); };
  await assert.rejects(provisionCorporateStaff(deps, 'creator', input));
  assert.equal(docs.get(recordPath)?.stage, 'mailbox-ready');
  deps.auth.createUser = createUser;
  deps.sendInvitation = async () => false;
  assert.equal((await finishCorporateStaff(deps, corporateInviteId(email))).invitation, 'pending');
  deps.sendInvitation = async () => true;
  assert.equal((await finishCorporateStaff(deps, corporateInviteId(email))).invitation, 'accepted');
  assert.equal(calls.mail, 1); assert.equal(calls.auth, 1); assert.equal(calls.grants.length, 0);
});
test('cancel, manual update, revocation, disabled creator and unverified Auth account prevent automatic granting', async () => {
  for (const scenario of ['cancel', 'manual', 'revoked', 'creator', 'unverified']) {
    const { deps, calls, docs, identity } = fixture();
    const invite = await provisionCorporateStaff(deps, 'creator', input);
    let user = identity();
    if (scenario === 'cancel') await cancelCorporateStaffInvite(deps.db, invite.id);
    if (scenario === 'manual') await cancelCorporateStaffInviteForEmail(deps.db, email);
    if (scenario === 'revoked') deps.hasExistingAccess = async () => true;
    if (scenario === 'creator') deps.creatorStillAdmin = async () => false;
    if (scenario === 'unverified') { identity(false); user = { ...user, email_verified: true }; }
    assert.equal(await activateCorporateStaff(deps, user), false);
    assert.equal(calls.grants.length, 0);
    assert.equal(docs.get(recordPath)?.stage, scenario === 'unverified' ? 'awaiting-activation' : 'cancelled');
  }
});

test('positive create reply is not enough; getUser must confirm before Firebase creation', async () => {
  const { deps, docs, calls } = fixture();
  deps.verifyMailbox = async () => { throw new PurelymailError(true); };
  await assert.rejects(provisionCorporateStaff(deps, 'creator', input), /consulta da caixa/);
  assert.equal(docs.get(recordPath)?.stage, 'mailbox-ready');
  assert.equal(calls.auth, 0);
  deps.verifyMailbox = async () => {};
  assert.equal((await finishCorporateStaff(deps, corporateInviteId(email))).stage, 'awaiting-activation');
  assert.equal(calls.mail, 1); assert.equal(calls.auth, 1);
});
test('manual resubmission of an ambiguous attempt requires complete provider list proving absence', async () => {
  const { deps, calls } = fixture();
  const create = deps.createMailbox;
  deps.createMailbox = async () => { throw new PurelymailError(true); };
  await assert.rejects(provisionCorporateStaff(deps, 'creator', input));
  deps.createMailbox = create;
  deps.listMailboxes = async () => [email];
  await assert.rejects(provisionCorporateStaff(deps, 'creator', input), /já existe no Purelymail/);
  deps.listMailboxes = async () => Array.from({length: 1000}, (_, n) => n + '@another.example');
  await assert.rejects(provisionCorporateStaff(deps, 'creator', input), /limite de 1000/);
  assert.equal(calls.mail, 0);
  deps.listMailboxes = async () => [];
  assert.equal((await provisionCorporateStaff(deps, 'creator', input)).stage, 'awaiting-activation');
  assert.equal(calls.mail, 1);
});

test('a single name and typed mailbox password reach the provider unchanged; credentials are not persisted', async () => {
  const { deps, docs } = fixture();
  const password = 'SenhaManual1#Teste';
  deps.createMailbox = async (localPart, received) => {
    assert.equal(localPart, input.localPart); assert.equal(received, password);
  };
  const result = await provisionCorporateStaff(deps, 'creator', { ...input, name: 'Eduardo', mailboxPassword: password });
  assert.equal(result.name, 'Eduardo');
  assert.ok(!JSON.stringify([...docs]).includes(password));
  assert.ok(!JSON.stringify(result).includes(password));
});

test('corporate invitation reuses the GB email banner and sends only a first-party activation URL with the opaque code', async () => {
  const keys = ['APP_URL', 'RESEND_API_KEY', 'STAFF_EMAIL_FROM', 'EMAIL_REPLY_TO', 'EMAIL_BANNER_URL', 'RESEND_USE_HOSTED_TEMPLATES'] as const;
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  Object.assign(process.env, { APP_URL: 'https://loja.example.test/', RESEND_API_KEY: 'fictional-token', STAFF_EMAIL_FROM: 'not-reply@example.test', EMAIL_REPLY_TO: 'suporte@example.test', EMAIL_BANNER_URL: '', RESEND_USE_HOSTED_TEMPLATES: 'true' });
  try {
    const { deps } = fixture();
    const code = 'fixture-code_123';
    deps.auth.generatePasswordResetLink = async recipient => {
      assert.equal(recipient, email);
      return 'https://project.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=' + code + '&apiKey=fixture-api-key&continueUrl=https%3A%2F%2Fevil.example.test';
    };
    let calls = 0;
    const accepted = await sendCorporateStaffInvitation(deps.auth, email, async (url, options) => {
      calls++;
      assert.equal(url, 'https://api.resend.com/emails');
      const body = JSON.parse(String(options?.body));
      assert.deepEqual(body.to, [email]);
      assert.equal(body.from, 'not-reply@example.test');
      assert.equal(body.reply_to, 'suporte@example.test');
      const href = new URL('https://loja.example.test/ativar-conta#mode=resetPassword&oobCode=' + code);
      assert.ok(body.text.includes(href.href));
      assert.ok(body.html.includes(href.href.replace('&', '&amp;')));
      assert.match(body.html, /https:\/\/loja\.example\.test\/email\/gb-grafica-banner\.png/);
      assert.match(body.html, /Definir minha senha/);
      assert.match(body.html, /Precisa de ajuda/);
      assert.equal(body.template, undefined);
      assert.ok(!JSON.stringify(body).includes('firebaseapp.com'));
      assert.ok(!JSON.stringify(body).includes('fixture-api-key'));
      assert.ok(!JSON.stringify(body).includes('evil.example.test'));
      assert.ok(!body.html.match(/mso-hide:all[^>]*>[^<]*fixture-code/));
      return Response.json({ id: 'fictional-message' });
    });
    assert.equal(accepted, true);
    assert.equal(calls, 1);
    for (const invalid of ['https://project.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=abc', 'https://project.firebaseapp.com/__/auth/action?mode=resetPassword', 'https://project.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=abc&oobCode=def', 'javascript:alert(1)']) {
      deps.auth.generatePasswordResetLink = async () => invalid;
      assert.equal(await sendCorporateStaffInvitation(deps.auth, email, async () => { throw new Error('Invalid action must not be emailed'); }), false);
    }
  } finally {
    for (const key of keys) previous[key] === undefined ? delete process.env[key] : process.env[key] = previous[key];
  }
});
