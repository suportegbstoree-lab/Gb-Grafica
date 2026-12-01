import { PDFDocument, rgb } from 'pdf-lib';
import { addStaffPdfSourcePage, drawStaffPdfText, prepareStaffPdfFonts } from './staffPdfRender';
import { staffPdfPreviewPage } from './pdfPreview';
import { staffBarcodeCanvas } from './staffPdfBarcode';
import { STAFF_BARCODE_VERSION } from '../lib/staffPdfBarcode';
import { freePdfPixels, validateFreePdfImageBudget, validateFreePdfPageSize, type FreePdfProject, type FreePdfPage, type FreePdfLayer } from '../lib/freePdf';
import type { PersonalizationFont } from '../lib/textCustomization';
import { MAX_ARTWORK_BYTES } from '../lib/artwork';
export interface FreePdfResources { background?: ImageBitmap; images: Map<string, ImageBitmap>; barcodes: Map<string, HTMLCanvasElement>; dispose(): void }
export async function prepareFreePdfResources(project: FreePdfProject, page: FreePdfPage, fonts: PersonalizationFont[], preview = true): Promise<FreePdfResources> {
  const resources: FreePdfResources = { images: new Map(), barcodes: new Map(), dispose() { resources.background?.close(); resources.images.forEach(image => image.close()); resources.barcodes.forEach(canvas => { canvas.width = canvas.height = 1; }); release?.(); } };
  let release: (() => void) | undefined;
  try {
    validateFreePdfPageSize(page); validateFreePdfImageBudget(page, project.assets);
    release = await prepareStaffPdfFonts(page.layers.flatMap(layer => layer.type === 'text' ? [layer.line] : []), fonts);
    if (preview && page.sourceId) {
      const source = project.sources[page.sourceId]; if (!source) throw new Error('A base desta página não está disponível.');
      resources.background = await createImageBitmap(await staffPdfPreviewPage(source.blob, (page.sourcePage ?? 0) + 1));
    }
    for (const layer of page.layers) {
      if (layer.type === 'image' && !resources.images.has(layer.assetId)) {
        const asset = project.assets[layer.assetId]; if (!asset) throw new Error('Uma imagem deste projeto não está disponível.');
        resources.images.set(layer.assetId, await createImageBitmap(asset.blob));
      } else if (layer.type === 'barcode') resources.barcodes.set(layer.id, await staffBarcodeCanvas(layer.value, STAFF_BARCODE_VERSION, layer.size));
    }
    return resources;
  } catch (error) { resources.dispose(); throw error; }
}
export function drawFreePdfPage(canvas: HTMLCanvasElement, project: FreePdfProject, page: FreePdfPage, fonts: PersonalizationFont[], resources: FreePdfResources, overlay = false) {
  const size = freePdfPixels(page); if (canvas.width !== size.width) canvas.width = size.width; if (canvas.height !== size.height) canvas.height = size.height;
  const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('O navegador não disponibilizou o canvas.');
  ctx.resetTransform(); ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, size.width, size.height); ctx.clip();
  if (!overlay) { ctx.fillStyle = page.background; ctx.fillRect(0, 0, size.width, size.height); if (resources.background) ctx.drawImage(resources.background, 0, 0, size.width, size.height); }
  try {
    for (const layer of page.layers) {
      if (layer.type === 'text') { drawStaffPdfText(ctx, size.width, size.height, [layer.line], fonts, 'portrait', 0); continue; }
      const { box } = layer;
      ctx.save();
      try { ctx.globalAlpha = layer.opacity / 100; ctx.translate(box.x + box.width / 2, box.y + box.height / 2); ctx.rotate(layer.rotation * Math.PI / 180);
      if (layer.type === 'image') {
        const image = resources.images.get(layer.assetId); if (!image) throw new Error('Imagem ainda não carregada.');
        ctx.scale(layer.flipX ? -1 : 1, layer.flipY ? -1 : 1);
        const crop = layer.crop; ctx.drawImage(image, crop.x * image.width, crop.y * image.height, crop.width * image.width, crop.height * image.height, -box.width / 2, -box.height / 2, box.width, box.height);
      } else {
        const barcode = resources.barcodes.get(layer.id); if (!barcode) throw new Error('Código de barras ainda não carregado.');
        ctx.fillStyle = '#ffffff'; ctx.fillRect(-box.width / 2, -box.height / 2, box.width, box.height); ctx.imageSmoothingEnabled = false; ctx.drawImage(barcode, -box.width / 2, -box.height / 2, box.width, box.height);
      }
      } finally { ctx.restore(); }
    }
  } finally { ctx.restore(); }
}
export function freePdfCanvasBlob(canvas: HTMLCanvasElement) { return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Não foi possível compor a página.')), 'image/png')); }
export async function exportFreePdf(project: FreePdfProject, fonts: PersonalizationFont[], progress?: (done: number, total: number) => void) {
  const pdf = await PDFDocument.create(), sources = new Map<string, PDFDocument>();
  pdf.setTitle(project.name); pdf.setAuthor('GB Gráfica');
  for (const [index, page] of project.pages.entries()) {
    validateFreePdfPageSize(page);
    const resources = await prepareFreePdfResources(project, page, fonts, false), canvas = document.createElement('canvas');
    try {
      let sheet;
      if (page.sourceId) {
        if (!sources.has(page.sourceId)) sources.set(page.sourceId, await PDFDocument.load(await project.sources[page.sourceId].blob.arrayBuffer(), { updateMetadata: false }));
        const source = sources.get(page.sourceId)!.getPage(page.sourcePage ?? 0); sheet = await addStaffPdfSourcePage(pdf, source);
      } else sheet = pdf.addPage([page.width, page.height]);
      if (Math.abs(sheet.getWidth() - page.width) > .1 || Math.abs(sheet.getHeight() - page.height) > .1) throw new Error('O tamanho da base mudou. Abra a base novamente.');
      if (!page.sourceId) { const color = [1, 3, 5].map(offset => parseInt(page.background.slice(offset, offset + 2), 16) / 255); sheet.drawRectangle({ x: 0, y: 0, width: page.width, height: page.height, color: rgb(color[0], color[1], color[2]) }); }
      if (page.layers.length) { drawFreePdfPage(canvas, project, page, fonts, resources, true); const blob = await freePdfCanvasBlob(canvas); sheet.drawImage(await pdf.embedPng(await blob.arrayBuffer()), { x: 0, y: 0, width: page.width, height: page.height }); }
      progress?.(index + 1, project.pages.length);
    } finally { resources.dispose(); canvas.width = canvas.height = 1; }
  }
  const bytes = new Uint8Array(await pdf.save()); if (bytes.length > MAX_ARTWORK_BYTES) throw new Error('O PDF final excede 50 MB. Reduza as imagens ou divida o projeto.');
  return new Blob([bytes], { type: 'application/pdf' });
}
