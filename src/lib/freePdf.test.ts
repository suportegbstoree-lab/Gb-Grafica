import test from 'node:test';
import assert from 'node:assert/strict';
import { fillFreePdfPages, validateFreePdfImageBudget, newFreePdfProject, newFreePdfText, newFreePdfPage, freePdfPixels, mmToPoints, pointsToMm, freePdfManifest, croppedImage, FULL_IMAGE_CROP, hitFreePdfLayer, validateFreePdfProject, pruneFreePdfAssets, type FreePdfImage } from './freePdf';
test('páginas preservam dimensões físicas, validam resolução real e começam sem exigir molde, imagem ou texto', () => {
  const project = newFreePdfProject(); assert.equal(project.pages.length, 1); assert.equal(project.pages[0].layers.length, 0);
  assert.equal(pointsToMm(project.pages[0].width), 210); assert.ok(freePdfPixels(project.pages[0]).width > 2400);
  assert.throws(() => newFreePdfPage(mmToPoints(5000), mmToPoints(5000)), /300 DPI/);
  assert.throws(() => newFreePdfPage(NaN, 40), /300 DPI/);
  assert.ok(validateFreePdfProject(project));
  assert.throws(() => validateFreePdfImageBudget({ ...project.pages[0], layers: [{ type: 'image', assetId: 'one' }, { type: 'image', assetId: 'two' }] as any }, { one: { width: 8000, height: 8000 }, two: { width: 1, height: 1 } } as any), /capacidade/);
});
test('recorte mantém o arquivo original e restaura proporção sem acumular perdas', () => {
  const page = newFreePdfPage(240, 360), layer: FreePdfImage = { type: 'image', id: crypto.randomUUID(), name: 'Foto', assetId: crypto.randomUUID(), box: { x: 100, y: 200, width: 600, height: 300 }, rotation: 0, opacity: 100, crop: FULL_IMAGE_CROP, flipX: false, flipY: false, keepRatio: true };
  const cropped = croppedImage(layer, { x: .5, y: 0, width: .5, height: 1 }, page); assert.equal(cropped.assetId, layer.assetId); assert.equal(cropped.box.width / cropped.box.height, 1);
  const restored = croppedImage(cropped, FULL_IMAGE_CROP, page); assert.equal(restored.box.width / restored.box.height, 2); assert.equal(layer.crop, FULL_IMAGE_CROP);
  assert.throws(() => croppedImage(layer, { x: .9, y: 0, width: .5, height: 1 }, page), /válido/);
});
test('seleção acompanha rotação da imagem e textos conservam formatação, sem compartilhar referências com a validação', () => {
  const project = newFreePdfProject(), line = newFreePdfText(project.pages[0], 1); project.pages[0].layers.push(line);
  line.line.text = 'Ágj\nTexto'; line.line.effects!.curve = 25;
  const validated = validateFreePdfProject(project); assert.equal(validated.pages[0].layers[0].type, 'text'); assert.notEqual(validated.pages[0].layers[0], line);
  const image = { type: 'image', box: { x: 100, y: 100, width: 200, height: 100 }, rotation: 90 } as FreePdfImage;
  assert.equal(hitFreePdfLayer({ x: 200, y: 60 }, image), true); assert.equal(hitFreePdfLayer({ x: 110, y: 150 }, image), false);
});
test('manifesto impede hash, páginas e geometrias arbitrários e o projeto rejeita referências ausentes', () => {
  const manifest = { schemaVersion: 1, outputName: 'Caderno de Laura', sha256: 'a'.repeat(64), pages: [{ width: 240, height: 360 }] };
  assert.equal(freePdfManifest(manifest).outputName, manifest.outputName);
  assert.throws(() => freePdfManifest({ ...manifest, sha256: 'x' }), /inválido/);
  assert.throws(() => freePdfManifest({ ...manifest, pages: [] }), /inválido/);
  assert.throws(() => freePdfManifest({ ...manifest, pages: [{ width: Infinity, height: 10 }] }), /300 DPI/);
  const project = newFreePdfProject(); project.pages[0].sourceId = crypto.randomUUID(); project.pages[0].sourcePage = 0;
  assert.throws(() => validateFreePdfProject(project), /Vínculo/);
  assert.deepEqual(pruneFreePdfAssets(newFreePdfProject()).assets, {});
});

test('manifesto conserva vínculo manual completo e rejeita rastreios parciais ou IDs inválidos', () => {
  const manifest = { schemaVersion: 1, outputName: 'Manual', sha256: 'a'.repeat(64), pages: [{ width: 240, height: 360 }], manualLabel: { importId: 'b'.repeat(64), revision: 'c'.repeat(32), number: 3, barcode: '0001234567890123' } };
  assert.deepEqual(freePdfManifest(manifest).manualLabel, manifest.manualLabel);
  for (const patch of [{ barcode: '' }, { barcode: ' br123 ' }, { importId: '../outro' }, { number: 0 }, { number: 1.5 }]) assert.throws(() => freePdfManifest({ ...manifest, manualLabel: { ...manifest.manualLabel, ...patch } }), /Vínculo/);
});

test('molde composto repete a frente e o verso em páginas independentes, recuperando rascunhos sem alterar a arte', () => {
  const template = newFreePdfProject(), sourceId = crypto.randomUUID();
  template.sources[sourceId] = { id: sourceId, name: 'base.pdf', blob: new Blob(['pdf'], { type: 'application/pdf' }) };
  template.pages[0].sourceId = sourceId; template.pages[0].sourcePage = 0;
  template.pages.push({ ...newFreePdfPage(), sourceId, sourcePage: 1 });
  template.pages[0].layers.push(newFreePdfText(template.pages[0], 1));
  const filled = fillFreePdfPages(template, template, 6);
  assert.deepEqual(filled.pages.map(page => page.sourcePage), [0, 1, 0, 1, 0, 1]);
  assert.equal(new Set(filled.pages.map(page => page.id)).size, 6);
  assert.equal(new Set(filled.pages.flatMap(page => page.layers.map(layer => layer.id))).size, 3);
  assert.equal(filled.sources[sourceId].blob, template.sources[sourceId].blob);
  assert.equal(filled.pages[0], template.pages[0]);
  assert.doesNotThrow(() => validateFreePdfProject(filled));
  assert.equal(fillFreePdfPages(filled, template, 6), filled);
});
