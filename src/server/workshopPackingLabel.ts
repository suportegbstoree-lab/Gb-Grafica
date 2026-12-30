import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { DEFAULT_STAFF_PDF_PACKING_MARKER, normalizeStaffPdfCompoundMarker, packingMarkerText } from '../lib/staffPdfCompound.js';
import { drawStaffPdfMarker } from '../lib/staffPdfMarkerRender.js';
import { OperationsError } from '../lib/operations.js';
import type { StaffDocumentDeps } from './staffDocuments.js';

type Bucket = ReturnType<StaffDocumentDeps['services']>['bucket'];
const PREFIX = 'staff-label-imports/checkout-print-copies/';
const timeKey = (at: number) => String(at).padStart(15, '0');
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
export interface PackingPrintCopy { path: string; generation: string }
const MAX_PDF = 50 * 1024 * 1024;

export async function stampPackingLabel(source: Buffer, name: string, count: number, settings?: unknown) {
  const pdf = await PDFDocument.load(source, { updateMetadata: false }).catch(() => {
    throw new OperationsError('Não foi possível abrir a etiqueta para adicionar o identificador de embalagem.', 409);
  });
  // Imported labels have already been sanitized and normalized to one unrotated page.
  if (pdf.getPageCount() !== 1 || pdf.getPage(0).getRotation().angle % 360 !== 0)
    throw new OperationsError('A etiqueta precisa ser reimportada para normalizar sua página.', 409);
  const marker = normalizeStaffPdfCompoundMarker(settings ?? DEFAULT_STAFF_PDF_PACKING_MARKER);
  await drawStaffPdfMarker(pdf, pdf.getPage(0), packingMarkerText(name, count), marker);
  const bytes = Buffer.from(await pdf.save());
  if (bytes.length > MAX_PDF) throw new OperationsError('A etiqueta com identificador excede 50 MB.', 409);
  return bytes;
}

/** The copy is immutable, private, and unique per enqueue attempt; never replace a source PDF. */
export async function createPackingPrintCopy(bucket: Bucket, id: string, at: number, source: Buffer, name: string, count: number, settings?: unknown) {
  const bytes = await stampPackingLabel(source, name, count, settings);
  const path = PREFIX + timeKey(at) + '-' + id + '-' + randomUUID() + '.pdf';
  const file = bucket.file(path);
  try {
    const sha256 = digest(bytes);
    await file.save(bytes, { resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType: 'application/pdf', cacheControl: 'private,no-store', metadata: { gbPrintSha256: sha256 } } });
    let meta = file.metadata;
    if (!/^\d+$/.test(String(meta?.generation)) || Number(meta?.size) !== bytes.length || meta?.metadata?.gbPrintSha256 !== sha256)
      [meta] = await file.getMetadata();
    const generation = String(meta.generation);
    if (!/^\d+$/.test(generation) || Number(meta.size) !== bytes.length) throw new Error('Não foi possível validar a cópia de impressão.');
    return { printCopy: { path, generation }, sha256, bytes: bytes.length };
  } catch (error) {
    await file.delete({ ignoreNotFound: true }).catch(() => {});
    throw error;
  }
}
export async function deletePackingPrintCopy(bucket: Bucket, copy?: PackingPrintCopy) {
  if (!copy || !copy.path.startsWith(PREFIX)) return;
  // Failures are recovered by the bounded daily maintenance, not by reprinting.
  await bucket.file(copy.path, { generation: copy.generation }).delete({ ignoreNotFound: true }).catch(() => {});
}

/** Crash/abandoned-job recovery. Two days exceeds all normal checkout authorizations.
 * The timestamp-ordered prefix makes this bounded without walking the label library. */
export async function cleanupPackingPrintCopies(bucket: Pick<Bucket, 'getFiles'>, now = Date.now()) {
  if (typeof bucket.getFiles !== 'function') return { removed: 0, failed: 0 };
  const [files] = await bucket.getFiles({ prefix: PREFIX, endOffset: PREFIX + timeKey(now - 2 * 86400000),
    autoPaginate: false, maxResults: 500 });
  let removed = 0, failed = 0;
  for (let i = 0; i < files.length; i += 20) {
    const results = await Promise.allSettled(files.slice(i, i + 20).map(file => file.delete({ ignoreNotFound: true })));
    removed += results.filter(result => result.status === 'fulfilled').length;
    failed += results.filter(result => result.status === 'rejected').length;
  }
  return { removed, failed };
}
