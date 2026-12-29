import { assertManualMinimumPages, manualLabelLink, type ManualLabelLink } from './workshopManualOrders.js';
import { DEFAULT_PDF_TEXT_EFFECTS, normalizeStaffPdfLine, STAFF_PDF_DPI, STAFF_PDF_MAX_PAGES, STAFF_PDF_SYSTEM_FONT, staffPdfOutputName, type PdfTextBox, type StaffPdfLine } from './staffPdf.js';
import { normalizeStaffBarcode, normalizeStaffBarcodeSize, STAFF_PDF_BARCODE_DEFAULT, type StaffBarcodeSize } from './staffPdfBarcode.js';
export const FREE_PDF_MAX_PIXELS = 64_000_000;
export const FREE_PDF_MAX_ASSETS_BYTES = 150 * 1024 * 1024;
export const FREE_PDF_MAX_LAYERS = 80;
export interface FreePdfAsset { id: string; name: string; blob: Blob; width: number; height: number }
export interface FreePdfSource { id: string; name: string; blob: Blob; baseId?: string }
export interface ImageCrop { x: number; y: number; width: number; height: number }
export const FULL_IMAGE_CROP: ImageCrop = { x: 0, y: 0, width: 1, height: 1 };
export interface FreePdfText { type: 'text'; id: string; name: string; line: StaffPdfLine; locked?: boolean }
export interface FreePdfImage { type: 'image'; id: string; name: string; assetId: string; box: PdfTextBox; crop: ImageCrop; rotation: number; opacity: number; flipX: boolean; flipY: boolean; keepRatio: boolean; locked?: boolean }
export interface FreePdfBarcode { type: 'barcode'; id: string; name: string; value: string; size: StaffBarcodeSize; box: PdfTextBox; rotation: number; opacity: number; locked?: boolean }
export type FreePdfLayer = FreePdfText | FreePdfImage | FreePdfBarcode;
/** Page sizes are PDF points; all editable geometry uses the existing 300-DPI coordinates. */
export interface FreePdfPage { id: string; width: number; height: number; background: string; sourceId?: string; sourcePage?: number; layers: FreePdfLayer[] }
export interface FreePdfProject { schemaVersion: 1; name: string; pages: FreePdfPage[]; assets: Record<string, FreePdfAsset>; sources: Record<string, FreePdfSource>; manualUnitPages?: number[] }
export interface FreePdfManifest { manualLabel?: ManualLabelLink; schemaVersion: 1; outputName: string; sha256: string; pages: { width: number; height: number }[] }
const finite = (n: unknown, min: number, max: number) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
export const mmToPoints = (mm: number) => mm * 72 / 25.4;
export const pointsToMm = (points: number) => points * 25.4 / 72;
export function freePdfPixels(page: Pick<FreePdfPage, 'width' | 'height'>) { return { width: Math.ceil(page.width * STAFF_PDF_DPI / 72), height: Math.ceil(page.height * STAFF_PDF_DPI / 72) }; }
export function validateFreePdfPageSize(page: { width: number; height: number }) {
  const pixels = freePdfPixels(page);
  if (!finite(page.width, 1, 14400) || !finite(page.height, 1, 14400) || pixels.width * pixels.height > FREE_PDF_MAX_PIXELS || Math.max(pixels.width, pixels.height) > 32767) throw new Error('O tamanho da página excede a capacidade de edição a 300 DPI.');
}
export function freePdfManifest(value: unknown): FreePdfManifest {
  const input = value as FreePdfManifest;
  if (!input || input.schemaVersion !== 1 || typeof input.outputName !== 'string' || !staffPdfOutputName(input.outputName) || input.outputName.length > 120 || typeof input.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.sha256) || !Array.isArray(input.pages) || input.pages.length < 1 || input.pages.length > STAFF_PDF_MAX_PAGES) throw new Error('Documento do editor livre inválido.');
  const pages = input.pages.map(page => { if (!page) throw new Error('Página inválida.'); validateFreePdfPageSize(page); return { width: page.width, height: page.height }; });
  const link = input.manualLabel === undefined ? undefined : manualLabelLink(input.manualLabel);
  if (link?.unitCount !== undefined) assertManualMinimumPages(link.unitCount, pages.length);
  return { schemaVersion: 1, outputName: staffPdfOutputName(input.outputName), sha256: input.sha256, pages, ...(link ? { manualLabel: link } : {}) };
}
export function newFreePdfPage(width = mmToPoints(210), height = mmToPoints(297)): FreePdfPage { validateFreePdfPageSize({ width, height }); return { id: crypto.randomUUID(), width, height, background: '#ffffff', layers: [] }; }
export function newFreePdfProject(): FreePdfProject { return { schemaVersion: 1, name: 'Personalizado', pages: [newFreePdfPage()], assets: {}, sources: {} }; }
export function layerBox(layer: FreePdfLayer) { return layer.type === 'text' ? layer.line.portrait : layer.box; }
export function withLayerBox<T extends FreePdfLayer>(layer: T, box: PdfTextBox): T { return (layer.type === 'text' ? { ...layer, line: { ...layer.line, portrait: box, landscape: { ...box } } } : { ...layer, box }) as T; }
export function newFreePdfText(page: FreePdfPage, index: number): FreePdfText {
  const size = freePdfPixels(page), id = crypto.randomUUID();
  const box = { x: size.width * .1, y: size.height * .15, width: size.width * .8, height: Math.min(size.height * .2, 600) };
  return { type: 'text', id, name: 'Texto ' + index, line: { id, kind: 'extra', fitBox: true, text: 'Seu texto aqui', fontId: STAFF_PDF_SYSTEM_FONT.id, fontSize: 150, color: '#000000', align: 'center', rotation: 0, effects: { ...DEFAULT_PDF_TEXT_EFFECTS }, portrait: box, landscape: { ...box } } };
}
export function fittedImageBox(page: FreePdfPage, width: number, height: number): PdfTextBox {
  const size = freePdfPixels(page), scale = Math.min(size.width * .7 / width, size.height * .7 / height);
  const w = width * scale, h = height * scale; return { x: (size.width - w) / 2, y: (size.height - h) / 2, width: w, height: h };
}
export function validImageCrop(crop: ImageCrop) {
  return crop && finite(crop.x, 0, 1) && finite(crop.y, 0, 1) && finite(crop.width, .001, 1) && finite(crop.height, .001, 1) && crop.x + crop.width <= 1.000001 && crop.y + crop.height <= 1.000001;
}
export function imageLocalPoint(point: { x: number; y: number }, layer: FreePdfLayer) {
  const box = layerBox(layer), angle = layer.type === 'text' ? 0 : layer.rotation * Math.PI / 180;
  const dx = point.x - box.x - box.width / 2, dy = point.y - box.y - box.height / 2;
  return { x: dx * Math.cos(angle) + dy * Math.sin(angle) + box.width / 2, y: -dx * Math.sin(angle) + dy * Math.cos(angle) + box.height / 2 };
}
export function hitFreePdfLayer(point: { x: number; y: number }, layer: FreePdfLayer) { const p = imageLocalPoint(point, layer), box = layerBox(layer); return p.x >= 0 && p.y >= 0 && p.x <= box.width && p.y <= box.height; }
export function clampLayerBox(box: PdfTextBox, page: FreePdfPage): PdfTextBox {
  const size = freePdfPixels(page), width = Math.min(size.width, Math.max(1, box.width)), height = Math.min(size.height, Math.max(1, box.height));
  return { x: Math.max(0, Math.min(size.width - width, box.x)), y: Math.max(0, Math.min(size.height - height, box.y)), width, height };
}
/** A crop changes only the visible rectangle, keeping the original asset and its pixels. */
export function croppedImage(layer: FreePdfImage, crop: ImageCrop, page: FreePdfPage): FreePdfImage {
  if (!validImageCrop(crop)) throw new Error('Selecione um recorte válido.');
  const ratio = (layer.box.width / layer.box.height) * (crop.width / layer.crop.width) / (crop.height / layer.crop.height);
  const width = layer.box.width, height = width / ratio;
  const size = freePdfPixels(page), scale = Math.min(1, size.width / width, size.height / height);
  return { ...layer, crop: { ...crop }, box: clampLayerBox({ x: layer.box.x + (layer.box.width - width * scale) / 2, y: layer.box.y + (layer.box.height - height * scale) / 2, width: width * scale, height: height * scale }, page) };
}
export function validateFreePdfImageBudget(page: FreePdfPage, assets: Record<string, FreePdfAsset>) {
  const ids = new Set(page.layers.flatMap(layer => layer.type === 'image' ? [layer.assetId] : []));
  let pixels = 0;
  for (const id of ids) { const asset = assets[id]; if (asset) pixels += asset.width * asset.height; }
  if (pixels > FREE_PDF_MAX_PIXELS) throw new Error('As imagens desta página excedem a capacidade de edição. Divida as imagens entre páginas.');
}
export function pruneFreePdfAssets(project: FreePdfProject): FreePdfProject {
  const assets = new Set(project.pages.flatMap(page => page.layers.flatMap(layer => layer.type === 'image' ? [layer.assetId] : [])));
  const sources = new Set(project.pages.flatMap(page => page.sourceId ? [page.sourceId] : []));
  return { ...project, assets: Object.fromEntries(Object.entries(project.assets).filter(([id]) => assets.has(id))), sources: Object.fromEntries(Object.entries(project.sources).filter(([id]) => sources.has(id))) };
}
export { STAFF_PDF_BARCODE_DEFAULT, normalizeStaffBarcode, normalizeStaffBarcodeSize };

export function validateFreePdfProject(value: unknown): FreePdfProject {
  const raw = value as FreePdfProject;
  const p = raw && { ...raw, pages: Array.isArray(raw.pages) ? raw.pages.map(page => page && ({ ...page, layers: Array.isArray(page.layers) ? page.layers.map(layer => ({ ...layer })) : page.layers })) : raw.pages } as FreePdfProject;
  const id = (value: unknown) => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
  const name = (value: unknown) => typeof value === 'string' && value.trim() && value.length <= 160;
  if (!p || p.schemaVersion !== 1 || !name(p.name) || !Array.isArray(p.pages) || !p.pages.length || p.pages.length > STAFF_PDF_MAX_PAGES || !p.assets || !p.sources || typeof p.assets !== 'object' || typeof p.sources !== 'object' || Array.isArray(p.assets) || Array.isArray(p.sources)) throw new Error('Projeto do editor livre inválido.');
  if (p.manualUnitPages !== undefined && (!Array.isArray(p.manualUnitPages) || !p.manualUnitPages.length || p.manualUnitPages.some(count => !Number.isSafeInteger(count) || count < 2) || p.manualUnitPages.reduce((sum, count) => sum + count, 0) !== p.pages.length)) throw new Error("Divisão das estações de trabalho inválida.");
  let bytes = 0;
  for (const [key, asset] of Object.entries(p.assets)) {
    if (!id(key) || !asset || asset.id !== key || !name(asset.name) || !(asset.blob instanceof Blob) || asset.blob.type !== 'image/png' || !asset.blob.size || asset.blob.size > 50 * 1024 * 1024 || !finite(asset.width, 1, 32767) || !finite(asset.height, 1, 32767) || asset.width * asset.height > FREE_PDF_MAX_PIXELS) throw new Error('Imagem inválida no projeto.');
    bytes += asset.blob.size;
  }
  for (const [key, source] of Object.entries(p.sources)) {
    if (!id(key) || !source || source.id !== key || !name(source.name) || !(source.blob instanceof Blob) || source.blob.type !== 'application/pdf' || !source.blob.size || source.blob.size > 50 * 1024 * 1024) throw new Error('Base inválida no projeto.');
    bytes += source.blob.size;
  }
  if (bytes > FREE_PDF_MAX_ASSETS_BYTES) throw new Error('O projeto excede 150 MB em arquivos.');
  const ids = new Set<string>();
  for (const page of p.pages) {
    if (!page || !id(page.id) || ids.has(page.id) || !/^#[a-f0-9]{6}$/i.test(page.background) || !Array.isArray(page.layers) || page.layers.length > FREE_PDF_MAX_LAYERS) throw new Error('Página inválida no projeto.');
    ids.add(page.id); validateFreePdfPageSize(page); validateFreePdfImageBudget(page, p.assets);
    if (page.sourceId !== undefined && (!id(page.sourceId) || !Object.hasOwn(p.sources, page.sourceId) || !Number.isInteger(page.sourcePage) || page.sourcePage! < 0 || page.sourcePage! >= STAFF_PDF_MAX_PAGES)) throw new Error('Vínculo da base inválido.');
    for (const layer of page.layers) {
      if (!layer || !id(layer.id) || ids.has(layer.id) || typeof layer.name !== 'string' || layer.name.length > 160 || (layer.locked !== undefined && typeof layer.locked !== 'boolean')) throw new Error('Elemento inválido no projeto.');
      ids.add(layer.id);
      if (layer.type === 'text') {
        layer.line = normalizeStaffPdfLine(layer.line); if (layer.line.id !== layer.id) throw new Error('Texto inválido.');
        layer.line = { ...layer.line, kind: 'extra', fitBox: true, landscape: { ...layer.line.portrait } };
      } else if (layer.type === 'image' || layer.type === 'barcode') {
        if (!finite(layer.rotation, -180, 180) || !finite(layer.opacity, 0, 100)) throw new Error('Ajuste do elemento inválido.');
        if (layer.type === 'image') {
          if (!id(layer.assetId) || !Object.hasOwn(p.assets, layer.assetId) || !validImageCrop(layer.crop) || typeof layer.flipX !== 'boolean' || typeof layer.flipY !== 'boolean' || typeof layer.keepRatio !== 'boolean') throw new Error('Recorte ou imagem inválidos.');
        } else { layer.value = normalizeStaffBarcode(layer.value); layer.size = normalizeStaffBarcodeSize(layer.size); }
      } else throw new Error('Tipo de elemento inválido.');
      const box = layerBox(layer), size = freePdfPixels(page);
      if (!box || !finite(box.x, 0, size.width) || !finite(box.y, 0, size.height) || !finite(box.width, 1, size.width) || !finite(box.height, 1, size.height) || box.x + box.width > size.width + 1 || box.y + box.height > size.height + 1) throw new Error('Elemento fora da página.');
    }
  }
  return p;
}

/** Keep existing artwork; append independent editable pages using the supplied template. */
export function fillFreePdfPages(project: FreePdfProject, template: FreePdfProject, minimum: number): FreePdfProject {
  if (project.pages.length >= minimum) return project;
  if (!Number.isSafeInteger(minimum) || minimum > STAFF_PDF_MAX_PAGES || !template.pages.length) throw new Error('Quantidade de páginas inválida.');
  const pages = [...project.pages];
  while (pages.length < minimum) {
    const source = template.pages[pages.length % template.pages.length];
    pages.push({ ...source, id: crypto.randomUUID(), layers: source.layers.map(layer => {
      const id = crypto.randomUUID(), copy = structuredClone(layer);
      return copy.type === 'text' ? { ...copy, id, line: { ...copy.line, id } } : { ...copy, id };
    }) });
  }
  return { ...project, pages, assets: { ...template.assets, ...project.assets }, sources: { ...template.sources, ...project.sources } };
}
