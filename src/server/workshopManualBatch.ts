import { isStaffPdfMarketplace } from '../lib/staffPdfMarketplace.js';
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { manualLabelLink } from '../lib/workshopManualOrders.js';
import { staffDocumentPath, validDocumentId, STAFF_DOCUMENT_MAX_BYTES } from '../lib/staffDocument.js';
import { OperationsError } from '../lib/operations.js';
import { staffPdfBatchFilePath } from './staffPdfArchive.js';
import { checkManualLabel } from './workshopManualLabels.js';
import { PRODUCTION_ORDERS } from '../lib/workshopProduction.js';
import { productionOrderId } from './workshopProduction.js';
import { checkManualOrder, manualOrderRef } from './workshopManualOrders.js';
import type { StaffDocumentDeps } from './staffDocuments.js';
import { touchManualDesigns } from './workshopManualSignals.js';
import type { WorkActor } from './workRouter.js';

/** Attach the already validated PDF. No changes to worksheet recipes or the archive compositor. */
export async function addManualBatchItem(services: ReturnType<StaffDocumentDeps['services']>, batchId: string, documentId: unknown, user: WorkActor, now: number, marketplace?: unknown) {
  if (marketplace !== undefined && !isStaffPdfMarketplace(marketplace)) throw new OperationsError('Origem do pedido inválida.');
  if (!validDocumentId(batchId) || !validDocumentId(documentId)) throw new OperationsError('Documento ou lote inválido.');
  const { db, bucket } = services, batchRef = db.collection('_staffPdfBatches').doc(batchId), docRef = db.collection('_staffDocuments').doc(documentId);
  const id = createHash('sha256').update(JSON.stringify(['manual', batchId, documentId])).digest('hex').slice(0, 32), itemRef = db.collection('_staffPdfBatchItems').doc(id);
  function checkBatch(batch: any) {
    if (!batch || (!user.admin && batch.ownerId !== user.uid)) throw new OperationsError('Lote não encontrado.', 404);
    if (Date.parse(batch.expiresAt) <= now) throw new OperationsError('Este lote expirou. Crie outro lote de fabricação.', 410);
    if (batch.marketplace !== marketplace) throw new OperationsError('A origem do pedido difere da origem deste lote.', 409);
  }
  function checkDocument(document: any) {
    if (!document || (!user.admin && document.ownerId !== user.uid)) throw new OperationsError('Documento não encontrado.', 404);
    if (document.status !== 'ready' || !document.freePdf || !document.customization?.manualLabel || Date.parse(document.expiresAt) <= now)
      throw new OperationsError('Salve o pedido manual na equipe antes de enviá-lo ao lote.', 409);
    if (!/^[a-f0-9]{64}$/.test(document.sha256) || !/^[1-9][0-9]*$/.test(document.generation)) throw new OperationsError('PDF salvo inválido.', 409);
    try { return manualLabelLink(document.customization.manualLabel); } catch (error) { throw new OperationsError((error as Error).message); }
  }
  const [batch, document, existing] = await Promise.all([batchRef.get(), docRef.get(), itemRef.get()]);
  checkBatch(batch.data());
  if (existing.exists) {
    const item = existing.data()!;
    return { id, ...item };
  }
  const data = document.data()!, label = checkDocument(data);
  await checkManualLabel(db, label);
  await checkManualOrder(db, label.barcode);
  const source = bucket.file(staffDocumentPath(data.ownerId, documentId), { generation: data.generation });
  const [metadata] = await source.getMetadata();
  if (metadata.contentType !== 'application/pdf' || String(metadata.generation) !== data.generation || Number(metadata.size) < 8 || Number(metadata.size) > STAFF_DOCUMENT_MAX_BYTES)
    throw new OperationsError('O PDF salvo mudou. Salve uma nova versão do pedido.', 409);
  const [bytes] = await source.download();
  if (bytes.length > STAFF_DOCUMENT_MAX_BYTES || createHash('sha256').update(bytes).digest('hex') !== data.sha256)
    throw new OperationsError('O PDF salvo não corresponde a este pedido.', 409);
  // Old saved documents may be ready even though only their first unit was rendered.
  // Inspect the actual PDF, not the client's manifest or filename.
  const pageCount = (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount();
  await checkManualLabel(db, label, undefined, pageCount);
  const crc = crc32(bytes), file = bucket.file(staffPdfBatchFilePath(batchId, id));
  try {
    await file.save(bytes, { resumable: false, preconditionOpts: { ifGenerationMatch: 0 }, metadata: {
      contentType: 'application/pdf', cacheControl: 'private,no-store', metadata: { documentId, sha256: data.sha256, zipcrc: crc.toString(16).padStart(8, '0') },
    } });
  } catch (error) { if (Number((error as any)?.code) !== 412) throw error; }
  const [stored] = await file.getMetadata();
  if (stored.metadata?.documentId !== documentId || stored.metadata?.sha256 !== data.sha256 || !/^[1-9][0-9]*$/.test(String(stored.generation)))
    throw new OperationsError('O arquivo do lote mudou. Atualize os pedidos manuais.', 409);
  return db.runTransaction(async tx => {
    const [currentBatch, currentDocument, old] = await Promise.all([tx.get(batchRef), tx.get(docRef), tx.get(itemRef)]);
    checkBatch(currentBatch.data());
    if (old.exists) return { id, ...old.data()! };
    const currentLabel = checkDocument(currentDocument.data());
    if (currentDocument.data()?.sha256 !== data.sha256 || JSON.stringify(currentLabel) !== JSON.stringify(label)) throw new OperationsError('O pedido mudou. Salve uma nova versão.', 409);
    await checkManualLabel(db, label, tx, pageCount);
    await checkManualOrder(db, label.barcode, tx);
    const record = (await tx.get(manualOrderRef(db, label.barcode))).data();
    const shared = record?.worksheet;
    const production = (shared || record?.observationManual) ? (await tx.get(db.collection(PRODUCTION_ORDERS).doc(productionOrderId(label.barcode)))).data() : undefined;
    if (record?.observationManual && production?.required?.length && production.required.length !== await checkManualLabel(db, label, tx, pageCount))
      throw new OperationsError('A quantidade da planilha mudou. Confira o pedido antes de gerar o lote.', 409);
    const productionUnits = production?.required?.map((unitId: string) => ({ barcode: label.barcode, orderId: productionOrderId(label.barcode), unitId })) ?? [];
    const parent = currentBatch.data()!, position = (parent.itemCount ?? parent.itemIds?.length ?? 0) + 1;
    const item = { ownerId: parent.ownerId, batchId, documentId, manualLabel: label, manualPageCount: pageCount,
      job: { kind: 'manual', outputName: data.outputName, barcode: label.barcode, ...(marketplace ? { marketplace } : {}) },
      status: 'ready', ...(productionUnits.length ? { productionUnits } : {}), position, completedAt: new Date(now).toISOString(), expiresAt: parent.expiresAt,
      pdf: { bytes: bytes.length, crc32: crc, generation: String(stored.generation) } };
    tx.create(itemRef, item);
    tx.set(batchRef, { itemCount: position, fileCount: (parent.fileCount ?? 0) + 1 }, { merge: true });
    tx.set(manualOrderRef(db, label.barcode), { barcode: label.barcode, reviewBatchId: batchId,
      pendingManualBatchId: batchId, pendingManualExpiresAt: Date.parse(parent.expiresAt), reviewBatchExpiresAt: Date.parse(parent.expiresAt), ...(shared ? { worksheetPending: true } : {}) }, { merge: true });
    touchManualDesigns(db, tx);
    return { id, ...item };
  });
}
