import { assertImportDraftActive } from './workshopImportDraft.js';
import { FieldValue, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { OperationsError, validDay } from '../lib/operations.js';
import { labelBarcode } from '../lib/staffLabelTracking.js';
import { isStaffPdfMarketplace } from '../lib/staffPdfMarketplace.js';
import { MANUAL_ORDERS } from '../lib/workshopManualOrders.js';
import { PRODUCTION_ORDERS, validProductionUnit, validBuyerNote, type ProductionOrder } from '../lib/workshopProduction.js';
import { worksheetVariation, worksheetResolver, worksheetRecipes, type WorksheetOrder, type WorksheetRecord, type WorksheetRoute, type WorksheetSelection, type WorksheetClearTarget, type WorksheetClearResult } from '../lib/workshopWorksheet.js';
import { finishOrder, initialOrder, productionBinding, productionOrderId, type ProductionBinding } from './workshopProduction.js';
import { matchLabelBarcodes } from './staffLabelTracking.js';
import { touchManualDesigns } from './workshopManualSignals.js';
import { labelBaseIdentity, type LabelProduct } from '../lib/staffLabelImport.js';
import { MANUAL_DESIGN_SIGNAL } from '../lib/workshopManualMetrics.js';
import { PRODUCTION_EVENTS } from '../lib/workshopProduction.js';
import { readActiveLabelIndex } from './workshopActiveLabels.js';
import { readWorksheetLibrary } from './workshopWorksheetLibrary.js';
import type { WorkActor } from './workRouter.js';

const refFor = (db: Firestore, barcode: string) => db.collection(MANUAL_ORDERS).doc(productionOrderId(barcode));
const prodFor = (db: Firestore, barcode: string) => db.collection(PRODUCTION_ORDERS).doc(productionOrderId(barcode));
export type StoredWorksheet = { barcode: string; observationManual?: boolean; worksheetDiscardedAt?: number; worksheet?: WorksheetRecord; worksheetReady?: Record<string, { batchId: string; itemId: string }>; completedAt?: number; lotUnboundAt?: number; pendingManualBatchId?: string | null; pendingManualExpiresAt?: number; worksheetVersion?: number; worksheetPending?: boolean; reviewBatchId?: string; reviewBatchExpiresAt?: number; lotCompletedAt?: number };
type Resolver = ReturnType<typeof worksheetResolver>;
export const pendingManualBatch = (record: StoredWorksheet | undefined, now = Date.now()) =>
  Boolean(record?.pendingManualBatchId && (!Number.isFinite(record.pendingManualExpiresAt) || record.pendingManualExpiresAt! > now));
const unitId = (barcode: string, unitKey: string) => productionBinding({ barcode, unitKey }, barcode)!.unitId;
const canonicalItems = (list: WorksheetOrder['items']) => JSON.stringify([...list].sort((a, b) => a.unitKey.localeCompare(b.unitKey)).map(({ unitKey, sku, text, variation }) => [unitKey, sku, text, variation ?? null]));
function sameWorksheet(a: WorksheetRecord | undefined, b: WorksheetRecord) {
  return a?.reference === b.reference && a.dueDay === b.dueDay && a.marketplace === b.marketplace && a.marketplacePending === b.marketplacePending &&
    canonicalItems(a.items) === canonicalItems(b.items);
}
function pendingUnits(record: StoredWorksheet, production: Partial<ProductionOrder> | undefined) {
  return (record.worksheet?.items ?? []).filter(item => {
    const id = unitId(record.barcode, item.unitKey);
    return !record.worksheetReady?.[id] && !Number.isFinite(production?.completed?.[id]);
  });
}
function clearReason(record: StoredWorksheet | undefined, production: Partial<ProductionOrder> | undefined, route: WorksheetRoute, labelLinked: boolean, now: number) {
  if (record?.observationManual) return 'O pedido foi encaminhado à edição livre.';
  if (!record?.worksheet || !record.worksheetPending || route === 'finished') return 'O pedido não está mais pendente.';
  if (pendingManualBatch(record, now) || (record.reviewBatchId && (!Number.isFinite(record.reviewBatchExpiresAt) || record.reviewBatchExpiresAt! > now)) ||
      Number.isFinite(record.completedAt) || Number.isFinite(record.lotCompletedAt) || Number.isFinite(record.lotUnboundAt) || Object.keys(record.worksheetReady ?? {}).length ||
      Object.keys(production?.completed ?? {}).length || production?.productionComplete || Number.isFinite(production?.producedAt) ||
      production?.packedDay || production?.shippedDay || production?.labelCheckout)
    return 'O pedido já foi iniciado em outro lote ou conferência.';
  const known = new Set(record.worksheet.items.map(item => unitId(record.barcode, item.unitKey)));
  if (production?.required?.some(key => !known.has(key)))
    return 'Há unidades de outra importação. Revise os vínculos antes de remover.';
  if (labelLinked && route !== 'review') return 'O pedido já está vinculado e disponível.';
  return '';
}
export function worksheetRouting(record: StoredWorksheet | undefined, production: Partial<ProductionOrder> | undefined, resolve: Resolver, truncated = false, products: readonly LabelProduct[] = []): { route: WorksheetRoute; items: WorksheetSelection['items']; reason?: string } {
  if (production?.cancelled || production?.productionComplete || production?.packedDay || production?.shippedDay || Number.isFinite(record?.completedAt) ) return { route: 'finished', items: [] };
  if (pendingManualBatch(record)) return { route: 'review', items: [] };
  if (record?.observationManual) return { route: 'manual', items: [] };
  const worksheet = record?.worksheet;
  if (!worksheet || truncated) return { route: 'review', items: [] };
  const known = new Set(worksheet.items.map(item => unitId(worksheet.barcode, item.unitKey)));
  const progressed = Object.keys(record?.worksheetReady ?? {}).length > 0 || Object.keys(production?.completed ?? {}).length > 0;
  // A historic import may have used a different unit identifier. Do not generate it again by guessing.
  if (production?.required?.some(key => !known.has(key))) return { route: 'review', items: [] };
  const pending = pendingUnits(record!, production);
  if (!pending.length) return { route: 'finished', items: [] };
  let reason: string | undefined;
  const recipes = worksheetRecipes(worksheet.items, products, resolve, issue => { reason = issue; });
  const jobs = pending.flatMap(item => {
    const recipe = recipes?.get(item.unitKey);
    return recipe ? [{ ...item, ...recipe }] : [];
  });
  if (jobs.length === pending.length && pending.some(item => item.text.length > 500)) return { route: 'review', items: [] };
  if (jobs.length === pending.length) return { route: 'automatic', items: jobs };
  // An order whose every label product already has a usable recipe is not
  // manual merely because we cannot safely pair the sheet rows. Keep it in
  // review, with its reason, instead of fabricating a wrong variant.
  const labelRecipes = products.length > 0 && products.every(product => resolve(product.sku, product.variation, product.description));
  const invalidSheetLink = worksheet.items.some(item => {
    const variant = worksheetVariation(item, products);
    return resolve.bindingFor(item.sku, variant) !== undefined && !resolve(item.sku, variant);
  });
  return { route: progressed || (labelRecipes && !invalidSheetLink) ? 'review' : 'manual', items: [], reason: reason ?? 'Sem base e molde válidos' };
}

function validate(sourceId: unknown, value: unknown): asserts value is WorksheetOrder[] {
  if (typeof sourceId !== 'string' || !/^[a-f0-9-]{36}$/.test(sourceId) || !Array.isArray(value) || !value.length || value.length > 25)
    throw new OperationsError('Planilha inválida.');
  if (value.some((o: WorksheetOrder) => !o || typeof o.barcode !== 'string' || !o.barcode || labelBarcode(o.barcode) !== o.barcode ||
    typeof o.reference !== 'string' || o.reference.length > 120 || (o.buyerNote !== undefined && !validBuyerNote(o.buyerNote)) || !(o.dueDay === null || validDay(o.dueDay)) ||
    (o.marketplace !== undefined && !isStaffPdfMarketplace(o.marketplace)) || (o.marketplacePending !== undefined && (o.marketplacePending !== true || o.marketplace !== undefined)) || !Array.isArray(o.items) || !o.items.length || o.items.length > 1000 ||
    new Set(o.items.map(i => i?.unitKey)).size !== o.items.length || o.items.some(i => !i || !validProductionUnit({ barcode: o.barcode, unitKey: i.unitKey }) ||
      typeof i.sku !== 'string' || i.sku.length > 1000 || (i.variation !== undefined && (typeof i.variation !== 'string' || i.variation.length > 2000)) || typeof i.text !== 'string' || i.text.length > 2000) ||
    Buffer.byteLength(JSON.stringify(o)) > 180000) || new Set(value.map(o => o.barcode)).size !== value.length)
    throw new OperationsError('Há pedidos com dados inválidos ou acima do limite de itens.');
}
export async function recordSharedWorksheet(db: Firestore, sourceId: unknown, value: unknown, actor: WorkActor, now: number) {
  validate(sourceId, value);
  const labels = await matchLabelBarcodes(db, value.map(o => o.barcode), true);
  await db.runTransaction(async tx => {
    await assertImportDraftActive(db, tx, sourceId);
    const refs = value.map(o => refFor(db, o.barcode)), prods = value.map(o => prodFor(db, o.barcode));
    const [records, orders] = await Promise.all([Promise.all(refs.map(ref => tx.get(ref))), Promise.all(prods.map(ref => tx.get(ref)))]);
    let changed = false;
    value.forEach((input, index) => {
      const old = records[index].data() as StoredWorksheet | undefined;
      const production = orders[index].data() as Omit<ProductionOrder, 'id'> | undefined;
      // Preserve the original unit identity when reimporting the same tracking code.
      // Finished/partially generated orders are immutable except for deadline/channel metadata.
      const started = Boolean(old?.observationManual) || Number.isFinite(old?.completedAt) || Boolean(old?.pendingManualBatchId) || Boolean(production?.productionComplete || production?.shippedDay || production?.packedDay ||
        Object.keys(old?.worksheetReady ?? {}).length || Object.keys(production?.completed ?? {}).length);
      const items = started && old?.worksheet ? old.worksheet.items : input.items.map(({ unitKey, sku, text, variation }) => ({ unitKey, sku, text, ...(variation !== undefined ? { variation } : {}) }));
      if (started && old?.worksheet) {
        // Reimporting the original XLSX can add a previously unavailable variation,
        // but cannot change the identity, text or known variant of a started unit.
        const prior = new Map(items.map(item => [item.unitKey, item]));
        const comparable = input.items.map(item => ({ ...item, variation: prior.get(item.unitKey)?.variation === undefined ? undefined : item.variation ?? prior.get(item.unitKey)?.variation }));
        if (canonicalItems(items) !== canonicalItems(comparable)) throw new OperationsError(`O pedido ${input.barcode} já foi iniciado e a planilha alterou seus itens. Confira o lote existente antes de corrigir este pedido.`, 409);
      }
      const buyerNote = input.buyerNote ?? old?.worksheet?.buyerNote ?? production?.buyerNote;
      const worksheet: WorksheetRecord = { ...(buyerNote !== undefined ? { buyerNote } : {}), barcode: input.barcode, reference: input.reference, dueDay: input.dueDay,
        ...(input.marketplace ? { marketplace: input.marketplace } : {}), ...(input.marketplacePending ? { marketplacePending: true as const } : {}), items, sourceId: old?.worksheet?.sourceId ?? sourceId as string };
      const previous = production ?? initialOrder(input.barcode, now);
      const ids = items.map(item => unitId(input.barcode, item.unitKey));
      const required = started && previous.required.length ? previous.required : ids;
      const completed = { ...previous.completed };
      if (previous.productionConfirmation) for (const id of required)
        if (!Number.isFinite(completed[id])) completed[id] = previous.productionConfirmation.at;
      if (required.length === 1 && Number.isFinite(old?.lotUnboundAt) && !Number.isFinite(completed[required[0]]))
        completed[required[0]] = old!.lotUnboundAt!;
      const unitTitles = Object.fromEntries(items.map(item => [unitId(input.barcode, item.unitKey), (item.variation?.trim() || item.sku).slice(0, 500)]));
      const { marketplace: oldMarketplace, ...previousFields } = previous;
      const marketplace = worksheet.marketplace ?? (!worksheet.marketplacePending || started ? oldMarketplace : undefined);
      const order = { ...previousFields, reference: worksheet.reference, dueDay: worksheet.dueDay, imported: true, required, completed,
        unitTitles: { ...(started ? previous.unitTitles : {}), ...unitTitles },
        ...(buyerNote !== undefined ? { buyerNote } : {}),
        ...(marketplace ? { marketplace } : {}),
        ...(labels[input.barcode].length ? { labels: labels[input.barcode], cancelled: false } : {}),
      };
      const pending = !Number.isFinite(old?.completedAt) && !previous.productionComplete && !previous.packedDay && !previous.shippedDay &&
        (pendingManualBatch(old, now) || !required.every(key => old?.worksheetReady?.[key] || Number.isFinite(completed[key])));
      const same = sameWorksheet(old?.worksheet, worksheet);
      if (same && old?.worksheet?.buyerNote === worksheet.buyerNote && old?.worksheetPending === pending && production?.imported && production.reference === order.reference && production.dueDay === order.dueDay &&
        production.marketplace === order.marketplace && production.buyerNote === order.buyerNote && production.cancelled === order.cancelled &&
        JSON.stringify(production.required) === JSON.stringify(order.required) &&
        JSON.stringify(production.completed) === JSON.stringify(order.completed) &&
        JSON.stringify(production.labels) === JSON.stringify(order.labels)) return;
      const metadata = { barcode: input.barcode, worksheet, worksheetPending: pending, worksheetMatch: true, worksheetSource: worksheet.sourceId,
        dueDay: worksheet.dueDay, marketplace: worksheet.marketplace ?? null,
        worksheetVersion: (old?.worksheetVersion ?? 0) + (same ? 0 : 1), worksheetUpdatedAt: now, worksheetUpdatedBy: actor.uid };
      // Replace the entire worksheet map. Firestore's recursive merge would retain removed optional fields.
      if (records[index].exists) tx.update(refs[index], metadata); else tx.set(refs[index], metadata);
      tx.set(prods[index], finishOrder(order, now));
      changed = true;
    });
    if (changed) touchManualDesigns(db, tx);
  });
}
export async function listSharedWorksheet(db: Firestore, cursor: unknown): Promise<{ orders: WorksheetSelection[]; next?: string }> {
  if (cursor !== undefined && (typeof cursor !== 'string' || !/^[a-f0-9]{64}$/.test(cursor))) throw new OperationsError('Cursor inválido.');
  let query = db.collection(MANUAL_ORDERS).where('worksheetPending', '==', true).orderBy('__name__').limit(250);
  if (typeof cursor === "string") query = query.startAfter(db.collection(MANUAL_ORDERS).doc(cursor));
  const [page, library, active] = await Promise.all([query.get(), batchLibrary(db), readActiveLabelIndex(db)]);
  const records = page.docs.map(doc => doc.data() as StoredWorksheet).filter(record => record.worksheet);
  const resolve = worksheetResolver(library);
  const codes = records.map(record => record.barcode);
  const production = new Map<string, Partial<ProductionOrder>>();
  await Promise.all(Array.from({ length: Math.ceil(codes.length / 30) }, (_, i) => db.collection(PRODUCTION_ORDERS).where('barcode', 'in', codes.slice(i * 30, i * 30 + 30)).get()).map(async query => {
    for (const doc of (await query).docs) production.set(doc.data().barcode, doc.data());
  }));
  const orders: WorksheetSelection[] = [];
  for (let start = 0; start < records.length; start += 25) {
    const group = records.slice(start, start + 25);
    const { products, matches } = active;
    group.forEach((record, index) => {
      const { items, ...meta } = record.worksheet!;
      const savedOrder = production.get(record.barcode);
      const route = worksheetRouting(record, savedOrder, resolve, library.truncated, products.get(record.barcode));
      const labelLinked = Boolean(matches[record.barcode]?.length);
      orders.push({ ...meta, version: record.worksheetVersion ?? 1,
        ...(meta.marketplacePending && isStaffPdfMarketplace(savedOrder?.marketplace) ? { marketplace: savedOrder.marketplace } : {}),
        items: route.items, ...(route.reason ? { routingIssue: route.reason } : {}), csvItems: route.route === 'finished' ? [] : pendingUnits(record, savedOrder).map(item => {
          const variation = worksheetVariation(item, products.get(record.barcode));
          const match = route.items.find(job => job.unitKey === item.unitKey) ?? resolve(item.sku, variation);
          const bound = variation !== undefined && item.sku.trim() ? library.bindings?.[labelBaseIdentity({ sku: item.sku, description: '', variation })] : undefined;
          const base = bound && library.bases.find(base => base.id === bound);
          const resolutionIssue = route.route === 'automatic' ? undefined : library.truncated
            ? 'Biblioteca incompleta. Confira bases e moldes.'
            : route.reason ? route.reason
            : bound && !match ? base ? `Base ${base.name} vinculada, mas sem molde compatível único.` : 'A base vinculada está indisponível.'
            : !match && variation === undefined ? 'Variação não identificada. Confira o XLSX e a etiqueta.'
            : !match ? 'Não foi localizado um molde para este SKU e variação.'
            : 'O pedido possui outras unidades pendentes ou precisa de revisão.';
          return { ...item, ...(variation !== undefined ? { variation } : {}), ...(resolutionIssue ? { resolutionIssue } : {}) };
        }), labelLinked, labelMatches: matches[record.barcode] ?? [],
        clearable: !clearReason(record, savedOrder, route.route, labelLinked, Date.now()),
        route: route.route === 'manual' && !labelLinked ? 'unlinked' : route.route });
    });
  }
  return { orders, ...(page.size === 250 ? { next: page.docs.at(-1)!.id } : {}) };
}

/** Remove only the selected, still-unstarted entries from the shared worksheet.
 * Labels, checkout records and completed/started batches are never deleted. The incremented
 * version prevents a recipe cached by another employee from being generated after removal. */
export async function clearSharedWorksheet(db: Firestore, input: unknown, actor: WorkActor, now: number): Promise<WorksheetClearResult> {
  if (!Array.isArray(input) || !input.length || input.length > 25 ||
    input.some(row => !row || typeof row.barcode !== 'string' || !row.barcode || labelBarcode(row.barcode) !== row.barcode ||
      !Number.isSafeInteger(row.version) || row.version < 1) ||
    new Set(input.map(row => row.barcode)).size !== input.length)
    throw new OperationsError('Selecione até 25 pedidos válidos para remover.');
  const targets = input as WorksheetClearTarget[];
  const products = new Map<string, LabelProduct[]>();
  const [library, labels] = await Promise.all([readWorksheetLibrary(db), matchLabelBarcodes(db, targets.map(row => row.barcode), true, products)]);
  const resolve = worksheetResolver(library);
  return db.runTransaction(async tx => {
    const refs = targets.map(row => refFor(db, row.barcode)), prods = targets.map(row => prodFor(db, row.barcode));
    const [records, production] = await Promise.all([Promise.all(refs.map(ref => tx.get(ref))), Promise.all(prods.map(ref => tx.get(ref)))]);
    const result: WorksheetClearResult = { removed: [], skipped: [] };
    targets.forEach((target, index) => {
      const record = records[index].data() as StoredWorksheet | undefined;
      const order = production[index].data() as Omit<ProductionOrder, 'id'> | undefined;
      const route = worksheetRouting(record, order, resolve, library.truncated, products.get(target.barcode)).route;
      const reason = record?.barcode !== target.barcode || (record.worksheetVersion ?? 1) !== target.version
        ? 'O pedido foi atualizado ou removido. Atualize a lista.'
        : clearReason(record, order, route, labels[target.barcode].length > 0, now);
      if (reason) { result.skipped.push({ barcode: target.barcode, reason }); return; }
      const remove = FieldValue.delete();
      // Keep the tracking identity and a tombstone for stale shared queues; a fresh XLSX can restore it.
      tx.update(refs[index], { worksheet: remove, worksheetMatch: remove, worksheetSource: remove,
        worksheetReady: remove, dueDay: remove, marketplace: remove, pendingManualBatchId: remove,
        pendingManualExpiresAt: remove, reviewBatchId: remove, reviewBatchExpiresAt: remove,
        worksheetPending: false, worksheetVersion: target.version + 1, worksheetDiscardedAt: now, worksheetDiscardedBy: actor.uid });
      if (order) tx.set(prods[index], finishOrder({ ...order, imported: false, required: [], unitTitles: {}, dueDay: null }, now));
      result.removed.push(target.barcode);
    });
    if (result.removed.length) touchManualDesigns(db, tx);
    return result;
  });
}

// Reuse library metadata until its revision changes, including across pagination and manual status queries.
const cache = new WeakMap<Firestore, { at: number; bindingsRevision: unknown; promise: ReturnType<typeof readWorksheetLibrary> }>();
const bindingSignal = (db: Firestore) => db.collection(PRODUCTION_EVENTS).doc(MANUAL_DESIGN_SIGNAL);
async function freshLibrary(db: Firestore, bindingsRevision?: unknown) {
  const data = bindingsRevision === undefined ? (await bindingSignal(db).get()).data() : undefined;
  const revision = bindingsRevision ?? JSON.stringify([data?.bindingsRevision, data?.libraryRevision]);
  const promise = readWorksheetLibrary(db);
  cache.set(db, { at: Date.now(), bindingsRevision: revision, promise });
  try { return await promise; } catch (error) { cache.delete(db); throw error; }
}
export async function batchLibrary(db: Firestore, tx?: Transaction) {
  const old = cache.get(db);
  const signal = (await (tx ? tx.get(bindingSignal(db)) : bindingSignal(db).get())).data();
  const revision = JSON.stringify([signal?.bindingsRevision, signal?.libraryRevision]);
  if ((signal?.bindingsRevision !== undefined || signal?.libraryRevision !== undefined) && old && old.bindingsRevision === revision && Date.now() - old.at < 30000) return old.promise;
  return freshLibrary(db, revision);
}
/** Prevent concurrent employees, repeated imports and legacy CSV queues from publishing the same unit twice. */
export async function prepareWorksheetBatch(db: Firestore, tx: Transaction, job: { barcode?: string; baseId?: string; layoutId?: string; marketplace?: string }, binding: ProductionBinding | undefined, ready?: { batchId: string; itemId: string }, expectedVersion?: number) {
  const barcode = labelBarcode(job.barcode ?? '');
  if (!barcode) return { version: undefined, write: () => {} };
  const ref = refFor(db, barcode);
  const record = (await tx.get(ref)).data() as StoredWorksheet | undefined;
  if (record?.observationManual) throw new OperationsError('Este pedido foi encaminhado à edição livre. Continue pelos pedidos manuais.', 409);
  if (!record?.worksheet) {
    if (expectedVersion !== undefined) throw new OperationsError('O pedido foi removido da planilha. Importe novamente e descarte a unidade antiga da fila.', 409);
    if (!ready) {
      const current = (await tx.get(prodFor(db, barcode))).data();
      if (record?.worksheetDiscardedAt && binding && !current?.required?.includes(binding.unitId)) throw new OperationsError('A importação deste pedido foi limpa. Remova a unidade antiga da fila.', 409);
      if (current?.packedDay || current?.shippedDay) throw new OperationsError('Este pedido já foi embalado e não está mais disponível para produção.', 409);
    }
    if (!ready && binding) {
      const products = new Map<string, LabelProduct[]>();
      await matchLabelBarcodes(db, [barcode], true, products);
      const labelItems = products.get(barcode) ?? [];
      if (labelItems.length) {
        const library = await batchLibrary(db, tx), resolve = worksheetResolver(library);
        const recipes = labelItems.map(product => resolve(product.sku, product.variation, product.description));
        if (recipes.some(recipe => !recipe) || !recipes.some(recipe => recipe?.baseId === job.baseId && recipe?.layoutId === job.layoutId))
          throw new OperationsError('Pedido sem base e molde vinculados. Use Pedidos manuais ou cadastre o vínculo correto.', 409);
      }
    }
    return { version: undefined, write: () => {} };
  }
  const order = (await tx.get(prodFor(db, barcode))).data() as Partial<ProductionOrder> | undefined;
  if (!binding || binding.barcode !== barcode || !record.worksheet.items.some(item => unitId(barcode, item.unitKey) === binding.unitId))
    throw new OperationsError('Pedido vinculado à planilha. Use Fazer planilha para gerar a unidade correta.', 409);
  if (expectedVersion === undefined || record.worksheetVersion !== expectedVersion)
    throw new OperationsError('O pedido foi atualizado. Remova a unidade antiga da fila e selecione-a novamente em Fazer planilha.', 409);
  if (record.worksheet.marketplacePending && !isStaffPdfMarketplace(job.marketplace))
    throw new OperationsError('Confirme TikTok ou Shopee para este pedido antes de gerar o lote.', 409);
  if (record.worksheet.marketplacePending && order?.marketplace && order.marketplace !== job.marketplace)
    throw new OperationsError('As unidades do pedido devem usar a mesma origem.', 409);
  if (record.worksheetReady?.[binding.unitId] || Number.isFinite(order?.completed?.[binding.unitId]))
    throw new OperationsError('Esta unidade já foi gerada em outro lote.', 409);
  if (order?.cancelled || order?.productionComplete || order?.packedDay || order?.shippedDay || Number.isFinite(record.completedAt) || pendingManualBatch(record))
    throw new OperationsError('Este pedido não está mais disponível para produção.', 409);
  // A saved recipe already snapshots the verified model. Completion only needs the
  // current order version and atomic duplicate check, not a full library scan.
  if (!ready) {
    const library = await batchLibrary(db, tx);
    const products = new Map<string, LabelProduct[]>();
    await matchLabelBarcodes(db, [barcode], true, products);
    const route = worksheetRouting(record, order, worksheetResolver(library), library.truncated, products.get(barcode));
    if (route.route !== 'automatic' || !route.items.some(item => unitId(barcode, item.unitKey) === binding.unitId && item.baseId === job.baseId && item.layoutId === job.layoutId))
      throw new OperationsError('A base ou o molde mudou. Atualize Fazer planilha antes de produzir.', 409);
  }
  // Manufacturing is identified by the complete tracking code and the validated
  // worksheet unit. Its shipping label can be imported before or after the batch.
  return { version: record.worksheetVersion ?? 0, write: () => {
    if (ready) {
      if (record.worksheet.marketplacePending && !order?.marketplace && isStaffPdfMarketplace(job.marketplace))
        tx.set(prodFor(db, barcode), { marketplace: job.marketplace }, { merge: true });
      const worksheetReady = { ...record.worksheetReady, [binding.unitId]: ready };
      const worksheetPending = record.worksheet!.items.some(item => {
        const id = unitId(barcode, item.unitKey);
        return !worksheetReady[id] && !Number.isFinite(order?.completed?.[id]);
      });
      tx.update(ref, { worksheetReady, worksheetPending });
      touchManualDesigns(db, tx);
    }
  }};
}
