import { assertImportDraftActive } from './workshopImportDraft.js';
import { preparePhysicalCompletion } from './workshopPhysicalCompletion.js';
import { readActiveLabelIndex } from './workshopActiveLabels.js';
import { MANUAL_ORDERS } from '../lib/workshopManualOrders.js';
import { touchManualDesigns } from './workshopManualSignals.js';
import { readManualDesignMetrics, readManualDesignDetails } from './workshopManualMetrics.js';
import express from 'express';
import { createHash } from 'node:crypto';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { OperationsError, validDay } from '../lib/operations.js';
import { labelBarcode, type LabelReference } from '../lib/staffLabelTracking.js';
import { isStaffPdfMarketplace } from '../lib/staffPdfMarketplace.js';
import { PRODUCTION_ORDERS, PRODUCTION_EVENTS, productionDay, productionOpen, validProductionUnit, validBuyerNote, type ProductionOrder, type ProductionImportOrder } from '../lib/workshopProduction.js';
import { matchLabelBarcodes } from './staffLabelTracking.js';
import type { WorkActor } from './workRouter.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const productionOrderId = (barcode: string) => hash(labelBarcode(barcode));
export const productionLabelKey = (ref: Pick<LabelReference, 'importId' | 'revision' | 'number'>) => JSON.stringify([ref.importId, ref.revision, ref.number]);
export function initialOrder(barcode: string, now: number): Omit<ProductionOrder, 'id'> {
  return { barcode, reference: barcode, dueDay: null, required: [], completed: {}, imported: false,
    productionComplete: false, producedAt: null, packedDay: null, shippedDay: null, cancelled: false,
    labels: [], excludedLabels: [], open: true, lastEventDay: productionDay(now), version: 0 };
}
export function finishOrder(order: Omit<ProductionOrder, 'id'>, now: number) {
  order.productionComplete = order.required.length > 0 ? order.required.every(key => Number.isFinite(order.completed[key])) : Number.isFinite(order.productionConfirmation?.at);
  if (order.productionComplete && order.producedAt === null)
    order.producedAt = Math.max(...order.required.map(key => order.completed[key]));
  order.open = productionOpen(order);
  order.lastEventDay = productionDay(now);
  order.version++;
  return order;
}
export function productionBinding(input: unknown, barcode: unknown) {
  if (!validProductionUnit(input) || input.barcode !== labelBarcode(typeof barcode === 'string' ? barcode : '')) return;
  return { orderId: productionOrderId(input.barcode), unitId: hash(input.unitKey), barcode: input.barcode };
}
export async function importProductionOrders(db: Firestore, input: unknown, now = Date.now(), sourceId?: unknown) {
  if (!Array.isArray(input) || !input.length || input.length > 25) throw new OperationsError('Importação de produção inválida.');
  const orders = input as ProductionImportOrder[];
  if (orders.some(order => !order || typeof order.barcode !== 'string' || labelBarcode(order.barcode) !== order.barcode || !order.barcode ||
    typeof order.reference !== 'string' || order.reference.length > 120 ||
    (order.buyerNote !== undefined && !validBuyerNote(order.buyerNote)) ||
    !(order.dueDay === null || validDay(order.dueDay)) ||
    !(order.marketplace === undefined || isStaffPdfMarketplace(order.marketplace)) ||
    !Array.isArray(order.units) || !order.units.length || order.units.length > 1000 || new Set(order.units).size !== order.units.length ||
    order.units.some(unit => !validProductionUnit({ barcode: order.barcode, unitKey: unit }))) ||
    new Set(orders.map(order => order.barcode)).size !== orders.length) throw new OperationsError('Dados de produção inválidos.');
  const labels = await matchLabelBarcodes(db, orders.map(order => order.barcode), true);
  await db.runTransaction(async tx => {
    if (sourceId !== undefined) await assertImportDraftActive(db, tx, sourceId);
    const refs = orders.map(order => db.collection(PRODUCTION_ORDERS).doc(productionOrderId(order.barcode)));
    const saved = await Promise.all(refs.map(ref => tx.get(ref)));
    const shared = await Promise.all(orders.map(order => tx.get(db.collection('_workshopManualOrders').doc(productionOrderId(order.barcode)))));
    let changed = false;
    orders.forEach((input, index) => {
      if (shared[index].data()?.worksheet) return;
      const old = saved[index].data() as Omit<ProductionOrder, 'id'> | undefined;
      const unitTitles = { ...(old?.unitTitles ?? {}) };
      for (const key of input.units) {
        try { const title = JSON.parse(key)?.[0]; if (typeof title === 'string' && title.trim()) unitTitles[hash(key)] = title.trim().slice(0, 500); } catch { /* Old imports need their original worksheet to identify units. */ }
      }
      const provenance = typeof sourceId === 'string' ? {
        importSource: old?.importSource ?? sourceId,
        ...(old?.importSourceConflict || (old?.importSource && old.importSource !== sourceId) ||
          (old?.imported && !old.importSource && shared[index].data()?.worksheetSource !== sourceId) ? { importSourceConflict: true } : {}),
      } : old?.importSource ? { importSourceConflict: true } : {};
      const order = { ...(old ?? initialOrder(input.barcode, now)), ...provenance, reference: input.reference,
        unitTitles,
        ...(input.buyerNote === undefined ? {} : { buyerNote: input.buyerNote }),
        dueDay: input.dueDay, imported: true,
        required: [...new Set([...(old?.required ?? []), ...input.units.map(hash)])],
        ...(input.marketplace ? { marketplace: input.marketplace } : {}),
      };
      if (order.required.length > 4000) throw new OperationsError('Este pedido excede o limite de itens de produção.');
      // A completed physical order must not become pending merely because
      // the original spreadsheet is imported after its label was scanned.
      if (old?.productionConfirmation) order.completed = { ...order.completed, ...Object.fromEntries(order.required.filter(id => !Number.isFinite(order.completed[id])).map(id => [id, old.productionConfirmation!.at])) };
      const lot = shared[index].data();
      if (order.required.length === 1 && lot?.barcode === input.barcode && Number.isFinite(lot.lotUnboundAt) &&
        !Number.isFinite(order.completed[order.required[0]]))
        order.completed = { ...order.completed, [order.required[0]]: lot.lotUnboundAt };

      if (labels[input.barcode].length) { order.labels = labels[input.barcode]; order.cancelled = false; }
      if (old?.imported && old.importSource === order.importSource && old.importSourceConflict === order.importSourceConflict && old.reference === order.reference && old.dueDay === order.dueDay &&
        old.marketplace === order.marketplace && old.buyerNote === order.buyerNote && old.cancelled === order.cancelled &&
        JSON.stringify(old.required) === JSON.stringify(order.required) && JSON.stringify(old.completed) === JSON.stringify(order.completed) && JSON.stringify(old.labels) === JSON.stringify(order.labels) &&
        JSON.stringify(old.unitTitles ?? {}) === JSON.stringify(unitTitles)) return;
      changed = true;
      tx.set(refs[index], finishOrder(order, now));
    });
    if (changed) touchManualDesigns(db, tx);
  });
}
export type ProductionBinding = NonNullable<ReturnType<typeof productionBinding>>;
export const productionEventId = (batchId: string, fingerprint: string) => hash(JSON.stringify([batchId, fingerprint]));
/** A durable receipt is stored in the existing archive transaction. PDF bytes and recipes stay unchanged. */
export function newProductionEvent(batchId: string, fingerprint: string, bindings: ProductionBinding[], now: number) {
  return { batchId, fingerprint, units: [...new Map(bindings.map(unit => [unit.orderId + unit.unitId, unit])).values()],
    state: 'pending', cursor: 0, createdAt: now };
}
/** Receipts for exact tracking codes, independent of the editor/worksheet that generated the PDF. */
export type LotLabel = { barcode: string; documentId?: string; unbound?: boolean };
export function newLotLabelEvent(batchId: string, labels: LotLabel[], actorId: string, now: number) {
  const grouped = new Map<string, LotLabel>();
  for (const label of labels) {
    const old = grouped.get(label.barcode);
    grouped.set(label.barcode, { ...old, ...label, ...(old?.unbound || label.unbound ? { unbound: true } : {}) });
  }
  return { kind: 'lot-labels', batchId, labels: [...grouped.values()], actorId, state: 'pending', cursor: 0, createdAt: now };
}
export function newProductionExclusionEvent(pages: { barcode: string; key: string }[], now: number) {
  return { kind: 'exclusion', pages, state: 'pending', cursor: 0, createdAt: now };
}
/** Bounded and idempotent. Receipts survive the source PDFs' retention and can be retried by the panel. */
export async function applyProductionEvent(db: Firestore, id: string, now = Date.now()) {
  const ref = db.collection(PRODUCTION_EVENTS).doc(id);
  for (let block = 0; block < 3; block++) {
    const more = await db.runTransaction(async tx => {
      const event = (await tx.get(ref)).data();
      if (!event || event.state !== 'pending') return false;
      if (event.kind === 'lot-labels') {
        const selected = (event.labels as LotLabel[]).slice(event.cursor, event.cursor + 100);
        const refs = selected.map(label => db.collection(MANUAL_ORDERS).doc(productionOrderId(label.barcode)));
        const [saved, orders] = await Promise.all([
          Promise.all(refs.map(item => tx.get(item))),
          Promise.all(selected.map(label => label.unbound ? tx.get(db.collection(PRODUCTION_ORDERS).doc(productionOrderId(label.barcode))) : Promise.resolve(undefined))),
        ]);
        selected.forEach((label, index) => {
          const old = saved[index].data();
          const at = Math.min(old?.lotCompletedAt ?? Infinity, event.createdAt);
          const manual = label.documentId && (!Number.isFinite(old?.completedAt) || !Number.isFinite(old?.lotCompletedAt));
          tx.set(refs[index], {
            barcode: label.barcode, lotCompletedAt: at,
            ...(label.unbound ? { lotUnboundAt: Math.min(old?.lotUnboundAt ?? Infinity, event.createdAt) } : {}),
            ...(!Number.isFinite(old?.lotCompletedAt) ? { batchId: event.batchId } : {}),
            ...(manual ? { completedAt: old?.completionSource && Number.isFinite(old.completedAt) ? Math.min(old.completedAt, event.createdAt) : event.createdAt, completedBy: old?.completionSource && Number.isFinite(old.completedAt) && old.completedAt <= event.createdAt ? old.completedBy ?? event.actorId : event.actorId, batchId: event.batchId, documentId: label.documentId, pendingManualBatchId: null, ...(old?.worksheet ? { worksheetPending: false } : {}) } : {}),
          }, { merge: true });
          // A PDF outside the worksheet can identify an individual unit only when the order has exactly one.
          const order = orders[index]?.data() as Omit<ProductionOrder, 'id'> | undefined;
          if (order?.barcode === label.barcode && order.required?.length === 1 && !order.productionComplete) {
            const unit = order.required[0];
            tx.set(db.collection(PRODUCTION_ORDERS).doc(productionOrderId(label.barcode)), finishOrder({ ...order, completed: { ...order.completed, [unit]: event.createdAt } }, now));
          }
        });
        if (selected.length) touchManualDesigns(db, tx);
        const cursor = event.cursor + selected.length, pending = cursor < event.labels.length;
        tx.update(ref, { cursor, state: pending ? 'pending' : 'done', ...(pending ? {} : { appliedAt: now, labels: [] }) });
        return pending;
      }
      if (event.kind === 'exclusion') {
        const selected = event.pages.slice(event.cursor, event.cursor + 100);
        const apply = await prepareProductionExclusions(tx, db, selected, now);
        apply();
        const cursor = event.cursor + selected.length, pending = cursor < event.pages.length;
        tx.update(ref, { cursor, state: pending ? 'pending' : 'done', ...(pending ? {} : { appliedAt: now, pages: [] }) });
        return pending;
      }
      const selection = (event.units as ProductionBinding[]).slice(event.cursor, event.cursor + 100);
      const groups = new Map<string, ProductionBinding[]>();
      for (const unit of selection) groups.set(unit.orderId, [...(groups.get(unit.orderId) ?? []), unit]);
      const entries = [...groups];
      const saved = await Promise.all(entries.map(([id]) => tx.get(db.collection(PRODUCTION_ORDERS).doc(id))));
      entries.forEach(([id, units], index) => {
        const old = saved[index].data() as Omit<ProductionOrder, 'id'> | undefined;
        const order = { ...(old ?? initialOrder(units[0].barcode, now)), completed: { ...(old?.completed ?? {}) } };
        for (const unit of units) order.completed[unit.unitId] = Math.min(order.completed[unit.unitId] ?? Infinity, event.createdAt);
        if (Object.keys(order.completed).length > 4000) throw new OperationsError('Pedido com muitos registros de produção.');
        tx.set(db.collection(PRODUCTION_ORDERS).doc(id), finishOrder(order, now));
      });
      if (selection.length) touchManualDesigns(db, tx);
      const cursor = event.cursor + selection.length;
      const pending = cursor < event.units.length;
      tx.update(ref, { cursor, state: pending ? 'pending' : 'done', ...(pending ? {} : { appliedAt: now, units: [] }) });
      return pending;
    });
    if (!more) break;
  }
}
export async function reconcileProduction(db: Firestore, now = Date.now()) {
  const pending = await db.collection(PRODUCTION_EVENTS).where('state', '==', 'pending').limit(3).get();
  for (const event of pending.docs) await applyProductionEvent(db, event.id, now);
}
/** Read before any writes in the label-exclusion transaction. Adds no PDF processing. */
export async function prepareProductionExclusions(tx: Transaction, db: Firestore, pages: { barcode: string; key: string }[], now: number) {
  const groups = new Map<string, string[]>();
  for (const page of pages) if (page.barcode) {
    const id = productionOrderId(page.barcode);
    groups.set(id, [...(groups.get(id) ?? []), page.key]);
  }
  const entries = [...groups], docs = await Promise.all([...groups.keys()].map(id => tx.get(db.collection(PRODUCTION_ORDERS).doc(id))));
  return () => { if (entries.length) touchManualDesigns(db, tx); entries.forEach(([id, keys], index) => {
    const old = docs[index].data() as Omit<ProductionOrder, 'id'> | undefined;
    if (!old) return;
    const excludedLabels = [...new Set([...old.excludedLabels, ...keys])];
    const cancelled = old.labels.length > 0 && old.labels.every(label => excludedLabels.includes(productionLabelKey(label)));
    tx.set(db.collection(PRODUCTION_ORDERS).doc(id), finishOrder({ ...old, excludedLabels, cancelled }, now));
  }); };
}
/** Refreshes only live label references; production, dates and packing receipts are untouched. */
export async function syncProductionLabels(db: Firestore, input: any = {}) {
  if (input.cursor !== undefined && (typeof input.cursor !== 'string' || !/^[a-f0-9]{64}$/.test(input.cursor))) throw new OperationsError('Cursor de etiquetas inválido.');
  if (input.barcodes !== undefined && (!Array.isArray(input.barcodes) || !input.barcodes.length || input.barcodes.length > 25 || input.barcodes.some((code: any) => typeof code !== 'string' || !labelBarcode(code)))) throw new OperationsError('Consulta de etiquetas inválida.');
  let page = db.collection(PRODUCTION_ORDERS).orderBy('__name__').limit(25);
  if (input.cursor) page = page.startAfter(db.collection(PRODUCTION_ORDERS).doc(input.cursor));
  const source = input.barcodes ? await Promise.all([...new Set<string>(input.barcodes.map(labelBarcode))].map(code => db.collection(PRODUCTION_ORDERS).doc(productionOrderId(code)).get())) : (await page.get()).docs;
  const orders = source.map(doc => doc.data()).filter(order => order?.barcode) as Omit<ProductionOrder, 'id'>[];
  const matches = await matchLabelBarcodes(db, orders.map(order => order.barcode), true);
  let linked = 0, missing = 0;
  await db.runTransaction(async tx => {
    linked = 0; missing = 0;
    const refs = orders.map(order => db.collection(PRODUCTION_ORDERS).doc(productionOrderId(order.barcode)));
    const current = await Promise.all(refs.map(ref => tx.get(ref)));
    // Exclusion/retention may run during lookup. Check each active source again in this transaction.
    const valid = new Map<string, string>();
    await Promise.all(Object.values(matches).flat().map(async label => {
      const parent = db.collection('_staffLabelImports').doc(label.importId);
      const [header, page] = await Promise.all([tx.get(parent), tx.get(parent.collection('versions').doc(label.revision).collection('pages').doc(String(label.number)))]);
      if (header.data()?.state === 'ready' && !header.data()?.closedAt && header.data()?.revision === label.revision && page.data()?.state === 'ready' && !page.data()?.excluded)
        valid.set(productionLabelKey(label), page.data()?.label?.tracking?.barcode ?? '');
    }));
    let statusChanged = false;
    orders.forEach((_, index) => {
      const old = current[index].data() as Omit<ProductionOrder, 'id'> | undefined;
      if (!old) return;
      const labels = matches[old.barcode].filter(label => valid.get(productionLabelKey(label)) === old.barcode && !old.excludedLabels.includes(productionLabelKey(label)));
      if (labels.length) linked++; else missing++;
      if (JSON.stringify(old.labels) === JSON.stringify(labels)) return;
      statusChanged ||= Boolean(old.cancelled && labels.length);
      tx.update(refs[index], { labels, ...(labels.length ? { cancelled: false, open: productionOpen({ ...old, cancelled: false }) } : {}), version: old.version + 1 });
    });
    if (statusChanged) touchManualDesigns(db, tx);
  });
  return { checked: orders.length, linked, missing, ...(!input.barcodes && source.length === 25 ? { next: source.at(-1)!.id } : {}) };
}
/** Read only the spreadsheet deadline for exact full tracking codes. Never substitute upload/actual shipment dates. */
export async function readProductionDeadlines(db: Firestore, input: unknown): Promise<Record<string, string | null>> {
  if (!Array.isArray(input) || input.length < 1 || input.length > 100 || input.some(code => typeof code !== 'string' || !code || labelBarcode(code) !== code))
    throw new OperationsError('Informe até 100 códigos de rastreio completos.');
  const codes = [...new Set<string>(input)];
  const orders = await Promise.all(codes.map(code => db.collection(PRODUCTION_ORDERS).doc(productionOrderId(code)).get()));
  return Object.fromEntries(codes.map((code, index) => {
    const order = orders[index].data();
    return [code, order?.barcode === code && order.imported === true && validDay(order.dueDay) ? order.dueDay : null];
  }));
}

export function workshopProductionRouter(database: () => Firestore, now = () => Date.now()) {
  const router = express.Router();
  router.use((req, res, next) => {
    const actor = res.locals.user as WorkActor;
    if (!actor?.admin && !actor?.permissions?.some(p => ['documents.generate', 'production.view', 'production.manage'].includes(p)))
      return next(new OperationsError('Sua função não permite consultar a produção.', 403));
    next();
  });
  const post = (path: string, handler: (req: express.Request, actor: WorkActor) => Promise<void>) => router.post(path, (req, res, next) => {
    void handler(req, res.locals.user).then(() => res.json({ ok: true })).catch(next);
  });
  router.post('/active-labels', (_req, res, next) => {
    void readActiveLabelIndex(database()).then(index => res.json({ matches: index.matches })).catch(next);
  });
  router.post('/manual-designs', (req, res, next) => {
    void readManualDesignMetrics(database(), req.body?.day).then(metrics => res.json({ metrics })).catch(next);
  });
  router.post('/manual-design-details', (req, res, next) => {
    void readManualDesignDetails(database(), req.body).then(value => res.json(value)).catch(next);
  });
  router.post('/sync-labels', (req, res, next) => {
    void syncProductionLabels(database(), req.body ?? {}).then(value => res.json(value)).catch(next);
  });
  router.post('/deadlines', (req, res, next) => {
    void readProductionDeadlines(database(), req.body?.barcodes).then(deadlines => res.json({ deadlines })).catch(next);
  });
  post('/import', async (req, actor) => {
    if (!actor.admin && !actor.permissions?.includes('documents.generate')) throw new OperationsError('Sem permissão para importar pedidos.', 403);
    await importProductionOrders(database(), req.body?.orders, now(), req.body?.sourceId);
  });
  post('/reconcile', async () => { await reconcileProduction(database(), now()); });
  post('/mark', async (req, actor) => {
    if (!actor.admin && !actor.permissions?.includes('production.manage')) throw new OperationsError('Sua função não permite registrar embalagem e envio.', 403);
    const { id, version, stage, day } = req.body ?? {};
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(version) || version < 0 ||
      !['packed', 'shipped'].includes(stage) || !(day === null || (validDay(day) && day <= productionDay(now())))) throw new OperationsError('Registro de produção inválido.');
    const db = database(), ref = db.collection(PRODUCTION_ORDERS).doc(id);
    await db.runTransaction(async tx => {
      const old = (await tx.get(ref)).data() as Omit<ProductionOrder, 'id'> | undefined;
      if (!old || (!old.imported && !old.labelCheckout)) throw new OperationsError('Pedido não encontrado.', 404);
      if (old.version !== version) throw new OperationsError('Este pedido foi atualizado por outra pessoa. Confira os dados e tente novamente.', 409);
      if (old.cancelled) throw new OperationsError('Este pedido foi cancelado.', 409);
      let products: any[] = [];
      if (day !== null) {
        const refs = (await readActiveLabelIndex(db)).matches[old.barcode] ?? [];
        const active = await Promise.all(refs.filter(label => !old.excludedLabels?.includes(productionLabelKey(label))).map(async label => {
          const parent = db.collection('_staffLabelImports').doc(label.importId);
          const [header, page] = await Promise.all([tx.get(parent), tx.get(parent.collection('versions').doc(label.revision).collection('pages').doc(String(label.number)))]);
          const valid = header.data()?.state === 'ready' && !header.data()?.closedAt && header.data()?.revision === label.revision &&
            page.data()?.state === 'ready' && !page.data()?.excluded && page.data()?.label?.tracking?.barcode === old.barcode;
          if (valid) products = page.data()?.label?.products ?? [];
          return valid;
        }));
        if (!active.some(Boolean)) throw new OperationsError('O pedido não possui uma etiqueta ativa. Importe ou vincule a etiqueta antes de registrar embalagem ou envio.', 409);
      }
      if (day !== null) {
        const lock = (await tx.get(db.collection('_workshopCheckoutLocks').doc(id))).data();
        if (lock?.jobId || (lock?.expiresAt ?? 0) > now()) throw new OperationsError('Este pedido está em conferência ou impressão. Finalize a tentativa no checkout.', 409);
        const apply = await preparePhysicalCompletion(db, tx, { ...old, id }, actor.uid, now(), 'manual', products, day);
        apply();
      } else {
        touchManualDesigns(db, tx);
        tx.set(ref, { ...finishOrder({ ...old, packedDay: null, shippedDay: null }, now()), updatedBy: actor.uid, updatedAt: now() });
      }
    });
  });
  return router;
}
