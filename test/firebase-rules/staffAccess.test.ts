import assert from 'node:assert/strict';
import test, { before, beforeEach, after } from 'node:test';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { initializeTestEnvironment, assertSucceeds as succeeds, assertFails as fails, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { initializeApp, deleteApp, type App } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { DEFAULT_ROLE_PERMISSIONS } from '../../src/lib/staffAccess';

const assertSucceeds = <T>(value: PromiseLike<T>) => succeeds(Promise.resolve(value));
const assertFails = (value: PromiseLike<unknown>) => fails(Promise.resolve(value));
const projectId = 'demo-gb-grafica-rules';
let env: RulesTestEnvironment, admin: App;
const epoch = 'a'.repeat(32);
const claims = { staffRole: 'designer', gbStaffEpoch: epoch, email: 'designer@example.test' };
const access = { schemaVersion: 1, enabled: true, roleId: 'designer', epoch };
const policy = { schemaVersion: 1, enabled: true, revision: 'b'.repeat(32), permissions: DEFAULT_ROLE_PERMISSIONS.designer };
const product = { nome: 'Caderno', desc: 'Produto teste', categoria: 'Cadernos', imagem: '/original.png', preco_base: '20.00', tipoInput: 'arte' };
before(async () => {
  for (const key of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST']) assert.match(process.env[key] || '', /^(localhost|127\.0\.0\.1):\d+$/);
  env = await initializeTestEnvironment({ projectId, firestore: { rules: await readFile('firestore.rules', 'utf8') }, storage: { rules: await readFile('storage.rules', 'utf8') } });
  admin = initializeApp({ projectId }, 'staff-rule-tests');
});
beforeEach(async () => {
  await env.clearFirestore(); await env.clearStorage();
  await seed([['_staffAccess/designer', access], ['_staffRoles/designer', policy], ['anuncios/product', product],
    ['config/main', { logo_url: '/logo.png', banner_principal: '/banner.png', razao_social: 'Original', contatos: [] }],
    ['orders/order', { userId: 'customer', total: '20.00', status: 'Pago', itens: [] }]]);
});
after(async () => { await env.cleanup(); await deleteApp(admin); });
async function seed(entries: Array<[string, Record<string, unknown>]>) { await env.withSecurityRulesDisabled(async context => { for (const [path, value] of entries) await context.firestore().doc(path).set(value); }); }
const designer = () => env.authenticatedContext('designer', claims);
const path = (scope = 'products/product') => `catalog/${scope}/${randomUUID().replaceAll('-', '')}.png`;
const metadata = (uid = 'designer') => ({ contentType: 'image/png', customMetadata: { uploadedBy: uid } });

test('editable administrators have the same Firestore and Storage permissions but cannot forge grants or remove protected profiles', async () => {
  const adminEpoch = 'c'.repeat(32);
  await seed([
    ['_adminAccess/owner', { schemaVersion: 1, enabled: true, epoch: 'legacy' }],
    ['_adminAccess/protected', { schemaVersion: 1, enabled: true, epoch: adminEpoch, protected: true }],
    ['_adminAccess/editable', { schemaVersion: 1, enabled: true, epoch: adminEpoch, protected: false }],
    ['users/owner', { uid: 'owner', email: 'owner@example.test', role: 'admin' }],
    ['users/protected', { uid: 'protected', email: 'protected@example.test', role: 'admin' }],
    ['users/customer', { uid: 'customer', email: 'customer@example.test', role: 'user' }],
  ]);
  for (const [uid, token] of [['owner', { admin: true }], ['editable', { admin: true, gbAdminEpoch: adminEpoch }]] as const) {
    const context = env.authenticatedContext(uid, token), db = context.firestore();
    await assertSucceeds(db.doc('orders/order').get());
    await assertSucceeds(db.doc('_staffRoles/designer').get());
    await assertSucceeds(context.storage().ref(path()).put(new Uint8Array([1]), metadata(uid)));
    await assertFails(db.doc('_adminAccess/editable').update({ protected: true }));
    await assertFails(db.doc('_adminAccess/owner').update({ protected: false }));
    await assertFails(db.doc('users/owner').update({ role: 'user' }));
    await assertFails(db.doc('users/owner').delete());
    await assertFails(db.doc('users/protected').delete());
    await assertFails(db.doc('_staffRoles/administrator').set({ ...policy, permissions: [] }));
  }
  await assertSucceeds(env.authenticatedContext('editable', { admin: true, gbAdminEpoch: adminEpoch }).firestore().doc('users/customer').delete());
});

test('revoking or changing the epoch of an editable administrator blocks their frozen Firestore and Storage token', async () => {
  const adminEpoch = 'c'.repeat(32), grant = { schemaVersion: 1, enabled: true, epoch: adminEpoch, protected: false };
  await seed([['_adminAccess/editable', grant]]);
  const context = env.authenticatedContext('editable', { admin: true, gbAdminEpoch: adminEpoch });
  await assertSucceeds(context.firestore().doc('orders/order').get());
  await assertSucceeds(context.storage().ref('catalog/products/product').listAll());
  await seed([['_adminAccess/editable', { ...grant, enabled: false }]]);
  await assertFails(context.firestore().doc('orders/order').get());
  await assertFails(context.storage().ref('catalog/products/product').listAll());
  await seed([['_adminAccess/editable', { ...grant, epoch: 'd'.repeat(32) }]]);
  await assertFails(context.firestore().doc('orders/order').get());
  await assertFails(context.storage().ref('catalog/products/product').listAll());
});

test('production listeners require live permission and never allow client writes, including administrators', async () => {
  const path = '_workshopProductionOrders/order';
  const receipt = '_workshopProductionEvents/receipt';
  await seed([[path, { barcode: 'BR123456789012A', open: true }], [receipt, { state: 'pending' }]]);
  const db = designer().firestore();
  await assertFails(db.doc(path).get());
  await seed([['_staffRoles/designer', { ...policy, permissions: ['production.view'] }]]);
  await assertSucceeds(db.collection('_workshopProductionOrders').where('open', '==', true).get());
  await assertSucceeds(db.doc(receipt).get());
  await assertFails(db.doc(path).update({ shippedDay: '2026-11-30' }));
  await assertFails(db.doc(receipt).set({ state: 'done' }));
  await seed([['_staffRoles/designer', { ...policy, enabled: false, permissions: ['production.view'] }]]);
  await assertFails(db.doc(path).get());
  await seed([['_adminAccess/admin', { schemaVersion: 1, enabled: true, epoch: 'legacy' }]]);
  const root = env.authenticatedContext('admin', { admin: true }).firestore();
  await assertSucceeds(root.doc(path).get());
  await assertFails(root.doc(path).set({ open: false }));
  await assertFails(env.unauthenticatedContext().firestore().doc(path).get());
});

test('checkout-only roles can read only the public reset control, never write it or read other production events', async () => {
  const reset = '_workshopProductionEvents/reset-control', receipt = '_workshopProductionEvents/receipt';
  await seed([[reset, { workspaceResetId: 'reset-id' }], [receipt, { state: 'pending' }]]);
  const db = designer().firestore();
  await assertFails(db.doc(reset).get());
  await seed([['_staffRoles/designer', { ...policy, permissions: ['checkout.operate'] }]]);
  await assertSucceeds(db.doc(reset).get());
  await assertFails(db.doc(receipt).get());
  await assertFails(db.collection('_workshopProductionEvents').get());
  await assertFails(db.doc(reset).set({ workspaceResetId: 'forged' }));
});

test('production listeners deliver a server update to two employees without reloading', async () => {
  const path = '_workshopProductionOrders/live';
  await seed([['_staffRoles/designer', { ...policy, permissions: ['production.view'] }], ['_staffAccess/viewer', access],
    [path, { open: true, version: 1, barcode: 'BR123456789012A' }]]);
  const watch = (uid: string) => {
    let initial!: () => void, updated!: () => void;
    const first = new Promise<void>(resolve => { initial = resolve; });
    const changed = new Promise<void>(resolve => { updated = resolve; });
    const stop = env.authenticatedContext(uid, claims).firestore().collection('_workshopProductionOrders').where('open', '==', true).onSnapshot(snapshot => {
      if (snapshot.docs[0]?.get('version') === 1) initial();
      if (snapshot.docs[0]?.get('version') === 2) updated();
    });
    return { first, changed, stop };
  };
  const a = watch('designer'), b = watch('viewer');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.all([a.first, b.first]);
    await seed([[path, { open: true, version: 2, barcode: 'BR123456789012A', packedDay: '2026-11-30' }]]);
    await Promise.race([Promise.all([a.changed, b.changed]), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Atualização em tempo real não recebida.')), 5000); })]);
  } finally { if (timer) clearTimeout(timer); a.stop(); b.stop(); }
});

test('checkout sessions are private to the operator, managers resolve others, secrets and direct writes stay denied', async () => {
  const own = '_workshopCheckoutSessions/own', other = '_workshopCheckoutSessions/other', station = '_workshopPrintStationViews/station';
  const privatePaths = ['_workshopPrintStations/station', '_workshopPrintJobs/job', '_workshopCheckoutSettings/main', '_workshopPrintPairings/code', '_workshopCheckoutGrants/grant', '_workshopCheckoutAudit/event'];
  await seed([[own, { ownerId: 'designer', status: 'checking' }], [other, { ownerId: 'another', status: 'uncertain' }], [station, { enabled: true, name: 'USB', printers: ['Térmica'] }], ...privatePaths.map(path => [path, { secret: 'private' }] as [string, Record<string, unknown>])]);
  const db = designer().firestore();
  await assertFails(db.doc(own).get());
  await seed([['_staffRoles/designer', { ...policy, permissions: ['checkout.operate', 'production.view'] }]]);
  await assertSucceeds(db.doc(own).get()); await assertSucceeds(db.collection('_workshopPrintStationViews').get());
  await assertFails(db.doc(other).get()); await assertFails(db.collection('_workshopCheckoutSessions').get());
  for (const path of [own, station, ...privatePaths]) await assertFails(db.doc(path).set({ forged: true }));
  for (const path of privatePaths) await assertFails(db.doc(path).get());
  await seed([['_staffRoles/designer', { ...policy, permissions: ['checkout.operate', 'checkout.manage', 'production.view'] }]]);
  await assertSucceeds(db.collection('_workshopCheckoutSessions').where('status', '==', 'uncertain').get());
  await seed([['_staffRoles/designer', { ...policy, enabled: false, permissions: ['checkout.operate'] }]]);
  await assertFails(db.doc(own).get());
  await seed([['_adminAccess/admin', { schemaVersion: 1, enabled: true, epoch: 'legacy' }]]);
  const root = env.authenticatedContext('admin', { admin: true }).firestore();
  for (const path of privatePaths) await assertFails(root.doc(path).get());
  await assertFails(root.doc(own).set({ forged: true }));
});

test('direct catalog writes are denied even for the designer; mutations use the authenticated API', async () => {
  const db = designer().firestore(), ref = db.doc('anuncios/product');
  await assertFails(ref.update({ imagem: '/changed.png', imagens: ['/gallery.png'] }));
  await assertFails(ref.update({ tipoInput: 'texto_arte', labelTexto: 'Nome', printProfile: { widthMm: 100, heightMm: 150, bleedMm: 2, safeMarginMm: 5, targetDpi: 300 } }));
  for (const fields of [{ nome: 'Changed' }, { desc: 'Changed' }, { categoria: 'Changed' }, { preco_base: '0.01' }, { combinacoes: {} }, { destaque: true }, { shipping: {} }, { unknown: true }]) await assertFails(ref.update(fields));
  await assertFails(db.doc('anuncios/new').set(product)); await assertFails(ref.delete());
});
test('product manager uses the API for catalog writes and keeps its Storage upload scope', async () => {
  await seed([['_staffAccess/manager', { ...access, roleId: 'product-manager' }], ['_staffRoles/product-manager', { ...policy, permissions: DEFAULT_ROLE_PERMISSIONS['product-manager'] }]]);
  const context = env.authenticatedContext('manager', { ...claims, staffRole: 'product-manager', email: 'manager@example.test' }), db = context.firestore();
  await assertFails(db.doc('anuncios/new').set(product)); await assertFails(db.doc('anuncios/new').update({ preco_base: '30.00' }));
  await assertFails(db.doc('categories/category').set({ nome: 'Nova' }));
  await assertFails(db.doc('promocoes/promotion').set({ titulo: 'Oferta', ativa: true, alvoTipo: 'produto', alvoId: 'product', alvoNome: 'Caderno', descontoTipo: 'percentual', descontoPercentual: 10 }));
  await assertFails(db.doc('config/main').update({ logo_url: '/changed.png' }));
  await assertFails(db.doc('orders/order').get());
  await assertFails(db.collection('orders').get());
  await assertSucceeds(context.storage().ref(path()).put(new Uint8Array([1]), metadata('manager')));
  await assertFails(context.storage().ref(path('site/main')).put(new Uint8Array([1]), metadata('manager')));
});
test('branding and font permissions cannot overwrite business settings through a full document write', async () => {
  const db = designer().firestore();
  await assertFails(db.doc('config/main').update({ logo_url: '/new.png', banner_titulo: 'Novo' }));
  await assertFails(db.doc('config/main').update({ fontes_personalizacao: [] }));
  await assertFails(db.doc('config/main').update({ razao_social: 'Changed' }));
  await assertFails(db.doc('config/main').set({ logo_url: '/new.png', banner_principal: '/banner.png' }));
  await assertFails(db.doc('config/main').delete());
});
test('employees cannot forge registries, edit policies, read other registries or send arbitrary mail', async () => {
  const db = designer().firestore();
  await assertSucceeds(db.doc('_staffAccess/designer').get()); await assertSucceeds(db.doc('_staffRoles/designer').get());
  await assertFails(db.doc('_staffAccess/designer').set({ ...access, roleId: 'administrator' }));
  await assertFails(db.doc('_staffRoles/designer').set({ ...policy, permissions: ['products.manage'] }));
  await assertFails(db.collection('_staffAccess').get()); await assertFails(db.doc('_staffAccess/other').get());
  await assertFails(db.doc('_staffNotifications/mail').set({ email: 'someone@example.test' }));
  await assertFails(db.doc('users/designer').set({ uid: 'designer', email: claims.email, role: 'admin' }));
});
test('order read is independent from production updates and permissions are live for a frozen token', async () => {
  const db = designer().firestore();
  await assertSucceeds(db.doc('orders/order').get());
  await assertFails(db.doc('orders/order').update({ status: 'Enviado' }));
  await seed([['_staffRoles/designer', { ...policy, permissions: ['products.images'] }]]);
  await assertFails(db.doc('orders/order').get());
  await assertFails(db.collection('orders').get());
  await assertFails(db.doc('anuncios/product').update({ imagem: '/still-allowed.png' }));
});
test('Storage uses at most the two staff authorization documents and revokes uploads/list/delete live', async () => {
  const storage = designer().storage(), name = path(), ref = storage.ref(name);
  await assertSucceeds(ref.put(new Uint8Array([1, 2]), metadata()));
  await assertSucceeds(storage.ref('catalog/products/product').listAll());
  await assertSucceeds(storage.ref(path('site/main')).put(new Uint8Array([1]), metadata()));
  await assertFails(storage.ref(path('categories/main')).put(new Uint8Array([1]), metadata()));
  await seed([['_staffRoles/designer', { ...policy, permissions: ['orders.read'] }]]);
  await assertFails(ref.delete()); await assertFails(storage.ref(path()).put(new Uint8Array([1]), metadata()));
  await assertFails(storage.ref('catalog/products/product').listAll());
  await assertSucceeds(ref.getMetadata()); // Published catalog images remain public.
});
test('Storage refuses a forged uploader, stale epoch, disabled policy or absent mirror', async () => {
  const storage = designer().storage();
  await assertFails(storage.ref(path()).put(new Uint8Array([1]), metadata('other')));
  await seed([['_staffAccess/designer', { ...access, epoch: 'c'.repeat(32) }]]);
  await assertFails(storage.ref(path()).put(new Uint8Array([1]), metadata()));
  await seed([['_staffAccess/designer', access], ['_staffRoles/designer', { ...policy, enabled: false }]]);
  await assertFails(storage.ref(path()).put(new Uint8Array([1]), metadata()));
  await env.withSecurityRulesDisabled(context => context.firestore().doc('_staffRoles/designer').delete());
  await assertFails(storage.ref(path()).put(new Uint8Array([1]), metadata()));
});
test('named database records alone cannot authorize Storage; the default mirror is required', async () => {
  const uid = `named-${randomUUID().slice(0, 8)}`;
  await getFirestore(admin, 'staff-primary-tests').doc(`_staffAccess/${uid}`).set(access);
  await getFirestore(admin, 'staff-primary-tests').doc('_staffRoles/designer').set(policy);
  const storage = env.authenticatedContext(uid, claims).storage();
  await assertFails(storage.ref(path()).put(new Uint8Array([1]), metadata(uid)));
  await seed([[`_staffAccess/${uid}`, access]]);
  await assertSucceeds(storage.ref(path()).put(new Uint8Array([1]), metadata(uid)));
});
test('revocation and later regrant do not resurrect an old staff token', async () => {
  const context = designer();
  await seed([['_staffAccess/designer', { ...access, enabled: false }]]);
  await assertFails(context.firestore().doc('anuncios/product').set(product));
  const config = (await context.firestore().doc('config/main').get()).data()!;
  await assertFails(context.firestore().doc('config/main').set(config));
  await assertFails(context.firestore().doc('orders/order').get());
  await assertFails(context.storage().ref(path()).put(new Uint8Array([1]), metadata()));
  await seed([['_staffAccess/designer', { ...access, epoch: 'c'.repeat(32) }]]);
  await assertFails(context.firestore().doc('orders/order').get());
  const fresh = env.authenticatedContext('designer', { ...claims, gbStaffEpoch: 'c'.repeat(32) });
  await assertSucceeds(fresh.firestore().doc('orders/order').get());
});

test('flash schedules require integer start/end and private tracking jobs/labels stay server-only', async () => {
  await seed([['_staffRoles/designer', { ...policy, permissions: ['promotions.manage'] }]]);
  const db = designer().firestore(), promo = db.doc('promocoes/flash');
  const value = { titulo: 'Oferta', ativa: true, alvoTipo: 'produto', alvoId: 'product', alvoNome: 'Caderno', descontoTipo: 'percentual', descontoPercentual: 10, relampago: true, startsAt: 1000, endsAt: 2000 };
  await assertFails(promo.set(value));
  await assertFails(promo.update({ endsAt: 999 })); await assertFails(promo.update({ endsAt: 'tomorrow' }));
  const { startsAt: _, ...missingStart } = value; await assertFails(promo.set(missingStart));
  await assertFails(db.doc('_trackingJobs/order').get()); await assertFails(db.doc('_trackingJobs/order').set({ code: 'AA123456789BR' }));
  await assertFails(db.doc('orders/order/productionLabels/label').get()); await assertFails(db.doc('orders/order/productionLabels/label').set({ createdAt: 'fake' }));
});

test('PDF originals are private, images accept >5MB and removed operational releases remain blocked', async () => {
  const context = designer(), pdfPath = `catalog/templates/product/${randomUUID().replaceAll('-', '')}.pdf`;
  await assertSucceeds(context.storage().ref(pdfPath).put(new Uint8Array([37, 80, 68, 70, 45]), { contentType: 'application/pdf', customMetadata: { uploadedBy: 'designer' } }));
  await assertFails(env.unauthenticatedContext().storage().ref(pdfPath).getDownloadURL());
  await assertFails(env.authenticatedContext('customer').storage().ref(pdfPath).getDownloadURL());
  await assertSucceeds(context.storage().ref(path()).put(new Uint8Array(6 * 1024 * 1024), metadata()));
  const releasePath = `operations/releases/${randomUUID()}/${randomUUID().replaceAll('-', '')}.zip`, releaseMeta = { contentType: 'application/zip', customMetadata: { uploadedBy: 'designer' } };
  await assertFails(context.storage().ref(releasePath).put(new Uint8Array([80, 75, 3, 4]), releaseMeta));
  await seed([['_staffRoles/designer', { ...policy, permissions: ['operations.manage'] }]]);
  await assertFails(context.storage().ref(releasePath).put(new Uint8Array([80, 75, 3, 4]), releaseMeta));
  await assertFails(context.firestore().doc('orders/order').get());
  await assertFails(context.firestore().doc('_productionEntries/arbitrary').set({ completed: 999 }));
  await seed([['_staffRoles/designer', { ...policy, enabled: false, permissions: ['operations.manage'] }]]);
  await assertFails(context.storage().ref(releasePath).getDownloadURL());
});

test('deleted and pending roles revoke Firestore and Storage access for an unchanged session', async () => {
  const context = designer(), db = context.firestore(), storage = context.storage(), uploaded = path();
  await assertFails(db.doc('anuncios/product').update({ imagem: '/before-delete.png' }));
  await assertSucceeds(db.doc('orders/order').get());
  await assertSucceeds(storage.ref(uploaded).put(new Uint8Array([1]), metadata()));
  for (const state of [{ deletionPending: true }, { deleted: true, deletionPending: false, deletedAt: new Date().toISOString() }]) {
    await seed([['_staffRoles/designer', { ...policy, enabled: false, permissions: [], ...state }]]);
    await assertFails(db.doc('anuncios/product').update({ imagem: '/after-delete.png' }));
    await assertFails(db.doc('orders/order').get());
    await assertFails(storage.ref(path()).put(new Uint8Array([1]), metadata()));
    await assertFails(storage.ref(uploaded).delete());
    await assertFails(storage.ref('catalog/products/product').listAll());
    await assertFails(db.doc('_staffRoles/designer').set(policy));
  }
  // Deleting a staff role does not remove the person's customer account or order access.
  await seed([['orders/customer-order', { userId: 'designer', total: '20.00', status: 'Pago', itens: [] }]]);
  await assertSucceeds(db.doc('orders/customer-order').get());
});

test('email preferences, consent history, campaigns and delivery queues cannot be forged by clients', async () => {
  const db = designer().firestore();
  for (const name of ['_emailPreferences/designer', '_emailPreferences/designer/consents/forged', '_emailCampaigns/campaign', '_emailOutbox/job', '_emailLocks/dispatch']) {
    await assertFails(db.doc(name).set({ uid: 'designer', promotions: true, news: true, status: 'pending' }));
    await assertFails(db.doc(name).get());
  }
});

test('staff document uploads require the live permission, an owned canonical PDF path and immutable private metadata',async()=>{
 const context=designer(),storage=context.storage(),id=randomUUID().replaceAll('-',''),name=`staff-documents/designer/${id}/upload.pdf`,meta={contentType:'application/pdf',customMetadata:{ownerId:'designer',documentId:id,kind:'staff-document'}};
 const bytes=new Uint8Array([37,80,68,70,45]);
 await assertFails(storage.ref(name).put(bytes,meta));
 await seed([['_staffRoles/designer',{...policy,permissions:['documents.generate','operations.self']}]]);
 await assertFails(storage.ref(name).put(bytes,{...meta,customMetadata:{...meta.customMetadata,unapprovedField:'forged'}}));
 await assertSucceeds(storage.ref(name).put(bytes,meta));
 await assertFails(storage.ref(name).getMetadata());await assertFails(storage.ref(name).getDownloadURL());await assertFails(storage.ref(name).delete());await assertFails(storage.ref(name).put(bytes,meta));
 await assertFails(storage.ref(`staff-documents/designer/${id}/document.pdf`).put(bytes,meta));
 await assertFails(storage.ref(`staff-documents/other/${randomUUID().replaceAll('-','')}/upload.pdf`).put(bytes,meta));
 const second=randomUUID().replaceAll('-','');await assertFails(storage.ref(`staff-documents/designer/${second}/upload.pdf`).put(bytes,{...meta,customMetadata:{...meta.customMetadata,ownerId:'other',documentId:second}}));
 await seed([['_staffRoles/designer',{...policy,permissions:['operations.self']}]]);
 await assertFails(storage.ref(`staff-documents/designer/${second}/upload.pdf`).put(bytes,{...meta,customMetadata:{...meta.customMetadata,documentId:second}}));
});
test('workdays, tasks, document records, email jobs and share capabilities are inaccessible directly even to staff',async()=>{
 const db=designer().firestore();for(const name of ['_workdays/own','_workTasks/own','_staffDocuments/own','_staffDocumentShares/token','_staffDocumentMails/job']){await assertFails(db.doc(name).get());await assertFails(db.doc(name).set({uid:'designer',ownerId:'designer',status:'ready'}));}
});

test('internal PDF bases and PNG letters require the independent live template permission and remain private',async()=>{
 const storage=designer().storage(),id=randomUUID().replaceAll('-',''),name=`staff-pdf-bases/${id}/upload.pdf`,meta={contentType:'application/pdf',customMetadata:{uploadedBy:'designer'}},bytes=new Uint8Array([37,80,68,70,45]);
 await assertFails(storage.ref(name).put(bytes,meta));
 await seed([['_staffRoles/designer',{...policy,permissions:['documents.templates.manage']}]]);
 await assertFails(storage.ref(name).put(bytes,{...meta,customMetadata:{uploadedBy:'other'}}));
 await assertSucceeds(storage.ref(name).put(bytes,meta));
 await assertFails(storage.ref(name).getDownloadURL());await assertFails(storage.ref(name).getMetadata());await assertFails(storage.ref(name).put(bytes,meta));await assertFails(storage.ref(name).delete());
 await assertFails(storage.ref(`staff-pdf-bases/${id}/original.pdf`).put(bytes,meta));
 await assertSucceeds(storage.ref(`staff-pdf-bases/${id}/letters/${randomUUID().replaceAll('-','')}.png`).put(new Uint8Array([1]),{contentType:'image/png',customMetadata:{uploadedBy:'designer'}}));
 await assertFails(storage.ref(`staff-pdf-bases/${id}/letters/a.jpg`).put(new Uint8Array([1]),{contentType:'image/jpeg',customMetadata:{uploadedBy:'designer'}}));
 await seed([['_staffRoles/designer',{...policy,permissions:['documents.generate']}]]);
 await assertFails(storage.ref(`staff-pdf-bases/${randomUUID().replaceAll('-','')}/upload.pdf`).put(bytes,meta));
 for(const collection of ['_staffPdfBases','_staffPdfLayouts','_staffPdfBaseNames']){await assertFails(designer().firestore().doc(`${collection}/private`).get());await assertFails(designer().firestore().doc(`${collection}/private`).set({enabled:true}));}
});

test('order owners, fiscal staff and admins cannot bypass the API to read fiscal documents', async () => {
  await seed([
    ['orders/order/fiscal/checkout', { payerCpf: '52998224725' }],
    ['orders/order/fiscal/draft', { recipientDocument: '52998224725' }],
    ['orders/order/fiscal/authorization', { accessKey: '1'.repeat(44) }],
    ['_fiscalSimulations/fiscal-admin', { phase: 'authorized', attemptId: 'SIM-TESTE' }],
    ['_fiscalSettings/nfe', { defaults: { issuerState: 'SP' } }],
    ['_customerProfiles/customer', { cpf: '52998224725', fiscalRecipient: { recipientDocument: '11222333000181' } }],
    ['_staffRoles/designer', { ...policy, permissions: ['orders.read', 'fiscal.manage'] }],
  ]);
  const customer = env.authenticatedContext('customer').firestore();
  const staff = designer().firestore();
  const adminUid = 'fiscal-admin';
  await seed([['_adminAccess/' + adminUid, { schemaVersion: 1, epoch: 'legacy', enabled: true }]]);
  const adminDb = env.authenticatedContext(adminUid, { admin: true }).firestore();
  await assertSucceeds(customer.doc('orders/order').get());
  await assertSucceeds(staff.doc('orders/order').get());
  await assertSucceeds(adminDb.doc('orders/order').get());
  for (const db of [customer, staff, adminDb]) {
    for (const entry of ['orders/order/fiscal/checkout', 'orders/order/fiscal/draft', 'orders/order/fiscal/authorization', '_fiscalSimulations/fiscal-admin', '_fiscalSettings/nfe', '_customerProfiles/customer']) {
      await assertFails(db.doc(entry).get());
      await assertFails(db.doc(entry).set({ changed: true }));
    }
  }
});

test('packed history query shares shipped and label-only receipts with checkout staff, but cannot expose print secrets or accept writes', async () => {
  await seed([['_staffRoles/designer', { ...policy, permissions: ['checkout.operate', 'production.view'] }],
    ['_workshopProductionOrders/label-only', { barcode: 'BR000000000007X', packedDay: '2026-12-01', imported: false, open: false }],
    ['_workshopProductionOrders/worksheet', { barcode: 'BR123456789012A', packedDay: '2026-11-30', imported: true, open: true }],
    ['_workshopProductionOrders/unpacked', { barcode: 'BR000000000008X', packedDay: null, open: true }]]);
  const db = designer().firestore();
  const history = db.collection('_workshopProductionOrders').where('packedDay', '>', '').orderBy('packedDay', 'desc').limit(101);
  const result = await assertSucceeds(history.get());
  assert.deepEqual(result.docs.map(doc => doc.id), ['label-only', 'worksheet']);
  await assertFails(db.doc('_workshopProductionOrders/label-only').update({ packedDay: null }));
  await seed([['_staffRoles/designer', { ...policy, enabled: false, permissions: ['checkout.operate', 'production.view'] }]]);
  await assertFails(history.get());
  await assertFails(env.unauthenticatedContext().firestore().collection('_workshopProductionOrders').where('packedDay', '>', '').get());
});
