import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { newFreePdfProject } from '../lib/freePdf';
import { freePdfTrackingLayers } from '../lib/freePdfTracking';
import { DEFAULT_STAFF_PDF_COMPOUND_MARKER } from '../lib/staffPdfCompound';
import type { ManualQueueItem, PreparedManualPdf } from '../lib/staffPdfQueue';
import { manualPdfDigest, readManualPdf, renderManualQueueItem, serializeManualPdf } from './staffPdfManualQueue';

async function prepared(): Promise<PreparedManualPdf> {
  const project = newFreePdfProject(), barcode = '0001234567890001'; project.name = 'Pedido com foto';
  project.pages[0].layers = freePdfTrackingLayers(project.pages[0], barcode);
  const document = await PDFDocument.create(); document.addPage([project.pages[0].width, project.pages[0].height]);
  const pdf = new Blob([new Uint8Array(await document.save())], { type: 'application/pdf' });
  return { pdf, project, manifest: { schemaVersion: 1, outputName: project.name, sha256: await manualPdfDigest(pdf), pages: project.pages.map(({ width, height }) => ({ width, height })), manualLabel: { importId: 'a'.repeat(64), revision: 'b'.repeat(32), number: 1, barcode } } };
}

test('fila JSON conserva bytes do PDF, projeto editável e rastreio completo; rejeita corrupção e projeto de outro pedido', async () => {
  const original = await prepared(), serialized = await serializeManualPdf(original), restored = await readManualPdf(serialized);
  assert.deepEqual(new Uint8Array(await restored.pdf.arrayBuffer()), new Uint8Array(await original.pdf.arrayBuffer()));
  assert.deepEqual(restored.project, original.project);
  assert.deepEqual(restored.manifest, original.manifest);
  await assert.rejects(() => readManualPdf({ ...serialized, manifest: { ...serialized.manifest, sha256: '0'.repeat(64) } }), /incompleto ou foi alterado/);
  const other = await prepared(); other.project.pages[0].layers = [];
  await assert.rejects(async () => readManualPdf({ ...serialized, project: (await serializeManualPdf(other)).project }), /projeto editável/);
});

test('marcador do marketplace é aplicado uma vez e a retomada reutiliza o mesmo PDF e hash', async () => {
  const manual = await prepared();
  const item: ManualQueueItem = { kind: 'manual', id: crypto.randomUUID(), requestId: crypto.randomUUID(), fitMargin: 0, status: 'queued', manual, job: { kind: 'manual', outputName: manual.manifest.outputName, barcode: manual.manifest.manualLabel!.barcode, lines: [], marketplace: 'shopee', marketplaceMarker: DEFAULT_STAFF_PDF_COMPOUND_MARKER } };
  const rendered = await renderManualQueueItem(item);
  assert.equal(rendered.rendered, true); assert.notEqual(rendered.manifest.sha256, manual.manifest.sha256);
  assert.equal(await manualPdfDigest(rendered.pdf), rendered.manifest.sha256);
  const resumed = await renderManualQueueItem({ ...item, manual: await readManualPdf(await serializeManualPdf(rendered)) });
  assert.deepEqual(new Uint8Array(await resumed.pdf.arrayBuffer()), new Uint8Array(await rendered.pdf.arrayBuffer()));
  assert.equal(resumed.manifest.sha256, rendered.manifest.sha256);
});
