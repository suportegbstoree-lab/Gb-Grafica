import assert from 'node:assert/strict';
import test, { before, beforeEach, after, mock } from 'node:test';
import { createServer, type Server } from 'node:http';
import { initializeApp, deleteApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken, type UserRecord } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import axios from 'axios';
import app from './app';
import { unsubscribeToken } from './emailPreferences';
import { DEFAULT_ROLE_PERMISSIONS } from '../lib/staffAccess';

const env = { NODE_ENV: 'production', APP_URL: 'https://loja.example.test', LOG_LEVEL: 'silent', FIREBASE_APP_CHECK_MODE: 'off', FIREBASE_FIRESTORE_DATABASE_ID: '(default)', FIREBASE_STORAGE_BUCKET: 'demo-staff.firebasestorage.app', RESEND_API_KEY: '', STAFF_EMAIL_FROM: '' };
const old = new Map(Object.keys(env).map(key => [key, process.env[key]]));
const request = globalThis.fetch;
const docs = new Map<string, Record<string, unknown>>(), accounts = new Map<string, { uid: string; email: string; disabled: boolean; emailVerified: boolean; customClaims: Record<string, unknown> }>();
const tokens = new Map<string, Record<string, unknown>>();
let firebase: App, server: Server, origin = '', count = 0, actor = '', employee = '';
let transactionTail = Promise.resolve<unknown>(undefined);
function reference(path: string) {
  return { path, id: path.split('/').at(-1)!, collection: (name: string) => collection(`${path}/${name}`), async get() { const data = docs.get(path); return { exists: Boolean(data), data: () => data }; },
    async set(value: Record<string, unknown>, options?: { merge?: boolean }) { docs.set(path, options?.merge ? { ...docs.get(path), ...value } : { ...value }); },
    async create(value: Record<string, unknown>) { if (docs.has(path)) throw new Error('exists'); docs.set(path, { ...value }); },
    async delete() { docs.delete(path); },
  };
}
type Ref = ReturnType<typeof reference>;
const transaction = {
  create(ref: Ref, data: Record<string, unknown>) { if (docs.has(ref.path)) throw new Error('exists'); docs.set(ref.path, data); },
  get: (ref: Ref) => ref.get(), set(ref: Ref, data: Record<string, unknown>) { docs.set(ref.path, data); },
  update(ref: Ref, data: Record<string, unknown>) { docs.set(ref.path, { ...docs.get(ref.path), ...data }); }, delete(ref: Ref) { docs.delete(ref.path); },
};
function collection(name: string) {
  let limit = 1000, cursor = '';
  const filters: Array<[string, unknown]> = [];
  const query = { doc: (id: string) => reference(`${name}/${id}`), limit(value: number) { limit = value; return query; }, orderBy() { return query; },
    startAfter(doc: { id: string }) { cursor = `${name}/${doc.id}`; return query; },
    where(field: string, _operator: string, value: unknown) { filters.push([field, value]); return query; },
    async get() { const entries = [...docs].filter(([path, data]) => path > cursor && path.startsWith(`${name}/`) && path.split('/').length === 2 && filters.every(([field, value]) => data[field] === value)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).slice(0, limit); return { size: entries.length, docs: entries.map(([path, data]) => ({ id: path.split('/')[1], ref: reference(path), data: () => data })) }; },
  };
  return query;
}
before(async () => {
  Object.assign(process.env, env); firebase = initializeApp({ projectId: 'demo-staff' }, 'staff-http');
  const auth = getAuth(firebase), db = getFirestore(firebase);
  mock.method(auth, 'verifyIdToken', async (token: string, revoked?: boolean) => { assert.equal(revoked, true); const claims = tokens.get(token); if (!claims) throw Object.assign(new Error('bad token'), { code: 'auth/invalid-id-token' }); return claims as DecodedIdToken; });
  mock.method(auth, 'getUser', async (uid: string) => { const value = accounts.get(uid); if (!value) throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' }); return structuredClone(value) as unknown as UserRecord; });
  mock.method(auth, 'getUserByEmail', async (email: string) => { const value = [...accounts.values()].find(account => account.email === email); if (!value) throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' }); return structuredClone(value) as unknown as UserRecord; });
  mock.method(auth, 'getUsers', async (ids: Array<{ uid: string }>) => { assert.ok(ids.length <= 100); return { users: ids.map(id => accounts.get(id.uid)).filter(Boolean) as unknown as UserRecord[], notFound: [] }; });
  mock.method(auth, 'setCustomUserClaims', async (uid: string, claims: Record<string, unknown>) => { accounts.get(uid)!.customClaims = { ...claims }; });
  mock.method(auth, 'revokeRefreshTokens', async () => {});
  mock.method(db, 'collection', collection as unknown as typeof db.collection);
  mock.method(db, 'runTransaction', ((fn: (tx: typeof transaction) => Promise<unknown>) => {
    const next = transactionTail.then(() => fn(transaction)); transactionTail = next.catch(() => undefined); return next;
  }) as unknown as typeof db.runTransaction);
  mock.method(getStorage(firebase), 'bucket', (() => ({ file: () => ({ exists: async () => [true], getSignedUrl: async () => ['https://storage.example.test/model.png'] }) })) as unknown as ReturnType<typeof getStorage>['bucket']);
  server = createServer(app); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('address'); origin = `http://127.0.0.1:${address.port}`;
});
beforeEach(() => {
  count++; actor = `administrator${count}`; employee = `employee${count}`; docs.clear(); accounts.clear(); tokens.clear();
  accounts.set(actor, { uid: actor, email: `${actor}@example.test`, disabled: false, emailVerified: true, customClaims: { admin: true } });
  accounts.set(employee, { uid: employee, email: `${employee}@example.test`, disabled: false, emailVerified: true, customClaims: { unrelated: 'preserved' } });
  tokens.set('admin', { uid: actor, admin: true }); tokens.set('buyer', { uid: employee });
  docs.set(`_adminAccess/${actor}`, { schemaVersion: 1, enabled: true, epoch: 'legacy' });
  docs.set(`users/${actor}`, { uid: actor, email: `${actor}@example.test`, role: 'admin' });
  docs.set(`users/${employee}`, { uid: employee, email: `${employee}@example.test`, role: 'user' });
});
after(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); mock.restoreAll(); await deleteApp(firebase);
  for (const [key, value] of old) value === undefined ? delete process.env[key] : process.env[key] = value;
});
async function call(path: string, token = 'admin', body?: unknown) { return request(`${origin}/api${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); }
async function assign(role = 'designer') { return call('/admin/staff/assign', 'admin', { email: `${employee}@example.test`, role }); }

test('only full administrators can enumerate or assign staff access', async () => {
  assert.equal((await call('/admin/staff', 'buyer')).status, 403);
  assert.equal((await call('/admin/staff/assign', 'buyer', { email: `${employee}@example.test`, role: 'administrator' })).status, 403);
  assert.equal(docs.has(`_staffAccess/${employee}`), false);
  assert.equal((await call('/admin/staff', 'bad')).status, 401);
});
test('fiscal draft API keeps checkout data private without a fiscal role', async () => {
  const id = 'GB-FISCAL123';
  const route = '/admin/orders/' + id + '/nfe-draft';
  docs.set('orders/' + id, {
    userId: employee, paymentStatus: 'pago', metodoEntrega: 'retirada', totalCents: 1000,
    itens: [{ productId: 'product', nome: 'Produto', preco: '10.00', quantidade: 1 }],
  });
  docs.set('orders/' + id + '/fiscal/checkout', { payerCpf: '52998224725' });
  assert.equal((await call(route, 'buyer')).status, 403);
  assert.equal((await call(route, 'buyer', {})).status, 403);
  const response = await call(route);
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const { draft, revision } = await response.json();
  assert.equal(draft.recipientDocument, '52998224725');
  assert.equal((await call(route, 'admin', { draft, revision })).status, 200);
});
test('only a full administrator can manage fiscal defaults, including when a staff role has fiscal access', async () => {
  const epoch = 'e'.repeat(32);
  accounts.get(employee)!.customClaims = { staffRole: 'designer', gbStaffEpoch: epoch };
  tokens.set('fiscal', { uid: employee, ...accounts.get(employee)!.customClaims });
  docs.set('_staffAccess/' + employee, { schemaVersion: 1, enabled: true, roleId: 'designer', epoch });
  docs.set('_staffRoles/designer', { schemaVersion: 1, enabled: true, permissions: ['orders.read', 'fiscal.manage'], revision: epoch });
  const endpoint = '/admin/nfe-defaults';
  const orderId = 'GB-FISCAL123';
  docs.set('orders/' + orderId, {
    userId: employee, paymentStatus: 'pago', metodoEntrega: 'retirada', totalCents: 1000,
    itens: [{ productId: 'product', nome: 'Produto', preco: '10.00', quantidade: 1 }],
  });
  docs.set('orders/' + orderId + '/fiscal/checkout', { payerCpf: '52998224725' });
  const summaryEndpoint = '/admin/orders/nfe-summary';
  assert.equal((await call(summaryEndpoint, 'buyer', { ids: [orderId] })).status, 403);
  assert.equal((await call(summaryEndpoint, 'fiscal', { ids: ['../outro'] })).status, 422);
  const summary = await call(summaryEndpoint, 'fiscal', { ids: [orderId] });
  assert.equal(summary.status, 200, await summary.clone().text());
  assert.equal(summary.headers.get('cache-control'), 'private, no-store');
  const result = await summary.json();
  assert.equal(result[orderId].status, 'pending');
  assert.doesNotMatch(JSON.stringify(result), /52998224725|recipientDocument|draft|issuer:/);
  const defaults = { issuerState: 'SP', operation: 'Venda', intrastate: { cfop: '5102', icmsCode: '102' },
    interstate: { cfop: '6108', icmsCode: '102' } };
  assert.equal((await call(endpoint, 'buyer')).status, 403);
  assert.equal((await call(endpoint, 'fiscal', { defaults, revision: null })).status, 403);
  assert.equal((await call('/admin/nfe-postal-address', 'buyer', { cep: '01001000' })).status, 403);
  const invalid = await call('/admin/nfe-postal-address', 'fiscal', { cep: '123' });
  assert.equal(invalid.status, 422);
  const postalLookup = mock.method(axios, 'get', async (url: string) => {
    assert.equal(url, 'https://viacep.com.br/ws/01001000/json/');
    return { data: { uf: 'SP', localidade: 'São Paulo', logradouro: 'Praça da Sé', bairro: 'Sé', ibge: '3550308' } };
  });
  try {
    const postal = await call('/admin/nfe-postal-address', 'fiscal', { cep: '01001-000', cpf: '52998224725' });
    assert.equal(postal.status, 200, await postal.clone().text());
    assert.equal(postal.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await postal.json(), {
      cep: '01001000', estado: 'SP', cidade: 'São Paulo', cityCode: '3550308', rua: 'Praça da Sé', bairro: 'Sé',
    });
  } finally { postalLookup.mock.restore(); }
  const issuer = {
    legalName: 'GB Teste', cnpj: '11.222.333/0001-81', stateRegistration: '012.345.678-90', taxRegime: '1',
    address: { cep: '01001000', estado: 'SP', cidade: 'São Paulo', cityCode: '3550308', rua: 'Praça da Sé', numero: '1', bairro: 'Sé' },
  };
  assert.equal((await call(endpoint, 'fiscal', { defaults, issuer, revision: null })).status, 403);
  const response = await call(endpoint, 'admin', { defaults, issuer, revision: null });
  assert.equal(response.status, 200, await response.clone().text());
  const saved = await response.json();
  assert.deepEqual(saved.defaults, defaults);
  assert.equal(saved.issuer.cnpj, '11222333000181');
  assert.ok(saved.revision);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal((await call(endpoint, 'admin', { defaults, revision: null })).status, 409);
  assert.deepEqual(await (await call(endpoint)).json(), saved);
});

test('only full administrators can simulate NF-e and recover the saved attempt without real orders', async () => {
  const endpoint = '/admin/nfe-simulation';
  const savedEnv = process.env.NFE_ENV;
  try {
    process.env.NFE_ENV = 'disabled';
    const disabled = await call(endpoint);
    assert.equal(disabled.status, 200);
    assert.equal((await disabled.json()).enabled, false);
    assert.equal((await call(endpoint, 'admin', { action: 'review', revision: null })).status, 409);
    process.env.NFE_ENV = 'simulacao';
    assert.equal((await call(endpoint, 'buyer')).status, 403);
    const review = await call(endpoint, 'admin', { action: 'review', revision: null });
    assert.equal(review.status, 200, await review.clone().text());
    assert.equal(review.headers.get('cache-control'), 'private, no-store');
    const { status } = await review.json();
    const emit = await call(endpoint, 'admin', { action: 'emit', revision: status.revision, scenario: 'timeout' });
    assert.equal(emit.status, 504);
    const recovered = await (await call(endpoint)).json();
    assert.equal(recovered.status.phase, 'uncertain');
    const consult = await call(endpoint, 'admin', { action: 'consult', revision: recovered.status.revision });
    assert.equal(consult.status, 200, await consult.clone().text());
    const result = await consult.json();
    assert.equal(result.status.attemptId, recovered.status.attemptId);
    assert.equal(result.status.phase, 'authorized');
    assert.ok(![...docs.keys()].some(path => path.startsWith('orders/')));
  } finally {
    if (savedEnv === undefined) delete process.env.NFE_ENV;
    else process.env.NFE_ENV = savedEnv;
  }
});

test('assignment resolves a registered email, persists staff authorization and truthfully queues the email', async () => {
  const response = await assign(); assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const data = await response.json() as { notification: { status: string } }; assert.equal(data.notification.status, 'not_configured');
  assert.equal(accounts.get(employee)!.customClaims.unrelated, 'preserved');
  assert.equal(accounts.get(employee)!.customClaims.admin, false);
  assert.equal(docs.get(`_staffAccess/${employee}`)?.enabled, true);
  assert.equal(docs.get(`_adminAccess/${employee}`)?.enabled, false);
  assert.ok([...docs.keys()].some(path => path.startsWith('_staffNotifications/')));
  const overview = await call('/admin/staff'); assert.equal(overview.status, 200);
  const payload = await overview.json() as { members: Array<{ uid: string; role: string }> };
  assert.ok(payload.members.some(member => member.uid === employee && member.role === 'designer'));
});
test('unknown emails and arbitrary role identifiers cannot create accounts or permissions', async () => {
  assert.equal((await call('/admin/staff/assign', 'admin', { email: 'missing@example.test', role: 'designer' })).status, 404);
  // Avoid rate throttling a second mutation by using another full administrator.
  const second = `${actor}-second`; accounts.set(second, { ...accounts.get(actor)!, uid: second }); tokens.set('second', { uid: second, admin: true }); docs.set(`_adminAccess/${second}`, { schemaVersion: 1, enabled: true, epoch: 'legacy' });
  assert.equal((await call('/admin/staff/assign', 'second', { email: `${employee}@example.test`, role: 'owner' })).status, 422);
  assert.equal(accounts.size, 3); assert.equal(docs.has(`_staffAccess/${employee}`), false);
});
test('an administrator cannot remove their own function through the management endpoint', async () => {
  const response = await call('/admin/staff/assign', 'admin', { email: `${actor}@example.test`, role: 'none' });
  assert.equal(response.status, 403); assert.equal(accounts.get(actor)!.customClaims.admin, true);
});
test('another administrator also cannot demote an existing administrator', async () => {
  const second = `${actor}-protected-peer`;
  accounts.set(second, { ...accounts.get(actor)!, uid: second });
  tokens.set('protected-peer', { uid: second, admin: true });
  docs.set(`_adminAccess/${second}`, { schemaVersion: 1, enabled: true, epoch: 'legacy' });
  for (const role of ['none', 'designer', 'product-manager']) {
    const response = await call('/admin/staff/assign', 'protected-peer', { email: `${actor}@example.test`, role });
    assert.equal(response.status, 403);
    assert.equal(accounts.get(actor)!.customClaims.admin, true);
    assert.equal(docs.get(`_adminAccess/${actor}`)?.enabled, true);
    assert.equal(docs.has(`_staffAccess/${actor}`), false);
  }
});

test('panel grants an identical editable administrator; forged protection flags cannot create a protected grant', async () => {
  const response = await call('/admin/staff/assign', 'admin', { email: `${employee}@example.test`, role: 'administrator', protected: true });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const access = docs.get(`_adminAccess/${employee}`)!;
  assert.equal(access.protected, false); assert.equal(access.enabled, true);
  assert.equal(accounts.get(employee)!.customClaims.admin, true);
  assert.equal(accounts.get(employee)!.customClaims.gbAdminEpoch, access.epoch);
  tokens.set('editable-admin', { uid: employee, ...accounts.get(employee)!.customClaims });
  const overview = await (await call('/admin/staff')).json() as { members: Array<{ uid: string; role: string; canChangeRole: boolean }> };
  assert.deepEqual(overview.members.filter(member => member.role === 'administrator').map(member => member.uid).sort(), [actor, employee].sort());
  assert.equal(overview.members.find(member => member.uid === employee)?.canChangeRole, true);
  assert.equal(overview.members.find(member => member.uid === actor)?.canChangeRole, false);
  const self = await call('/admin/staff', 'editable-admin'); assert.equal(self.status, 200);
  assert.equal((await self.json()).members.find(member => member.uid === employee).canChangeRole, false);
  assert.equal((await call('/admin/staff/roles/new-design', 'editable-admin', { name: 'Design', permissions: ['products.images'], expectedRevision: null })).status, 200);
  assert.equal((await call('/admin/staff/assign', 'editable-admin', { email: `${employee}@example.test`, role: 'none' })).status, 422);
});

test('editable administrators cannot demote or remove protected administrators, including legacy records, through direct API requests', async () => {
  assert.equal((await assign('administrator')).status, 200);
  tokens.set('editable-admin', { uid: employee, ...accounts.get(employee)!.customClaims });
  const before = structuredClone([accounts.get(actor), docs.get(`_adminAccess/${actor}`), docs.get(`users/${actor}`)]);
  for (const role of ['designer', 'none']) assert.equal((await call('/admin/staff/assign', 'editable-admin', { email: `${actor}@example.test`, role, protected: false })).status, 403);
  assert.equal((await call(`/admin/staff/members/${actor}/delete`, 'editable-admin', {})).status, 403);
  const unchanged = await call('/admin/staff/assign', 'editable-admin', { email: `${actor}@example.test`, role: 'administrator', protected: false });
  assert.equal(unchanged.status, 200); assert.equal((await unchanged.json()).changed, false);
  assert.deepEqual([accounts.get(actor), docs.get(`_adminAccess/${actor}`), docs.get(`users/${actor}`)], before);
  assert.equal((await call('/admin/staff')).status, 200);
});

test('another administrator can demote, regrant and remove an editable administrator; old tokens immediately lose API access', async () => {
  assert.equal((await assign('administrator')).status, 200);
  tokens.set('old-editable', { uid: employee, ...accounts.get(employee)!.customClaims });
  assert.equal((await call('/admin/staff', 'old-editable')).status, 200);
  assert.equal((await assign('designer')).status, 200);
  assert.equal(accounts.get(employee)!.customClaims.admin, false);
  assert.equal((await call('/admin/staff', 'old-editable')).status, 403);
  assert.equal((await assign('administrator')).status, 200);
  assert.equal(docs.get(`_adminAccess/${employee}`)?.protected, false);
  assert.equal((await call('/admin/staff', 'old-editable')).status, 403);
  tokens.set('new-editable', { uid: employee, ...accounts.get(employee)!.customClaims });
  assert.equal((await call('/admin/staff', 'new-editable')).status, 200);
  assert.equal((await call(`/admin/staff/members/${employee}/delete`, 'admin', {})).status, 200);
  assert.equal((await call('/admin/staff', 'new-editable')).status, 403);
  assert.equal(accounts.get(employee)!.disabled, false);
  assert.equal(docs.get(`_staffAccess/${employee}`)?.removed, true);
  assert.ok(!(await (await call('/admin/staff')).json()).members.some(member => member.uid === employee));
});

test('an editable administrator can manage another editable administrator', async () => {
  assert.equal((await assign('administrator')).status, 200);
  const peer = `${actor}-editable-peer`, epoch = 'b'.repeat(32);
  accounts.set(peer, { uid: peer, email: `${peer}@example.test`, disabled: false, emailVerified: true, customClaims: { admin: true, gbAdminEpoch: epoch } });
  docs.set(`_adminAccess/${peer}`, { schemaVersion: 1, enabled: true, epoch, protected: false });
  tokens.set('editable-peer', { uid: peer, admin: true, gbAdminEpoch: epoch });
  assert.equal((await call('/admin/staff/assign', 'editable-peer', { email: `${employee}@example.test`, role: 'none' })).status, 200);
  assert.equal(accounts.get(employee)!.customClaims.admin, false);
  assert.equal((await call('/admin/staff', 'editable-peer')).status, 200);
});

test('an active protected registry stays protected while Auth claims are inconsistent', async () => {
  docs.set(`_adminAccess/${employee}`, { schemaVersion: 1, enabled: true, epoch: 'a'.repeat(32), protected: true });
  assert.equal((await assign('designer')).status, 403);
  assert.equal(docs.get(`_adminAccess/${employee}`)?.enabled, true);
  assert.equal(docs.has(`_staffAccess/${employee}`), false);
});
test('a customer cannot obtain original order artwork even when the order is theirs', async () => {
  docs.set('orders/GB-PRIVATEPDF', { userId: employee, itens: [{ id: 'item', arquivoPath: `artworks/${employee}/orders/GB-PRIVATEPDF/item/${'a'.repeat(32)}.pdf` }] });
  assert.equal((await call('/orders/GB-PRIVATEPDF/artwork/item', 'buyer')).status, 403);
  assert.equal((await call('/admin/orders/GB-PRIVATEPDF/back-pdf/item', 'buyer')).status, 403);
  assert.equal((await call('/admin/operations/production', 'buyer')).status, 403);
});
test('a designer can access order artwork but cannot use admin endpoints or production transitions', async () => {
  const response = await assign(); assert.equal(response.status, 200);
  tokens.set('designer', { uid: employee, ...accounts.get(employee)!.customClaims });
  const order = `GB-ORDER${count}`, item = 'item'; docs.set(`orders/${order}`, { userId: 'customer', itens: [{ id: item, modeloPath: `artworks/customer/orders/${order}/item/${'a'.repeat(32)}.png` }] });
  assert.equal((await call(`/orders/${order}/model/${item}`, 'designer')).status, 200);
  assert.equal((await call('/admin/staff', 'designer')).status, 403);
  assert.equal((await call(`/admin/orders/${order}/fulfillment`, 'designer', { fulfillmentStatus: 'em_producao' })).status, 403);
  assert.equal((await call(`/admin/orders/${order}/production-label`, 'designer', { requestId: '1'.repeat(32) })).status, 403);
  assert.equal((await call(`/admin/orders/${order}/tracking/refresh`, 'designer', {})).status, 403);
  assert.equal((await call('/admin/ai/suggestions', 'designer', { action: 'generate', title: 'Arte' })).status, 403);
});
test('permission edits revoke artwork access for an already issued staff token', async () => {
  assert.equal((await assign()).status, 200); tokens.set('designer', { uid: employee, ...accounts.get(employee)!.customClaims });
  const before = docs.get('_staffRoles/designer')!;
  const response = await call('/admin/staff/roles/designer', 'admin', { permissions: ['products.images'], expectedRevision: before.revision });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const order = `GB-ORDER${count}`, item = 'item'; docs.set(`orders/${order}`, { userId: 'customer', itens: [{ id: item, modeloPath: `artworks/customer/orders/${order}/item/${'a'.repeat(32)}.png` }] });
  assert.equal((await call(`/orders/${order}/model/${item}`, 'designer')).status, 403);
});
test('revoking through the existing admin CLI backend also closes staff authorization', async () => {
  assert.equal((await assign()).status, 200);
  const stale = { uid: employee, ...accounts.get(employee)!.customClaims }; tokens.set('stale', stale);
  // The public endpoint deliberately uses the same revokeAdminAccess backend as admin:set --revoke.
  const second = `${actor}-second`; accounts.set(second, { ...accounts.get(actor)!, uid: second }); tokens.set('second', { uid: second, admin: true }); docs.set(`_adminAccess/${second}`, { schemaVersion: 1, enabled: true, epoch: 'legacy' });
  const result = await call('/admin/staff/assign', 'second', { email: `${employee}@example.test`, role: 'none' });
  assert.equal(result.status, 200); assert.equal(docs.get(`_staffAccess/${employee}`)?.enabled, false);
  assert.equal(accounts.get(employee)!.customClaims.gbStaffEpoch, undefined);
});
test('role updates reject stale versions and unsupported full administrator policies', async () => {
  assert.equal((await call('/admin/staff/roles/administrator', 'admin', { permissions: [], expectedRevision: null })).status, 422);
  assert.equal((await call('/admin/staff/roles/designer', 'admin', { permissions: DEFAULT_ROLE_PERMISSIONS.designer, expectedRevision: 'wrong' })).status, 409);
});

test('product management permission cannot open another customer artwork or call order operations', async () => {
  assert.equal((await assign('product-manager')).status, 200); tokens.set('manager', { uid: employee, ...accounts.get(employee)!.customClaims });
  const order = `GB-MANAGER${count}`, item = 'item'; docs.set(`orders/${order}`, { userId: 'customer', itens: [{ id: item, modeloPath: `artworks/customer/orders/${order}/item/${'a'.repeat(32)}.png` }] });
  assert.equal((await call(`/orders/${order}/model/${item}`, 'manager')).status, 403);
  assert.equal((await call(`/admin/orders/${order}/fulfillment`, 'manager', { fulfillmentStatus: 'em_producao' })).status, 403);
  assert.equal((await call(`/admin/orders/${order}/production-label`, 'manager', { requestId: '1'.repeat(32) })).status, 403);
});

test('administrators create named custom roles, assign a name, and employees only reach their permitted modules', async () => {
  const id = 'custom-production';
  const created = await call(`/admin/staff/roles/${id}`, 'admin', { name: 'Coordenação', permissions: ['operations.manage'], expectedRevision: null });
  assert.equal(created.status, 200, JSON.stringify(await created.clone().json()));
  const assigned = await call('/admin/staff/assign', 'admin', { email: `${employee}@example.test`, name: 'Ana de Teste', role: id });
  assert.equal(assigned.status, 200, JSON.stringify(await assigned.clone().json()));
  assert.equal(docs.get(`_staffProfiles/${employee}`)?.name, 'Ana de Teste');
  assert.equal(accounts.get(employee)!.customClaims.admin, false);
  tokens.set('custom', { uid: employee, ...accounts.get(employee)!.customClaims });
  assert.equal((await call('/admin/work/report', 'custom')).status, 200);
  assert.equal((await call('/admin/staff', 'custom')).status, 403);
  assert.equal((await call('/admin/activity/orders', 'custom', {})).status, 403);
  const overview = await (await call('/admin/staff')).json();
  assert.equal(overview.members.find((member: any) => member.uid === employee).name, 'Ana de Teste');
  assert.equal(overview.roles.find((role: any) => role.id === id).name, 'Coordenação');
});

test('custom roles cannot alter administrator authority and permission edits immediately revoke operational access', async () => {
  const id = 'custom-reports';
  const created = await call(`/admin/staff/roles/${id}`, 'admin', { name: 'Relatórios', permissions: ['operations.manage'], expectedRevision: null });
  const policy = await created.json(); assert.equal(created.status, 200);
  assert.equal((await assign(id)).status, 200); tokens.set('custom', { uid: employee, ...accounts.get(employee)!.customClaims });
  assert.equal((await call('/admin/work/report', 'custom')).status, 200);
  assert.equal((await call(`/admin/staff/roles/${id}`, 'admin', { name: 'Consulta', permissions: ['orders.read'], expectedRevision: policy.revision })).status, 200);
  assert.equal((await call('/admin/work/report', 'custom')).status, 403);
  assert.equal((await call('/admin/staff/roles/administrator', 'admin', { name: 'Administrador', permissions: [], expectedRevision: null })).status, 422);
});

test('employee names are admin-owned profile metadata and do not change claims', async () => {
  assert.equal((await assign()).status, 200); const claims = structuredClone(accounts.get(employee)!.customClaims);
  assert.equal((await call(`/admin/staff/profiles/${employee}`, 'buyer', { name: 'Nome Forjado' })).status, 403);
  assert.equal((await call(`/admin/staff/profiles/${employee}`, 'admin', { name: 'Bruno de Teste', admin: true, role: 'administrator' })).status, 200);
  assert.deepEqual(accounts.get(employee)!.customClaims, claims); assert.equal(docs.get(`_staffProfiles/${employee}`)?.name, 'Bruno de Teste'); assert.equal(docs.get(`_staffProfiles/${employee}`)?.admin, undefined);
});

test('staff order consultations and artwork exports feed activity; unpermitted or nonexistent exports do not', async () => {
  assert.equal((await assign()).status, 200); tokens.set('designer', { uid: employee, ...accounts.get(employee)!.customClaims });
  docs.set(`_staffProfiles/${employee}`, { name: 'Designer da Equipe' });
  const orderId = 'GB-ACTIVITY', itemId = 'item';
  docs.set(`orders/${orderId}`, { userId: 'customer', itens: [{ id: itemId, modeloPath: `artworks/customer/orders/${orderId}/${itemId}/${'a'.repeat(32)}.png` }] });
  assert.equal((await call('/admin/activity/orders', 'designer', { orderId, actor: 'forged' })).status, 200);
  assert.equal((await call('/admin/activity/artwork', 'designer', { orderId, itemId, format: 'pdf', actor: 'forged' })).status, 200);
  assert.equal((await call('/admin/activity/artwork', 'buyer', { orderId, itemId, format: 'pdf' })).status, 403);
  assert.equal((await call('/admin/activity/artwork', 'designer', { orderId, itemId: 'missing', format: 'pdf' })).status, 404);
  const events = [...docs].filter(([key]) => key.startsWith('_operationsActivity/')).map(([, value]) => value);
  assert.equal(events.length, 2); assert.ok(events.every(event => event.actor === employee && event.actorName === 'Designer da Equipe'));
  assert.deepEqual(events.map(event => event.action), ['order.viewed', 'artwork.exported']);
});


test('only a full administrator can delete a role and its members lose API access with the same token', async () => {
  assert.equal((await assign()).status, 200);
  const claims = structuredClone(accounts.get(employee)!.customClaims), revision = docs.get('_staffRoles/designer')!.revision;
  tokens.set('designer', { uid: employee, ...claims });
  assert.equal((await call('/admin/activity/orders', 'designer', {})).status, 200);
  assert.equal((await call('/admin/staff/roles/designer/delete', 'designer', { expectedRevision: revision })).status, 403);
  assert.equal((await call('/admin/staff/roles/designer/delete', 'buyer', { expectedRevision: revision })).status, 403);
  assert.equal((await call('/admin/staff/roles/designer/delete', 'bad', { expectedRevision: revision })).status, 401);
  assert.equal(docs.get('_staffRoles/designer')!.enabled, true);
  assert.equal((await call('/admin/staff/roles/designer/delete', 'admin', { expectedRevision: 'f'.repeat(32) })).status, 409);
  docs.set(`_staffProfiles/${employee}`, { name: 'Nome preservado' });
  const response = await call('/admin/staff/roles/designer/delete', 'admin', { expectedRevision: revision });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  assert.equal((await call('/admin/activity/orders', 'designer', {})).status, 403);
  assert.deepEqual(accounts.get(employee)!.customClaims, claims); assert.equal(accounts.get(employee)!.disabled, false);
  assert.equal(docs.get(`_staffAccess/${employee}`)?.enabled, false);
  assert.equal(docs.get(`_staffProfiles/${employee}`)?.name, 'Nome preservado');
  const overview = await (await call('/admin/staff')).json();
  assert.ok(!overview.roles.some((role: any) => role.id === 'designer'));
  assert.equal(overview.members.find((member: any) => member.uid === employee)?.role, 'none');
  assert.equal((await assign()).status, 409);
  const deleted = docs.get('_staffRoles/designer')!;
  assert.equal((await call('/admin/staff/roles/designer', 'admin', { name: 'Restaurado', permissions: ['orders.read'], expectedRevision: deleted.revision })).status, 409);
  assert.equal(docs.get('_staffRoles/designer')!.deleted, true);
  assert.equal(accounts.get(actor)!.customClaims.admin, true);
});

test('role deletion validates its target/version and deleted default roles do not reappear', async () => {
  assert.equal((await call('/admin/staff/roles/administrator/delete', 'admin', { expectedRevision: null })).status, 422);
  assert.equal((await call('/admin/staff/roles/designer/delete', 'admin', {})).status, 422);
  assert.equal((await call('/admin/staff/roles/designer/delete', 'admin', { expectedRevision: 'invalid' })).status, 422);
  assert.equal((await call('/admin/staff/roles/missing-role/delete', 'admin', { expectedRevision: null })).status, 404);
  assert.equal((await call('/admin/staff/roles/product-manager/delete', 'admin', { expectedRevision: null })).status, 200);
  const overview = await (await call('/admin/staff')).json();
  assert.ok(!overview.roles.some((role: any) => role.id === 'product-manager'));
  assert.equal((await assign('product-manager')).status, 409);
});

test('deleted role records do not consume the active role limit', async () => {
  for (let index = 0; index < 200; index++) docs.set(`_staffRoles/old-role-${index}`, { schemaVersion: 1, name: 'Excluído', enabled: false, permissions: [], revision: 'a'.repeat(32), deleted: true });
  const response = await call('/admin/staff/roles/new-role', 'admin', { name: 'Novo cargo', permissions: ['products.images'], expectedRevision: null });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const overview = await (await call('/admin/staff')).json();
  assert.deepEqual(overview.roles.map((role: any) => role.id).sort(), ['designer', 'new-role', 'product-manager']);
});


test('public one-click unsubscribe accepts the mail form while App Check still protects account preferences', async () => {
  const secret = process.env.EMAIL_UNSUBSCRIBE_SECRET, mode = process.env.FIREBASE_APP_CHECK_MODE;
  process.env.EMAIL_UNSUBSCRIBE_SECRET = 'test-only-signing-secret'.repeat(3); process.env.FIREBASE_APP_CHECK_MODE = 'enforce';
  try {
    const email = `${employee}@example.test`;
    docs.set(`_emailPreferences/${employee}`, { uid: employee, email, promotions: true, news: true, revision: 'before' });
    const token = unsubscribeToken(employee, email);
    const response = await request(`${origin}/api/email/unsubscribe?token=${token}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
    assert.equal(response.status, 200, await response.text());
    assert.equal(docs.get(`_emailPreferences/${employee}`)?.promotions, false);
    assert.equal(docs.get(`_emailPreferences/${employee}`)?.news, false);
    assert.ok((await call('/email/preferences', 'buyer')).status >= 400);
    assert.equal((await request(`${origin}/api/admin/staff/assign`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'role=administrator' })).status, 415);
  } finally {
    secret === undefined ? delete process.env.EMAIL_UNSUBSCRIBE_SECRET : process.env.EMAIL_UNSUBSCRIBE_SECRET = secret;
    process.env.FIREBASE_APP_CHECK_MODE = mode;
  }
});

test('removing a staff member hides the assignment and revokes panel access while keeping the customer account', async () => {
  assert.equal((await assign()).status, 200);
  tokens.set('employee', { uid: employee, ...accounts.get(employee)!.customClaims });
  assert.equal((await call(`/admin/staff/members/${employee}/delete`, 'employee', {})).status, 403);
  assert.equal((await call(`/admin/staff/members/${actor}/delete`, 'admin', {})).status, 403);
  assert.equal((await call(`/admin/staff/members/${employee}/delete`, 'admin', {})).status, 200);
  assert.equal((await call('/admin/activity/orders', 'employee', {})).status, 403);
  assert.equal(accounts.get(employee)?.disabled, false);
  assert.equal(docs.get(`_staffAccess/${employee}`)?.removed, true);
  const overview = await (await call('/admin/staff')).json();
  assert.ok(!overview.members.some((member: { uid: string }) => member.uid === employee));
});

test('password accounts need verified email both for protected APIs and staff assignment', async () => {
  const passwordClaims = { uid: actor, admin: true, firebase: { sign_in_provider: 'password' } };
  tokens.set('unverified', { ...passwordClaims, email_verified: false });
  tokens.set('verified-password', { ...passwordClaims, email_verified: true });
  assert.equal((await call('/admin/staff', 'unverified')).status, 403);
  assert.equal((await call('/admin/staff', 'verified-password')).status, 200);
  accounts.get(employee)!.emailVerified = false;
  assert.equal((await assign('designer')).status, 422);
  assert.equal((await assign('administrator')).status, 422);
  assert.equal(docs.has(`_staffAccess/${employee}`), false);
  assert.equal(docs.has(`_adminAccess/${employee}`), false);
});
