import test from 'node:test';
import assert from 'node:assert/strict';
import { newFreePdfProject, newFreePdfPage, newFreePdfText } from './freePdf.js';
import { freePdfTrackingLayers, upgradeManualTracking } from './freePdfTracking.js';
import { STAFF_PDF_BARCODE_DEFAULT, staffBarcodeBoxes } from './staffPdfBarcode.js';

test('rastreio livre coincide fisicamente com o editor de bases, nas duas posições e com tamanho configurável', () => {
  for (const page of [newFreePdfPage(595.5, 842.25), newFreePdfPage(842.25, 595.5)]) {
    for (const size of [STAFF_PDF_BARCODE_DEFAULT, { widthMm: 37, heightMm: 15, horizontalScale: 1.4 }]) {
      const code = '0001234567890123456', layers = freePdfTrackingLayers(page, code, size);
      assert.equal(layers.length, 2); assert.notEqual(layers[0].id, layers[1].id);
      const expected = staffBarcodeBoxes(page.width, page.height, code, 3, size);
      for (const [index, layer] of layers.entries()) {
        assert.equal(layer.value, code); assert.deepEqual(layer.size, size);
        const actual = { x: layer.box.x * 72 / 300, y: page.height - (layer.box.y + layer.box.height) * 72 / 300, width: layer.box.width * 72 / 300, height: layer.box.height * 72 / 300 };
        for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(actual[key] - expected[index][key]) < 1e-9, key);
      }
      assert.ok(layers[0].box.y < layers[1].box.y);
    }
  }
  assert.throws(() => freePdfTrackingLayers(newFreePdfPage(50, 50), 'ABC123'), /pequena/);
});

test('migração do rastreio antigo conserva arte e fontes, é idempotente e preserva pares editados', () => {
  const project = newFreePdfProject(), page = project.pages[0], code = '0001234567890';
  const art = newFreePdfText(page, 1), old = { ...freePdfTrackingLayers(page, code)[0], name: 'Rastreio ' + code, locked: true };
  page.layers = [art, old];
  const next = upgradeManualTracking(project, code);
  assert.equal(next.pages[0].layers.length, 3); assert.equal(next.pages[0].layers[0], art);
  assert.equal(next.sources, project.sources); assert.equal(project.pages[0].layers.length, 2);
  assert.equal(upgradeManualTracking(next, code), next);
  const edited = { ...project, pages: [{ ...page, layers: [art, { ...old, locked: false }] }] };
  assert.equal(upgradeManualTracking(edited, code), edited);
});
