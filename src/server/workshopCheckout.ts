import { windowsSpoolReceipt, sumatraPrintReceipt } from '../lib/workshopPrintReceipt.js';
import express from 'express';
import { logEvent } from './observability.js';
import { WORKSHOP_PRINT_AGENT_PACKAGE } from './workshopPrintAgentPackage.js';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { StaffDocumentDeps } from './staffDocuments.js';
import type { WorkActor } from './workRouter.js';
import { OperationsError } from '../lib/operations.js';
import { CHECKOUT_SESSIONS, PRINT_STATION_VIEWS, checkoutUnitGroups, type CheckoutSession, type PrintStationView } from '../lib/workshopCheckout.js';
import { preparePhysicalCompletion } from './workshopPhysicalCompletion.js';
import { PRODUCTION_ORDERS, productionDay, fulfillmentDay, type ProductionOrder } from '../lib/workshopProduction.js';
import { labelBarcode, type LabelReference } from '../lib/staffLabelTracking.js';
import { matchLabelBarcodes } from './staffLabelTracking.js';
import { labelCheckoutManifest } from './workshopCheckoutLabels.js';
import { initialOrder, productionOrderId } from './workshopProduction.js';
import { STAFF_PDF_PACKING_MARKER_DOC } from '../lib/staffPdfCompound.js';
import { validStaffName } from '../lib/staffAccess.js';
import { createPackingPrintCopy, deletePackingPrintCopy } from './workshopPackingLabel.js';

const STATIONS = '_workshopPrintStations', JOBS = '_workshopPrintJobs', LOCKS = '_workshopCheckoutLocks';
const SETTINGS = '_workshopCheckoutSettings', PAIRS = '_workshopPrintPairings', GRANTS = '_workshopCheckoutGrants', AUDIT = '_workshopCheckoutAudit';
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(16).toString('hex');
const uuid = /^[a-f0-9-]{36}$/, idPattern = /^[a-f0-9]{32}$/;
const MAX_PDF = 50 * 1024 * 1024, SESSION_TTL = 10 * 60000, LEASE = 90000;
const fail = (message: string, status = 422): never => { throw new OperationsError(message, status); };
const validId = (id: unknown): id is string => typeof id === 'string' && idPattern.test(id);
const can = (actor: WorkActor, permission: string) => actor?.admin || actor?.permissions?.includes(permission as any);
const requirePermission = (actor: WorkActor, permission: string) => { if (!can(actor, permission)) fail('Sua função não permite esta operação do checkout.', 403); };
const digestPassword = (password: string, salt: string) => new Promise<Buffer>((resolve, reject) => {
  scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, result) => error ? reject(error) : resolve(result));
});
const unitsOf = (order: ProductionOrder) => order.imported
  ? order.required.map(id => ({ id, title: order.unitTitles?.[id] || '' })) : order.labelCheckout?.units ?? [];
const fingerprint = (order: ProductionOrder) => hash(JSON.stringify(order.imported
  ? [...order.required].sort() : ['label', order.labelCheckout?.manifest, order.labelCheckout?.reviewed, unitsOf(order)]));
const trackedOrder = (order: any) => Boolean(order && (order.imported || order.labelCheckout));
const sourceMatches = (order: ProductionOrder, page: any) => {
  if (order.imported) return true;
  const parsed = labelCheckoutManifest(page?.label), saved = order.labelCheckout;
  // Ignore legacy manual quantity overrides, even when the PDF manifest did not change.
  return saved?.manifest === parsed.manifest && saved.reviewed === parsed.reviewed &&
    JSON.stringify(saved.items.map(item => [item.id, item.quantity])) === JSON.stringify(parsed.items.map(item => [item.id, item.quantity]));
};
const sameLabel = (a: LabelReference, b: LabelReference) => a.importId === b.importId && a.revision === b.revision && a.number === b.number;
function validLabel(value: any): value is LabelReference {
  return value && /^[a-f0-9]{64}$/.test(value.importId) && /^[a-f0-9]{32}$/.test(value.revision) && Number.isSafeInteger(value.number) && value.number > 0 && value.number <= 100000;
}
function printers(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 100 || input.some(name => typeof name !== 'string' || !name.trim() || name.length > 200 || /[\x00-\x1f]/.test(name))) fail('Lista de impressoras inválida.');
  return [...new Set(input as string[])];
}
type Dependencies = {
  db: () => Firestore; bucket: () => ReturnType<StaffDocumentDeps['services']>['bucket'];
  now?: () => number; limit?: StaffDocumentDeps['limit'];
};
export function workshopCheckoutService(deps: Dependencies) {
  const db = deps.db, now = deps.now ?? Date.now;
  const settingsRef = () => db().collection(SETTINGS).doc('main');
  const orderRef = (id: string) => db().collection(PRODUCTION_ORDERS).doc(id);
  const stationRef = (id: string) => db().collection(STATIONS).doc(id);
  const viewRef = (id: string) => db().collection(PRINT_STATION_VIEWS).doc(id);
  const lockRef = (id: string) => db().collection(LOCKS).doc(id);
  const jobRef = (id: string) => db().collection(JOBS).doc(id);
  const sessionRef = (id: string) => db().collection(CHECKOUT_SESSIONS).doc(id);
  const queueRef = (stationId: string, key: string) => stationRef(stationId).collection('queue').doc(key);
  const audit = (tx: FirebaseFirestore.Transaction, type: string, ownerId: string, sessionId?: string, details: object = {}) =>
    tx.create(db().collection(AUDIT).doc(random()), { type, ownerId, ...(sessionId ? { sessionId } : {}), ...details, createdAt: now() });
  function session(data: any, actor: WorkActor, allowManager = false): CheckoutSession & { fingerprint: string } {
    if (!data || (data.ownerId !== actor.uid && !(allowManager && can(actor, 'checkout.manage')))) fail('Conferência não encontrada.', 404);
    return data;
  }
  function currentOrder(value: any, expected: any) {
    if (!expected) fail('Conferência indisponível. Consulte o responsável.', 409);
    if (!trackedOrder(value) || value.cancelled) fail('Pedido indisponível ou cancelado. Confira o rastreio e a etiqueta.', 409);
    if (fingerprint(value) !== expected.fingerprint) fail('Os itens deste pedido mudaram. Abra uma nova conferência.', 409);
    if (fulfillmentDay(value) && !expected.previouslyPacked) fail('O envio deste pedido já foi registrado. Use a reimpressão explícita.', 409);
    return value as ProductionOrder;
  }
  function stationReady(value: any, printer: string) {
    if (!value?.enabled || !value.authDigest || now() - (value.lastSeenAt ?? 0) > 45000) fail('O agente de impressão está desconectado. Abra o Agente GB no computador da impressora.', 409);
    if (!value.printers?.includes(printer)) fail('A impressora selecionada não está disponível nesta estação.', 409);
  }
  const labelRefs = (label: LabelReference) => {
    const parent = db().collection('_staffLabelImports').doc(label.importId);
    return { parent, page: parent.collection('versions').doc(label.revision).collection('pages').doc(String(label.number)) };
  };
  function labelReady(parent: any, page: any, label: LabelReference, barcode: string) {
    if (parent?.state !== 'ready' || parent.revision !== label.revision || page?.state !== 'ready' || page.excluded || page.label?.tracking?.barcode !== barcode)
      fail('A etiqueta foi excluída ou não corresponde mais ao pedido. Atualize a conferência.', 409);
  }
  function queueKey(id: string) { return String(now()).padStart(15, '0') + '-' + id; }
  async function settings(actor: WorkActor) {
    requirePermission(actor, 'checkout.operate');
    const saved = (await settingsRef().get()).data();
    return { passwordConfigured: Boolean(saved?.digest), version: saved?.version ?? 0 };
  }
  async function password(actor: WorkActor, input: any) {
    requirePermission(actor, 'checkout.manage');
    if (typeof input.password !== 'string' || input.password.length < 8 || input.password.length > 128 || !Number.isSafeInteger(input.expectedVersion)) fail('Use uma senha de 8 a 128 caracteres.');
    const salt = random(), digest = (await digestPassword(input.password, salt)).toString('hex');
    await db().runTransaction(async tx => {
      const old = (await tx.get(settingsRef())).data();
      if ((old?.version ?? 0) !== input.expectedVersion) fail('A senha foi alterada por outra pessoa. Atualize as configurações.', 409);
      tx.set(settingsRef(), { salt, digest, version: input.expectedVersion + 1, updatedBy: actor.uid, updatedAt: now() });
      audit(tx, 'password.changed', actor.uid);
    });
  }
  async function bypass(actor: WorkActor, input: any) {
    requirePermission(actor, 'checkout.bypass');
    if (!validId(input.stationId) || typeof input.password !== 'string' || input.password.length > 128) fail('Senha ou estação inválida.');
    deps.limit?.('checkout-password:' + actor.uid, 5, 60000);
    const attempts = db().collection('_workshopCheckoutAttempts').doc(hash(actor.uid));
    const [saved, count, station] = await Promise.all([settingsRef().get(), attempts.get(), stationRef(input.stationId).get()]);
    const config = saved.data();
    if (!station.data()?.enabled) fail('Estação indisponível.', 409);
    if (!config?.digest || !config.salt) fail('A senha de conferência ainda não foi configurada.', 409);
    if ((count.data()?.blockedUntil ?? 0) > now()) fail('Muitas tentativas incorretas. Aguarde antes de tentar novamente.', 429);
    const derived = await digestPassword(input.password, config.salt), expected = Buffer.from(config.digest, 'hex');
    if (expected.length !== derived.length || !timingSafeEqual(expected, derived)) {
      await db().runTransaction(async tx => {
        const old = (await tx.get(attempts)).data();
        const failures = (old?.lastAt ?? 0) >= now() - 10 * 60000 ? (old?.failures ?? 0) + 1 : 1;
        tx.set(attempts, { failures, lastAt: now(), blockedUntil: failures >= 5 ? now() + 10 * 60000 : 0 });
      });
      fail('Senha de conferência incorreta.', 403);
    }
    const id = random(), expiresAt = now() + 15 * 60000;
    await db().runTransaction(async tx => {
      const current = (await tx.get(settingsRef())).data();
      if (current?.version !== config.version) fail('A senha mudou. Tente novamente.', 409);
      tx.set(db().collection(GRANTS).doc(id), { ownerId: actor.uid, stationId: input.stationId, expiresAt, settingsVersion: config.version });
      tx.set(attempts, { failures: 0, lastAt: now(), blockedUntil: 0 });
      audit(tx, 'bypass.authorized', actor.uid, undefined, { stationId: input.stationId, expiresAt });
    });
    return { id, expiresAt };
  }
  async function pair(actor: WorkActor, input: any) {
    requirePermission(actor, 'checkout.manage');
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 80) fail('Informe um nome para a estação.');
    const stationId = random(), code = random(), expiresAt = now() + 10 * 60000;
    await db().runTransaction(async tx => {
      tx.create(stationRef(stationId), { name: input.name.trim(), enabled: true, printers: [], lastSeenAt: 0, createdBy: actor.uid, createdAt: now() });
      tx.create(viewRef(stationId), { id: stationId, name: input.name.trim(), enabled: true, printers: [], lastSeenAt: 0 });
      tx.create(db().collection(PAIRS).doc(hash(code)), { stationId, expiresAt, used: false });
      audit(tx, 'station.created', actor.uid, undefined, { stationId });
    });
    return { stationId, code: code.toUpperCase().match(/.{4}/g)!.join('-'), expiresAt };
  }
  async function revoke(actor: WorkActor, input: any) {
    requirePermission(actor, 'checkout.manage');
    if (!validId(input.id)) fail('Estação inválida.');
    await db().runTransaction(async tx => {
      if (!(await tx.get(stationRef(input.id))).exists) fail('Estação não encontrada.', 404);
      tx.update(stationRef(input.id), { enabled: false, revokedAt: now(), revokedBy: actor.uid });
      tx.update(viewRef(input.id), { enabled: false });
      audit(tx, 'station.revoked', actor.uid, undefined, { stationId: input.id });
    });
  }
  async function scan(actor: WorkActor, input: any) {
    requirePermission(actor, 'checkout.operate');
    if (typeof input.code !== 'string' || !input.code.trim() || input.code.length > 120 || !uuid.test(input.requestId) || !validId(input.stationId) || typeof input.printer !== 'string') fail('Informe um rastreio, estação e impressora válidos.');
    let ref = orderRef(productionOrderId(input.code));
    // Independent reads run concurrently; label/lock validation is still repeated in the transaction.
    const exactBarcode = labelBarcode(input.code);
    const readLabels = new Map<LabelReference, unknown>();
    const [stationDoc, initial, exactMatches] = await Promise.all([
      stationRef(input.stationId).get(), ref.get(),
      exactBarcode ? matchLabelBarcodes(db(), [exactBarcode], false, undefined, readLabels) : Promise.resolve({} as Record<string, LabelReference[]>),
    ]);
    stationReady(stationDoc.data(), input.printer);
    let saved = initial.data();
    let matches = exactBarcode ? exactMatches[exactBarcode] : [];
    if (!saved && !matches.length) {
      const found = await db().collection(PRODUCTION_ORDERS).where('reference', '==', input.code.trim()).limit(2).get();
      if (found.size > 1) fail('Este número identifica mais de um pedido. Bipe o código de rastreio completo.', 409);
      if (found.size) { ref = found.docs[0].ref; saved = found.docs[0].data(); }
    }
    if (saved?.cancelled) fail('Este pedido foi cancelado. Confira a etiqueta antes de continuar.', 409);
    const barcode = saved?.barcode || exactBarcode;
    if (barcode !== exactBarcode) matches = (await matchLabelBarcodes(db(), [barcode], false, undefined, readLabels))[barcode];
    if (!matches.length && saved && fulfillmentDay(saved)) fail('Etiqueta já bipada: pedido já embalado e enviado.' + ((saved.imported ? saved.required?.length : saved.labelCheckout?.units?.length) > 1 ? ' Pertence ao pedido composto ' + (saved.reference || saved.barcode) + ' (' + saved.barcode + ').' : '') + ' Atualmente não há etiqueta ativa para reimprimir. Importe o PDF de etiquetas novamente.', 409);
    if (!matches.length) fail('Nenhum pedido com etiqueta ativa ou etiqueta avulsa corresponde a este código. Confira o rastreio completo e as importações.', 404);
    let order = { ...saved } as ProductionOrder;
    if (!saved?.imported) {
      const manifests = matches.map(label => labelCheckoutManifest(readLabels.get(label)));
      if (manifests.some(item => item.manifest !== manifests[0].manifest)) fail('Há etiquetas com produtos ou quantidades diferentes para este rastreio. Confira as importações antes de embalar.', 409);
      const parsed = manifests[0];
      const checkout = parsed;
      order = { ...(saved ?? initialOrder(barcode, now())), labelCheckout: checkout } as ProductionOrder;
    } else if (!order.required.length || order.required.some(id => !order.unitTitles?.[id])) {
      fail('Este pedido possui dados antigos. Reimporte o XLSX/CSV para identificar cada item da conferência.', 409);
    }
    const id = hash(actor.uid + ':' + input.requestId).slice(0, 32), dest = sessionRef(id);
    return db().runTransaction(async tx => {
      const [existing, current, locked] = await Promise.all([tx.get(dest), tx.get(ref), tx.get(lockRef(ref.id))]);
      if (existing.exists) {
        const previous = session(existing.data(), actor);
        if (previous.orderId !== ref.id || previous.stationId !== input.stationId || previous.printer !== input.printer) fail('A requisição da conferência mudou.', 409);
        return previous;
      }
      const currentValue = current.data();
      if (Boolean(currentValue) !== Boolean(saved) || currentValue?.version !== saved?.version || currentValue?.cancelled) fail('O pedido mudou. Bipe novamente.', 409);
      const active = locked.data();
      if (active?.jobId || (active?.expiresAt ?? 0) > now()) {
        if (!input.fresh && active.ownerId === actor.uid && active.stationId === input.stationId) {
          const previous = (await tx.get(sessionRef(active.sessionId))).data();
          if (previous) return previous as any;
        }
        fail('Este pedido já foi bipado e está em conferência ou impressão em outra estação.' + (unitsOf(order).length > 1 ? ' Pertence ao pedido composto ' + order.reference + ' (' + order.barcode + ').' : ''), 409);
      }
      // Recheck the source inside the transaction before creating a label-only order.
      if (!order.imported) {
        const source = labelRefs(matches[0]);
        const [parent, page] = await Promise.all([tx.get(source.parent), tx.get(source.page)]);
        labelReady(parent.data(), page.data(), matches[0], barcode);
        if (!sourceMatches(order, page.data())) fail('Os produtos da etiqueta mudaram. Bipe novamente.', 409);
      }
      const labelsChanged = JSON.stringify(order.labels) !== JSON.stringify(matches);
      order = { ...order, labels: matches };
      const review = !order.imported && !order.labelCheckout!.reviewed;
      const data = { id, ownerId: actor.uid, orderId: ref.id, reference: order.reference, barcode: order.barcode,
        stationId: input.stationId, printer: input.printer, fingerprint: fingerprint(order),
        units: unitsOf(order), source: order.imported ? 'worksheet' : 'label',
        ...(order.buyerNote ? { buyerNote: order.buyerNote } : {}),
        ...(order.imported ? {} : { labelItems: order.labelCheckout!.items }),
        ...(review ? { quantityReview: order.labelCheckout!.items } : {}), confirmed: [], labels: matches,
        status: fulfillmentDay(order) ? 'packed' : 'checking', previouslyPacked: Boolean(fulfillmentDay(order)),
        expiresAt: now() + SESSION_TTL, version: 1, createdAt: now(), updatedAt: now() };
      if (!order.imported || labelsChanged) tx.set(ref, { ...order, version: order.version + 1 });
      tx.create(dest, data);
      if (!fulfillmentDay(order)) tx.set(lockRef(ref.id), { sessionId: id, ownerId: actor.uid, stationId: input.stationId, expiresAt: data.expiresAt });
      audit(tx, 'checkout.opened', actor.uid, id, { orderId: ref.id, source: data.source });
      return data as CheckoutSession;
    });
  }
  async function preview(actor: WorkActor, input: any) {
    requirePermission(actor, 'checkout.operate');
    if (!validId(input.id) || !validLabel(input.label)) fail('Etiqueta inválida.');
    const value = session((await sessionRef(input.id).get()).data(), actor);
    if (!value.labels.some(label => sameLabel(label, input.label))) fail('A etiqueta não pertence a esta conferência.', 403);
    const source = labelRefs(input.label);
    const [parent, page] = await Promise.all([source.parent.get(), source.page.get()]);
    labelReady(parent.data(), page.data(), input.label, value.barcode);
    const file = deps.bucket().file(`staff-label-imports/${input.label.importId}/${input.label.revision}/${input.label.number}.pdf`);
    const [meta] = await file.getMetadata().catch(() => fail('O arquivo da etiqueta não está mais disponível. Importe o PDF novamente.', 409));
    if (meta.contentType !== 'application/pdf' || Number(meta.size) < 8 || Number(meta.size) > MAX_PDF || !/^\d+$/.test(String(meta.generation))) fail('O arquivo da etiqueta não é válido.', 409);
    const [url] = await file.getSignedUrl({ action: 'read', version: 'v4', expires: now() + 60000, queryParams: { generation: String(meta.generation) } });
    return { url };
  }
  async function quantities(actor: WorkActor, _input: any) {
    requirePermission(actor, 'checkout.operate');
    fail('As quantidades devem ser lidas do PDF. Reprocesse a etiqueta e abra uma nova conferência.', 409);
  }
  async function confirm(actor: WorkActor, input: any) {
    requirePermission(actor, 'checkout.operate');
    if (!validId(input.id) || typeof input.unitId !== 'string') fail('Unidade inválida.');
    await db().runTransaction(async tx => {
      const value = session((await tx.get(sessionRef(input.id))).data(), actor);
      const [order, locked] = await Promise.all([tx.get(orderRef(value.orderId)), tx.get(lockRef(value.orderId))]);
      currentOrder(order.data(), value);
      if (value.quantityReview?.length) fail('Confira as quantidades da etiqueta antes de confirmar as unidades.', 409);
      const retrying = value.status === 'failed';
      if ((!retrying && value.status !== 'checking') || (!retrying && value.expiresAt <= now()) || locked.data()?.sessionId !== value.id || locked.data()?.jobId)
        fail('A conferência expirou ou não pode mais ser alterada. Bipe o pedido novamente.', 409);
      if (!value.units.some(unit => unit.id === input.unitId)) fail('Esta unidade não pertence ao pedido.');
      if (value.confirmed.includes(input.unitId)) return;
      tx.update(sessionRef(value.id), { confirmed: [...value.confirmed, input.unitId], expiresAt: now() + SESSION_TTL, version: value.version + 1, updatedAt: now() });
      tx.update(lockRef(value.orderId), { expiresAt: now() + SESSION_TTL });
      audit(tx, 'unit.confirmed', actor.uid, value.id, { unitId: input.unitId });
    });
  }
  async function verifyQuantity(actor: WorkActor, input: any) {
    requirePermission(actor, 'checkout.operate');
    if (!validId(input.id) || typeof input.unitId !== 'string' || !Number.isSafeInteger(input.quantity) ||
        input.quantity < 0 || !Number.isSafeInteger(input.version)) fail('Quantidade conferida inválida.');
    return db().runTransaction(async tx => {
      const value = session((await tx.get(sessionRef(input.id))).data(), actor);
      const [order, locked] = await Promise.all([tx.get(orderRef(value.orderId)), tx.get(lockRef(value.orderId))]);
      currentOrder(order.data(), value);
      if (value.quantityReview?.length) fail('Confira as quantidades da etiqueta antes de confirmar as unidades.', 409);
      const retrying = value.status === 'failed';
      if ((!retrying && value.status !== 'checking') || (!retrying && value.expiresAt <= now()) ||
          locked.data()?.sessionId !== value.id || locked.data()?.jobId)
        fail('A conferência expirou ou não pode mais ser alterada. Bipe o pedido novamente.', 409);
      const group = checkoutUnitGroups(value.units, value.confirmed).find(row => row.units.some(unit => unit.id === input.unitId));
      if (!group || input.quantity > group.units.length) fail('A quantidade conferida deve estar entre zero e o total do produto.');
      if (group.verified === input.quantity) return value; // Idempotent retry of an already applied absolute count.
      if (input.version !== value.version) fail('A conferência mudou. Confira as quantidades e tente novamente.', 409);
      const members = new Set(group.units.map(unit => unit.id)), checked = new Set(value.confirmed);
      const confirmed = value.confirmed.filter(id => !members.has(id));
      // Preserve already-confirmed IDs where possible. Add/remove only from this group.
      const ordered = [...group.units.filter(unit => checked.has(unit.id)), ...group.units.filter(unit => !checked.has(unit.id))];
      confirmed.push(...ordered.slice(0, input.quantity).map(unit => unit.id));
      const changes = { confirmed, expiresAt: now() + SESSION_TTL, version: value.version + 1, updatedAt: now() };
      tx.update(sessionRef(value.id), changes);
      tx.update(lockRef(value.orderId), { expiresAt: changes.expiresAt });
      audit(tx, 'quantity.verified', actor.uid, value.id, { unitId: input.unitId, previous: group.verified, quantity: input.quantity });
      return { ...value, ...changes };
    });
  }
  async function print(actor: WorkActor, input: any) {
    requirePermission(actor, 'checkout.operate');
    if (!validId(input.id) || !uuid.test(input.requestId) || !validLabel(input.label) || (input.grantId !== undefined && !validId(input.grantId))) fail('Solicitação de impressão inválida.');
    const started = performance.now();
    const id = hash(input.id + ':' + input.requestId).slice(0, 32);
    const [originalDoc, previousDoc] = await Promise.all([sessionRef(input.id).get(), jobRef(id).get()]);
    const original = session(originalDoc.data(), actor);
    if (!original.labels.some(label => sameLabel(label, input.label))) fail('A etiqueta não pertence a esta conferência.');
    // A lost acknowledgement retries the same operation without downloading or printing twice.
    const previousJob = previousDoc.data();
    if (previousJob?.sessionId === original.id && previousJob.ownerId === actor.uid) return { jobId: id };
    const refs = labelRefs(input.label);
    const file = deps.bucket().file(`staff-label-imports/${input.label.importId}/${input.label.revision}/${input.label.number}.pdf`);
    // Fast rejection before preparing an immutable print copy. The transaction below
    // still repeats all authoritative validations, including locks and bypass grants.
    if (!original.units.length || original.quantityReview?.length) fail('Confira as quantidades da etiqueta antes de imprimir.', 409);
    if (!input.reprint && !input.grantId && original.units.length !== 1 &&
        original.units.some(unit => !original.confirmed.includes(unit.id))) fail('Confirme cada unidade antes de imprimir. Ainda há itens pendentes.', 409);
    const [preparedSource, profile, marker] = await Promise.all([
      (async () => {
        const [meta] = await file.getMetadata().catch(() => fail('Não foi possível localizar o PDF da etiqueta no Firebase.', 409));
        const size = Number(meta.size);
        if (meta.contentType !== 'application/pdf' || !Number.isSafeInteger(size) || size < 8 || size > MAX_PDF || !/^\d+$/.test(String(meta.generation))) fail('O arquivo da etiqueta não é válido para impressão.', 409);
        const [source] = await deps.bucket().file(file.name, { generation: String(meta.generation) }).download();
        return { meta, size, source };
      })(),
      db().collection('_staffProfiles').doc(actor.uid).get(),
      db().collection('_staffPdfSettings').doc(STAFF_PDF_PACKING_MARKER_DOC).get(),
    ]);
    const { meta, size, source } = preparedSource;
    const registeredName = profile.data()?.name;
    const packerName = validStaffName(registeredName) ? registeredName.trim() : validStaffName(actor.name) ? actor.name.trim() : fail('Cadastre o nome do funcionário em Equipe antes de imprimir a etiqueta.', 409);
    if (source.length !== size || source.subarray(0, 5).toString() !== '%PDF-' ||
        (typeof meta.metadata?.gbPrintSha256 === 'string' && meta.metadata.gbPrintSha256 !== hash(source)))
      fail('O arquivo da etiqueta não corresponde à importação autorizada.', 409);
    const downloadedAt = performance.now();
    const stamped = await createPackingPrintCopy(deps.bucket(), id, now(), source, packerName, original.units.length, marker.data());
    const stampedAt = performance.now();
    const enqueue = () => db().runTransaction(async tx => {
      const value = session((await tx.get(sessionRef(input.id))).data(), actor);
      const [orderDoc, station, parent, page, existing, locked, grant, config] = await Promise.all([
        tx.get(orderRef(value.orderId)), tx.get(stationRef(value.stationId)), tx.get(refs.parent), tx.get(refs.page), tx.get(jobRef(id)), tx.get(lockRef(value.orderId)),
        input.grantId ? tx.get(db().collection(GRANTS).doc(input.grantId)) : Promise.resolve(undefined), tx.get(settingsRef()),
      ]);
      if (existing.exists) return { jobId: id, createdCopy: false };
      const order = currentOrder(orderDoc.data(), value);
      if (value.quantityReview?.length || (!order.imported && !order.labelCheckout?.reviewed)) fail('Confira as quantidades da etiqueta antes de imprimir.', 409);
      if (!sourceMatches(order, page.data())) fail('Os produtos da etiqueta mudaram. Abra uma nova conferência.', 409);
      stationReady(station.data(), value.printer); labelReady(parent.data(), page.data(), input.label, value.barcode);
      const bypass = grant?.data();
      const skipped = Boolean(input.grantId && can(actor, 'checkout.bypass') && bypass?.ownerId === actor.uid && bypass.stationId === value.stationId && bypass.expiresAt > now() && bypass.settingsVersion === config.data()?.version);
      if (input.grantId && !skipped) fail('A autorização para pular a conferência expirou ou foi revogada.', 403);
      if (fulfillmentDay(order) && !input.reprint) fail('Pedido já embalado. Confirme uma reimpressão para evitar duplicidade.', 409);
      if (input.reprint && !value.previouslyPacked) fail('Esta conferência não é uma reimpressão.', 409);
      const singleUnit = value.units.length === 1;
      if (!input.reprint && !skipped && (!value.units.length || (!singleUnit && value.units.some(unit => !value.confirmed.includes(unit.id))))) fail('Confirme cada unidade antes de imprimir. Ainda há itens pendentes.', 409);
      if (!['checking', 'failed', 'packed'].includes(value.status) || (!input.reprint && value.status !== 'failed' && value.expiresAt <= now())) fail('A impressão atual ainda está pendente ou a conferência expirou.', 409);
      if (value.status === 'failed' && locked.data()?.sessionId !== value.id) fail('A conferência foi substituída. Bipe o pedido novamente.', 409);
      if (locked.data()?.jobId || ((locked.data()?.expiresAt ?? 0) > now() && locked.data()?.sessionId !== value.id)) fail('Já existe uma conferência ou impressão pendente para este pedido.', 409);
      if (original.units.length !== value.units.length || original.fingerprint !== value.fingerprint) fail('Os itens deste pedido mudaram. Abra uma nova conferência.', 409);
      const key = queueKey(id);
      tx.create(jobRef(id), { id, stationId: value.stationId, printer: value.printer, sessionId: value.id, ownerId: actor.uid, orderId: value.orderId,
        label: value.labels.find(label => sameLabel(label, input.label)), barcode: value.barcode, generation: String(meta.generation), ...stamped, packerName, itemCount: value.units.length,
        queueKey: key, state: 'queued', createdAt: now(), expiresAt: now() + SESSION_TTL, reprint: Boolean(input.reprint) });
      tx.create(queueRef(value.stationId, key), { jobId: id });
      tx.update(sessionRef(value.id), { status: 'printing', jobId: id, error: '', bypassed: skipped, version: value.version + 1, updatedAt: now() });
      tx.set(lockRef(value.orderId), { sessionId: value.id, jobId: id, ownerId: actor.uid, stationId: value.stationId, expiresAt: now() + SESSION_TTL });
      audit(tx, skipped ? 'print.bypassed' : input.reprint ? 'print.reprint' : singleUnit ? 'print.single_unit' : 'print.queued', actor.uid, value.id, { jobId: id, ...(skipped ? { grantId: input.grantId } : {}) });
      return { jobId: id, createdCopy: true };
    });
    try {
      const result = await enqueue();
      logEvent("info", "checkout_print_enqueue_timing", { prepareMs: Math.round(downloadedAt - started), stampAndStoreMs: Math.round(stampedAt - downloadedAt), enqueueMs: Math.round(performance.now() - stampedAt), totalMs: Math.round(performance.now() - started) });
      if (!result.createdCopy) await deletePackingPrintCopy(deps.bucket(), stamped.printCopy);
      return { jobId: result.jobId };
    } catch (error) {
      // A lost transaction acknowledgement may have committed. Do not delete the
      // winning copy unless the job is known to be absent or points elsewhere.
      try {
        const committed = (await jobRef(id).get()).data();
        if (committed?.printCopy?.path !== stamped.printCopy.path) await deletePackingPrintCopy(deps.bucket(), stamped.printCopy);
      } catch { /* Daily maintenance removes abandoned copies. */ }
      throw error;
    }
  }
  async function refresh(actor: WorkActor, input: any) {
    requirePermission(actor, 'checkout.operate');
    if (!validId(input.id)) fail('Conferência inválida.');
    await db().runTransaction(async tx => {
      const value = session((await tx.get(sessionRef(input.id))).data(), actor);
      if (!value.jobId || value.status !== 'printing') return;
      const job = (await tx.get(jobRef(value.jobId))).data();
      if (!job || ((job.state === 'queued' ? job.expiresAt : job.leaseExpiresAt) ?? Infinity) > now()) return;
      const state = job.state === 'queued' ? 'failed' : 'uncertain';
      const error = state === 'failed' ? 'A estação não recebeu a tarefa. Verifique o agente e tente novamente.' : 'Não foi possível confirmar a impressão. Confira fisicamente antes de reimprimir.';
      if (job.state === 'queued') { tx.delete(queueRef(job.stationId, job.queueKey)); tx.update(lockRef(value.orderId), { jobId: null }); }
      tx.update(jobRef(value.jobId), { state, error });
      tx.update(sessionRef(value.id), { status: state, error, expiresAt: now() + SESSION_TTL, updatedAt: now(), version: value.version + 1 });
    });
  }
  async function cancel(actor: WorkActor, input: any) {
    requirePermission(actor, 'checkout.operate');
    if (!validId(input.id)) fail('Conferência inválida.');
    await db().runTransaction(async tx => {
      const value = session((await tx.get(sessionRef(input.id))).data(), actor);
      const job = value.jobId ? (await tx.get(jobRef(value.jobId))).data() : undefined;
      const locked = (await tx.get(lockRef(value.orderId))).data();
      if (job && ['claimed', 'printing', 'uncertain'].includes(job.state)) fail('A impressão pode estar em andamento. Solicite a conferência de um responsável.', 409);
      if (job?.state === 'queued') { tx.delete(queueRef(job.stationId, job.queueKey)); tx.update(jobRef(value.jobId!), { state: 'cancelled' }); }
      if (locked?.sessionId === value.id) tx.delete(lockRef(value.orderId));
      tx.update(sessionRef(value.id), { status: 'cancelled', updatedAt: now(), version: value.version + 1 });
      audit(tx, 'checkout.cancelled', actor.uid, value.id);
    });
  }
  async function resolve(actor: WorkActor, input: any) {
    requirePermission(actor, 'checkout.manage');
    if (!validId(input.id) || typeof input.printed !== 'boolean' || typeof input.reason !== 'string' || input.reason.trim().length < 3 || input.reason.length > 500) fail('Descreva a conferência física da impressão.');
    await db().runTransaction(async tx => {
      const value = session((await tx.get(sessionRef(input.id))).data(), actor, true);
      if (value.status !== 'uncertain' || !value.jobId) fail('Esta impressão não está aguardando conferência.', 409);
      const [job, orderDoc, locked, station] = await Promise.all([tx.get(jobRef(value.jobId)), tx.get(orderRef(value.orderId)), tx.get(lockRef(value.orderId)), tx.get(stationRef(value.stationId))]);
      if (job.data()?.state !== 'uncertain') fail('A tarefa foi atualizada. Confira novamente.', 409);
      const order = orderDoc.data() as ProductionOrder;
      if (input.printed) {
        currentOrder(order, value);
        const source = labelRefs(job.data()!.label);
        const [parent, page] = await Promise.all([tx.get(source.parent), tx.get(source.page)]);
        labelReady(parent.data(), page.data(), job.data()!.label, value.barcode);
        if (!sourceMatches(order, page.data())) fail('Os produtos da etiqueta mudaram. Confira a importação antes de embalar.', 409);
        const complete = await preparePhysicalCompletion(db(), tx, { ...order, id: value.orderId }, actor.uid, now(), 'checkout', page.data()?.label?.products ?? [], productionDay(now()), value.jobId);
        complete();
        tx.update(sessionRef(value.id), { status: 'packed', previouslyPacked: true, error: '', updatedAt: now(), version: value.version + 1 });
        if (locked.data()?.sessionId === value.id) tx.delete(lockRef(value.orderId));
      } else {
        const retryable = trackedOrder(order) && !order.cancelled && fingerprint(order) === value.fingerprint;
        tx.update(sessionRef(value.id), { status: retryable ? 'failed' : 'cancelled', error: retryable ? 'Impressão não realizada, confirmada pelo responsável. Pode tentar novamente.' : 'Conferência cancelada: o pedido mudou ou foi excluído.', expiresAt: now() + SESSION_TTL, updatedAt: now(), version: value.version + 1 });
        if (locked.data()?.sessionId === value.id) {
          if (retryable) tx.update(lockRef(value.orderId), { jobId: null, expiresAt: now() + SESSION_TTL });
          else tx.delete(lockRef(value.orderId));
        }
      }
      tx.update(jobRef(value.jobId), { state: input.printed ? 'accepted' : 'cancelled', resolvedBy: actor.uid, resolvedAt: now(), reason: input.reason.trim() });
      if (station.data()?.activeJobId === value.jobId) tx.update(stationRef(value.stationId), { activeJobId: null });
      audit(tx, 'print.resolved', actor.uid, value.id, { jobId: value.jobId, printed: input.printed, reason: input.reason.trim() });
    });
  }
  async function pairAgent(input: any) {
    if (typeof input.code !== 'string' || !/^[a-f0-9-]{32,40}$/i.test(input.code) || input.platform !== 'win32' || typeof input.deviceName !== 'string' || input.deviceName.length > 100) fail('Código de pareamento inválido.');
    const list = printers(input.printers), pairRef = db().collection(PAIRS).doc(hash(input.code.replaceAll('-', '').toLowerCase()));
    const secret = randomBytes(32).toString('base64url');
    const stationId = await db().runTransaction(async tx => {
      const pair = (await tx.get(pairRef)).data();
      if (!pair || pair.used || pair.expiresAt <= now()) fail('Código inválido, expirado ou já utilizado.', 403);
      const station = (await tx.get(stationRef(pair.stationId))).data();
      if (!station?.enabled || station.authDigest) fail('Esta estação não está disponível para pareamento.', 409);
      tx.update(stationRef(pair.stationId), { authDigest: hash(secret), deviceName: input.deviceName, platform: 'win32', printers: list, lastSeenAt: now() });
      tx.update(viewRef(pair.stationId), { printers: list, lastSeenAt: now() });
      tx.update(pairRef, { used: true, usedAt: now() });
      return pair.stationId;
    });
    return { stationId, token: stationId + '.' + secret };
  }
  async function authenticate(token: unknown) {
    if (typeof token !== 'string' || !/^[a-f0-9]{32}\.[A-Za-z0-9_-]{43}$/.test(token)) fail('Agente não autorizado.', 401);
    const [id, secret] = (token as string).split('.');
    const station = (await stationRef(id).get()).data();
    const actual = Buffer.from(hash(secret), 'hex'), expected = Buffer.from(station?.authDigest ?? '', 'hex');
    if (!station?.enabled || actual.length !== expected.length || !timingSafeEqual(actual, expected)) fail('Estação revogada ou não autorizada.', 401);
    return id;
  }
  async function heartbeat(id: string, input: any) {
    const list = printers(input.printers);
    await db().runTransaction(async tx => {
      const station = (await tx.get(stationRef(id))).data();
      if (!station?.enabled) fail('Estação revogada.', 401);
      const job = station.activeJobId ? (await tx.get(jobRef(station.activeJobId))).data() : undefined;
      tx.update(stationRef(id), { printers: list, lastSeenAt: now() });
      tx.update(viewRef(id), { printers: list, lastSeenAt: now() });
      if (job && ['claimed', 'printing'].includes(job.state) && typeof input.claimToken === 'string' && hash(input.claimToken) === job.claimDigest)
        tx.update(jobRef(station.activeJobId), { leaseExpiresAt: now() + LEASE });
    });
  }
  async function next(id: string, input: any): Promise<{ job: { id: string; printer: string; sha256: string; bytes: number; state: string } | null; blocked?: boolean; file?: Awaited<ReturnType<typeof file>> }> {
    if (typeof input.claimToken !== 'string' || !/^[a-f0-9]{64}$/.test(input.claimToken)) fail('Identificador da tarefa inválido.');
    const station = (await stationRef(id).get()).data();
    const queued = station?.activeJobId ? undefined : (await stationRef(id).collection('queue').orderBy('__name__').limit(1).get()).docs[0];
    const target = station?.activeJobId ?? queued?.data()?.jobId;
    if (!validId(target)) return { job: null };
    const result = await db().runTransaction(async tx => {
      const [doc, current] = await Promise.all([tx.get(jobRef(target)), tx.get(stationRef(id))]);
      const job = doc.data(), device = current.data();
      if (!device?.enabled) fail('Estação revogada.', 401);
      if (!job || job.stationId !== id) { if (queued) tx.delete(queued.ref); return { job: null }; }
      // A completed uncertain attempt blocks only that order, not the whole station.
      // Keep lease-expiry uncertainty bound until the agent acknowledges or a manager resolves it.
      if (['accepted', 'failed', 'cancelled'].includes(job.state) || (job.state === 'uncertain' && job.finishedAt)) {
        if (device.activeJobId === target) tx.update(stationRef(id), { activeJobId: null });
        if (queued) tx.delete(queued.ref);
        return { job: null };
      }
      if (job.state !== 'queued') {
        if (job.claimDigest !== hash(input.claimToken)) return { blocked: true, job: null };
        return { job: { id: target, printer: job.printer, sha256: job.sha256, bytes: job.bytes, state: job.state }, source: job };
      }
      if (device.activeJobId && device.activeJobId !== target) return { job: null };
      const missingPrinter = !device.printers?.includes(job.printer);
      // A printer can disappear after enqueue (USB disconnect, renamed queue).
      // An unclaimed job has never reached the spooler; fail just that job
      // instead of throwing on every poll and blocking all following labels.
      if (job.expiresAt <= now() || missingPrinter) {
        const value = (await tx.get(sessionRef(job.sessionId))).data();
        const locked = (await tx.get(lockRef(job.orderId))).data();
        const error = missingPrinter ? 'A impressora selecionada não está disponível na estação. Confira o agente e a impressora antes de tentar novamente.' : 'A estação não recebeu a tarefa a tempo. Confira o agente e tente novamente.';
        tx.update(jobRef(target), { state: 'failed', error });
        tx.delete(queueRef(id, job.queueKey));
        if (value?.jobId === target) tx.update(sessionRef(job.sessionId), { status: 'failed', error, expiresAt: now() + SESSION_TTL, version: value.version + 1 });
        if (locked?.jobId === target) tx.update(lockRef(job.orderId), { jobId: null, expiresAt: now() + SESSION_TTL });
        return { job: null };
      }
      tx.update(jobRef(target), { state: 'claimed', claimDigest: hash(input.claimToken), leaseExpiresAt: now() + LEASE, claimedAt: now() });
      tx.update(stationRef(id), { activeJobId: target, lastSeenAt: now() });
      tx.delete(queueRef(id, job.queueKey));
      return { job: { id: target, printer: job.printer, sha256: job.sha256, bytes: job.bytes, state: 'claimed' }, source: { ...job, state: 'claimed' } };
    });
    // Opt-in for newer agents. Sign only after the claim is committed; old agents
    // retain the separate /file endpoint and its existing permission checks.
    const { source, ...publicResult } = result;
    if (input.includeFile === true && source && publicResult.job && ['claimed', 'printing'].includes(publicResult.job.state)) {
      try { return { ...publicResult, file: await fileForJob(source) }; }
      catch { /* The separate /file call retries and reports the actual failure. */ }
    }
    return { ...publicResult, file: undefined };
  }
  async function ownedJob(id: string, input: any) {
    if (!validId(input.id) || typeof input.claimToken !== 'string') fail('Tarefa inválida.');
    const value = (await jobRef(input.id).get()).data();
    if (!value || value.stationId !== id || value.claimDigest !== hash(input.claimToken)) fail('Tarefa não autorizada.', 403);
    return value;
  }
  async function file(id: string, input: any) {
    const job = await ownedJob(id, input);
    if (!['claimed', 'printing'].includes(job.state)) fail('A tarefa não está liberada para impressão.', 409);
    return fileForJob(job);
  }
  async function fileForJob(job: FirebaseFirestore.DocumentData) {
    const refs = labelRefs(job.label);
    // Download from Storage directly; sign concurrently with verification, but never return
    // the URL unless both the authenticated claim and the current archive page are valid.
    const path = job.printCopy?.path ?? `staff-label-imports/${job.label.importId}/${job.label.revision}/${job.label.number}.pdf`;
    const generation = job.printCopy?.generation ?? job.generation;
    const [parent, page, [url]] = await Promise.all([refs.parent.get(), refs.page.get(),
      deps.bucket().file(path, { generation }).getSignedUrl({ action: 'read', version: 'v4', expires: now() + 60000, queryParams: { generation } })]);
    labelReady(parent.data(), page.data(), job.label, job.barcode);
    return { url, bytes: job.bytes, sha256: job.sha256 };
  }
  async function start(id: string, input: any) {
    const previous = await ownedJob(id, input), refs = labelRefs(previous.label);
    await db().runTransaction(async tx => {
      const [doc, station, value, parent, page, orderDoc] = await Promise.all([tx.get(jobRef(input.id)), tx.get(stationRef(id)), tx.get(sessionRef(previous.sessionId)), tx.get(refs.parent), tx.get(refs.page), tx.get(orderRef(previous.orderId))]);
      const job = doc.data();
      if (!station.data()?.enabled || job?.claimDigest !== hash(input.claimToken) || !['claimed', 'printing'].includes(job.state)) fail('A tarefa foi revogada ou não está liberada.', 409);
      labelReady(parent.data(), page.data(), job.label, job.barcode);
      const order = currentOrder(orderDoc.data(), value.data());
      if (!sourceMatches(order, page.data())) fail('Os produtos da etiqueta mudaram. Abra uma nova conferência.', 409);
      if (job.leaseExpiresAt <= now()) fail('A autorização da impressora expirou. Confira a tarefa no painel.', 409);
      tx.update(jobRef(input.id), { state: 'printing', leaseExpiresAt: now() + LEASE, startedAt: job.startedAt ?? now() });
    });
  }
  async function finish(id: string, input: any) {
    if (!['accepted', 'failed', 'uncertain'].includes(input.outcome) || (input.receipt !== undefined && (typeof input.receipt !== 'string' || input.receipt.length > 200))) fail('Resultado de impressão inválido.');
    const previous = await ownedJob(id, input), refs = labelRefs(previous.label);
    const result = await db().runTransaction(async tx => {
      const [doc, device, sessionDoc, orderDoc, parent, page, locked] = await Promise.all([
        tx.get(jobRef(input.id)), tx.get(stationRef(id)), tx.get(sessionRef(previous.sessionId)), tx.get(orderRef(previous.orderId)), tx.get(refs.parent), tx.get(refs.page), tx.get(lockRef(previous.orderId)),
      ]);
      const job = doc.data(), value = sessionDoc.data() as CheckoutSession, order = orderDoc.data() as ProductionOrder;
      if (!device.data()?.enabled || job?.claimDigest !== hash(input.claimToken)) fail('Tarefa não autorizada.', 403);
      if (['accepted', 'failed', 'cancelled'].includes(job.state)) return { outcome: job.state };
      if (!['claimed', 'printing', 'uncertain'].includes(job.state)) fail('Esta tarefa já foi resolvida. Não imprima novamente.', 409);
      if (input.outcome === 'accepted' && !job.startedAt) fail('A impressão não foi iniciada pelo agente.', 409);
      const valid = parent.data()?.state === 'ready' && parent.data()?.revision === job.label.revision && page.data()?.state === 'ready' && !page.data()?.excluded &&
        page.data()?.label?.tracking?.barcode === job.barcode && trackedOrder(order) && !order.cancelled && sourceMatches(order, page.data()) && fingerprint(order) === (value as any).fingerprint;
      const spool = windowsSpoolReceipt(input.spool, { id: input.id, printer: job.printer });
      const submission = sumatraPrintReceipt(input.submission, { id: input.id, printer: job.printer, sha256: job.sha256 });
      const outcome = input.outcome === 'accepted' && (!valid || (!spool && !submission)) ? 'uncertain' : input.outcome;
      const error = input.outcome === 'accepted' && !spool && !submission ? 'O agente não confirmou o envio da etiqueta. Confira fisicamente a impressão deste pedido antes de tentar novamente. Outros pedidos podem continuar sendo bipados.' : outcome === 'failed' ? 'A etiqueta não foi enviada à impressora. Confira o agente e tente novamente.' : outcome === 'uncertain' ? 'Confira fisicamente a impressão antes de tentar novamente. O pedido não foi marcado como embalado.' : '';
      const complete = outcome === 'accepted' ? await preparePhysicalCompletion(db(), tx, { ...order, id: job.orderId }, job.ownerId, now(), 'checkout', page.data()?.label?.products ?? [], productionDay(now()), input.id) : undefined;
      tx.update(jobRef(input.id), { state: outcome, error, finishedAt: now(), ...(input.receipt ? { receipt: input.receipt } : {}), ...(spool ? { spool } : {}), ...(submission ? { submission } : {}) });
      tx.update(sessionRef(job.sessionId), { status: outcome === 'accepted' ? 'packed' : outcome, ...(outcome === 'accepted' ? { previouslyPacked: true } : {}), error, expiresAt: now() + SESSION_TTL, updatedAt: now(), version: value.version + 1 });
      if (outcome === 'accepted') {
        complete!();
        if (locked.data()?.sessionId === job.sessionId) tx.delete(lockRef(job.orderId));
      } else if (outcome === 'failed' && locked.data()?.sessionId === job.sessionId) tx.update(lockRef(job.orderId), { jobId: null, expiresAt: now() + SESSION_TTL });
      if (device.data()?.activeJobId === input.id) tx.update(stationRef(id), { activeJobId: null });
      audit(tx, 'print.' + outcome, job.ownerId, job.sessionId, { jobId: input.id, stationId: id });
      return { outcome };
    });
    if (['accepted', 'failed', 'cancelled', 'uncertain'].includes(result.outcome)) await deletePackingPrintCopy(deps.bucket(), previous.printCopy);
    return result;
  }
  return { settings, password, bypass, pair, revoke, scan, preview, quantities, confirm, verifyQuantity, print, refresh, cancel, resolve, pairAgent, authenticate, heartbeat, next, file, start, finish };
}

export function workshopCheckoutRouter(deps: Dependencies) {
  const router = express.Router(), service = workshopCheckoutService(deps);
  router.get('/agent-download', (_req, res, next) => {
    try { requirePermission(res.locals.user, 'checkout.manage'); res.type('application/zip').attachment('gb-print-agent-windows.zip').send(Buffer.from(WORKSHOP_PRINT_AGENT_PACKAGE, 'base64')); } catch (error) { next(error); }
  });
  for (const name of ['settings', 'password', 'bypass', 'pair', 'revoke', 'scan', 'preview', 'quantities', 'confirm', 'verifyQuantity', 'print', 'refresh', 'cancel', 'resolve'] as const)
    router.post('/' + name, (req, res, next) => {
      const started = performance.now();
      void service[name](res.locals.user, req.body ?? {}).then(result => {
        if (name === 'scan') logEvent('info', 'checkout_scan_timing', { totalMs: Math.round(performance.now() - started) });
        res.json(result ?? { ok: true });
      }).catch(next);
    });
  return router;
}
export function workshopPrintAgentRouter(deps: Dependencies) {
  const router = express.Router(), service = workshopCheckoutService(deps);
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'private,no-store'); next(); });
  router.post('/pair', (req, res, next) => {
    try { deps.limit?.('print-agent-pair:' + (req.ip || req.socket.remoteAddress), 10, 60000); }
    catch (error) { next(error); return; }
    void service.pairAgent(req.body ?? {}).then(result => res.json(result)).catch(next);
  });
  router.use((req, res, next) => {
    void service.authenticate(req.get('authorization')?.replace(/^Bearer /, '')).then(id => {
      deps.limit?.('print-agent:' + id, 600, 60000); res.locals.stationId = id; next();
    }).catch(next);
  });
  for (const name of ['heartbeat', 'next', 'file', 'start', 'finish'] as const) router.post('/' + name, (req, res, next) => {
    void service[name](res.locals.stationId, req.body ?? {}).then(result => {
      res.json(result ?? { ok: true });
    }).catch(next);
  });
  return router;
}
