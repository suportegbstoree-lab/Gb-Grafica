import test from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { PDFDocument, degrees } from 'pdf-lib';
import { importFreePdfProject, importFreePdfSource, importFreePdfImage } from './freePdfProject';
const zip = (files: Record<string, Uint8Array>) => new Blob([new Uint8Array(zipSync(files))], { type: 'application/zip' });
test('projetos inválidos e caminhos externos são rejeitados antes de interpretar arquivos', async () => {
  await assert.rejects(() => importFreePdfProject(zip({ '../fora.png': new Uint8Array([1]) })), /inválidos/);
  await assert.rejects(() => importFreePdfProject(zip({})), /não encontrado/);
  await assert.rejects(() => importFreePdfProject(zip({ 'project.json': strToU8('<script>') })), /salvo pelo Editor/);
  await assert.rejects(() => importFreePdfProject(zip({ 'project.json': strToU8('{"schemaVersion":1,"pages":null}') })), /Estrutura/);
  await assert.rejects(() => importFreePdfImage(new Blob(['<svg/>'], { type: 'image/png' })), /válidas/);
});
test('PDF de origem preserva todas as páginas e normaliza a orientação visual sem exigir molde', async () => {
  const pdf = await PDFDocument.create(); pdf.addPage([240, 360]); pdf.addPage([240, 360]).setRotation(degrees(90));
  const result = await importFreePdfSource(new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' }), 'Original.pdf');
  assert.equal(result.pages.length, 2); assert.equal(result.pages[0].width, 240); assert.equal(result.pages[1].width, 360); assert.equal(result.pages[1].height, 240);
  assert.equal(result.pages[0].sourceId, result.pages[1].sourceId); assert.equal(result.pages[0].layers.length, 0);
  await assert.rejects(() => importFreePdfSource(new Blob(['%PDF-inválido'], { type: 'application/pdf' }), 'x.pdf'), /íntegro/);
});
