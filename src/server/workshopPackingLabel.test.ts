import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream, StandardFonts } from 'pdf-lib';
import { stampPackingLabel, cleanupPackingPrintCopies } from './workshopPackingLabel.js';
import { DEFAULT_STAFF_PDF_PACKING_MARKER } from '../lib/staffPdfCompound.js';

test('rodapé preserva dimensões e usa as configurações de posição, fonte e texto singular', async () => {
  const original = await PDFDocument.create();
  original.addPage([280, 420]);
  const bytes = Buffer.from(await original.save());
  const pagePdf = await PDFDocument.load(await stampPackingLabel(bytes, 'João Teste', 1, { ...DEFAULT_STAFF_PDF_PACKING_MARKER, y: 90, font: 'courier', size: 8 }));
  const page = pagePdf.getPage(0);
  assert.deepEqual(page.getSize(), { width: 280, height: 420 });
  const streams = page.node.Contents() as PDFArray;
  const content = Array.from({ length: streams.size() }, (_, i) => Buffer.from(decodePDFRawStream(streams.lookup(i, PDFRawStream)).decode()).toString()).join('\n');
  const font = await pagePdf.embedFont(StandardFonts.Courier);
  assert.ok(content.includes(font.encodeText('Embalado por João Teste • 1 Item').toString()));
  assert.match(content, / 8 Tf/);
  const position = /1 0 0 1 ([\d.]+) ([\d.]+) Tm/.exec(content)!;
  assert.ok(position && Number(position[2]) > 30 && Number(position[2]) < 50);
});

test('limpeza de cópias usa prefixo isolado e limite temporal, sem tocar nas etiquetas originais', async () => {
  const now = 1800000000000;
  let options: any, deleted = 0;
  const result = await cleanupPackingPrintCopies({ getFiles: async (query: any) => {
    options = query;
    return [[{ delete: async () => { deleted++; } }, { delete: async () => { throw new Error('offline'); } }]];
  } } as any, now);
  assert.equal(options.prefix, 'staff-label-imports/checkout-print-copies/');
  assert.equal(options.endOffset, options.prefix + String(now - 2 * 86400000).padStart(15, '0'));
  assert.equal(options.maxResults, 500);
  assert.equal(deleted, 1);
  assert.deepEqual(result, { removed: 1, failed: 1 });
});

test('metadados retornados pelo upload evitam uma requisição adicional mantendo geração e hash', async () => {
  const { createPackingPrintCopy } = await import('./workshopPackingLabel.js');
  const pdf = await PDFDocument.create(); pdf.addPage([280, 420]);
  const bytes = Buffer.from(await pdf.save());
  let reads = 0;
  const file: any = {
    metadata: {},
    async save(data: Buffer, options: any) {
      this.metadata = { ...options.metadata, generation: '99', size: data.length };
    },
    async getMetadata() { reads++; return [this.metadata]; },
    async delete() {},
  };
  const result = await createPackingPrintCopy({ file: () => file } as any, '1'.repeat(32), 1800000000000, bytes, 'João Teste', 1);
  assert.equal(reads, 0);
  assert.equal(result.printCopy.generation, '99');
  assert.equal(result.sha256, file.metadata.metadata.gbPrintSha256);
  // Provider versions which do not expose upload metadata safely fall back.
  file.save = async function (data: Buffer, options: any) { this.metadata = {}; this.saved = { ...options.metadata, generation: '100', size: data.length }; };
  file.getMetadata = async function () { reads++; return [this.saved]; };
  const fallback = await createPackingPrintCopy({ file: () => file } as any, '1'.repeat(32), 1800000000000, bytes, 'João Teste', 1);
  assert.equal(reads, 1);
  assert.equal(fallback.printCopy.generation, '100');
});
