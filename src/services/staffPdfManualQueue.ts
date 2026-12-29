import { PDFDocument } from 'pdf-lib';
import { freePdfManifest, validateFreePdfProject } from '../lib/freePdf';
import { STAFF_DOCUMENT_MAX_BYTES } from '../lib/staffDocument';
import type { ManualQueueItem, PreparedManualPdf } from '../lib/staffPdfQueue';
import { exportFreePdfProject, importFreePdfProject } from './freePdfProject';
import { drawStaffPdfCompoundMarker, editedStaffPdfPage } from './staffPdfRender';

export async function manualPdfDigest(pdf: Blob) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await pdf.arrayBuffer()))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function base64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer()), chunks: string[] = [];
  for (let start = 0; start < bytes.length; start += 32768) chunks.push(String.fromCharCode(...bytes.subarray(start, start + 32768)));
  return btoa(chunks.join(''));
}
function blobFromBase64(value: unknown, type: string) {
  if (typeof value !== 'string' || !value || value.length > 210 * 1024 * 1024 || value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error('Arquivo do pedido manual inválido no JSON.');
  const binary = atob(value); return new Blob([Uint8Array.from(binary, character => character.charCodeAt(0))], { type });
}
export async function serializeManualPdf(manual: PreparedManualPdf) {
  return { manifest: manual.manifest, rendered: Boolean(manual.rendered), pdf: await base64(manual.pdf), project: await base64(await exportFreePdfProject(manual.project)) };
}
export async function readManualPdf(input: unknown): Promise<PreparedManualPdf> {
  const value = input as any, manifest = freePdfManifest(value?.manifest);
  if (!manifest.manualLabel || (value.rendered !== undefined && typeof value.rendered !== 'boolean')) throw new Error('Vínculo do pedido manual ausente no JSON.');
  const pdf = blobFromBase64(value.pdf, 'application/pdf');
  if (pdf.size > STAFF_DOCUMENT_MAX_BYTES || await manualPdfDigest(pdf) !== manifest.sha256) throw new Error('O PDF do pedido manual está incompleto ou foi alterado.');
  const document = await PDFDocument.load(await pdf.arrayBuffer(), { updateMetadata: false });
  if (document.getPageCount() !== manifest.pages.length || document.getPages().some((page, index) => Math.abs(page.getWidth() - manifest.pages[index].width) > .1 || Math.abs(page.getHeight() - manifest.pages[index].height) > .1)) throw new Error('As páginas do pedido manual diferem do arquivo salvo.');
  const project = validateFreePdfProject(await importFreePdfProject(blobFromBase64(value.project, 'application/zip')));
  if (project.pages.length !== manifest.pages.length || project.pages.some((page, index) => Math.abs(page.width - manifest.pages[index].width) > .1 || Math.abs(page.height - manifest.pages[index].height) > .1 || page.layers.filter(layer => layer.type === 'barcode' && layer.value === manifest.manualLabel!.barcode && layer.opacity === 100).length < 2)) throw new Error('O projeto editável não corresponde ao pedido manual.');
  return { pdf, project, manifest, rendered: Boolean(value.rendered) };
}
/** Compose the same batch/channel marker as template jobs, once, before reserving the immutable document. */
export async function renderManualQueueItem(item: ManualQueueItem): Promise<PreparedManualPdf> {
  if (item.manual.rendered) return item.manual;
  const marker = item.job.compoundMarker ?? item.job.marketplaceMarker;
  if (!marker) return { ...item.manual, rendered: true };
  const pdf = await PDFDocument.load(await item.manual.pdf.arrayBuffer(), { updateMetadata: false });
  for (const [index, page] of pdf.getPages().entries()) if ((item.manual.manifest.manualLabel?.unitCount ?? 0) > 1 ? index % 2 === 0 : editedStaffPdfPage(index, pdf.getPageCount())) await drawStaffPdfCompoundMarker(pdf, page, item.job.compoundMarker ? item.job.barcode : undefined, marker, item.job.marketplace);
  const blob = new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' });
  return { ...item.manual, pdf: blob, rendered: true, manifest: { ...item.manual.manifest, sha256: await manualPdfDigest(blob) } };
}
