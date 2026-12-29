import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { FREE_PDF_MAX_ASSETS_BYTES, FREE_PDF_MAX_PIXELS, newFreePdfPage, pruneFreePdfAssets, validateFreePdfProject, type FreePdfAsset, type FreePdfProject, type FreePdfSource } from '../lib/freePdf';
import { MAX_ARTWORK_BYTES, matchesArtworkSignature, sanitizeArtworkName } from '../lib/artwork';
import { STAFF_PDF_MAX_PAGES } from '../lib/staffPdf';
import { freePdfCanvasBlob } from './freePdfRender';
export async function importFreePdfImage(file: Blob, name = 'Imagem'): Promise<FreePdfAsset> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || !file.size || file.size > MAX_ARTWORK_BYTES || !matchesArtworkSignature(file.type, new Uint8Array(await file.slice(0, 16).arrayBuffer()))) throw new Error('Use imagens JPG, PNG ou WebP válidas de até 50 MB.');
  let image: ImageBitmap;
  try { image = await createImageBitmap(file); } catch { throw new Error('Não foi possível ler a imagem.'); }
  const canvas = document.createElement('canvas');
  try {
    if (!image.width || !image.height || image.width * image.height > FREE_PDF_MAX_PIXELS || Math.max(image.width, image.height) > 32767) throw new Error('A imagem excede a capacidade de edição. Nenhuma redução foi aplicada.');
    // Normalize orientation and discard embedded metadata, preserving the original pixel count.
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d'); if (!context) throw new Error('Canvas indisponível.'); context.drawImage(image, 0, 0);
    const blob = await freePdfCanvasBlob(canvas); if (blob.size > MAX_ARTWORK_BYTES) throw new Error('A imagem preparada excede 50 MB.');
    return { id: crypto.randomUUID(), name: sanitizeArtworkName(name), blob, width: image.width, height: image.height };
  } finally { image.close(); canvas.width = canvas.height = 1; }
}
export async function importFreePdfSource(blob: Blob, name: string, baseId?: string) {
  if (blob.type !== 'application/pdf' || !blob.size || blob.size > MAX_ARTWORK_BYTES || !matchesArtworkSignature(blob.type, new Uint8Array(await blob.slice(0, 8).arrayBuffer()))) throw new Error('Use um PDF válido de até 50 MB.');
  let pdf: PDFDocument;
  try { pdf = await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false }); } catch { throw new Error('Não foi possível abrir o PDF. Confira se o arquivo está íntegro e sem senha.'); }
  if (!pdf.getPageCount() || pdf.getPageCount() > STAFF_PDF_MAX_PAGES) throw new Error('Use uma base de até 16 páginas.');
  const source: FreePdfSource = { id: crypto.randomUUID(), name: sanitizeArtworkName(name), blob, ...(baseId ? { baseId } : {}) };
  const pages = pdf.getPages().map((page, index) => {
    const rotated = Math.abs(page.getRotation().angle % 180) === 90, crop = page.getCropBox();
    if (page.getRotation().angle % 90 !== 0) throw new Error('Rotação da base não suportada.');
    return { ...newFreePdfPage(rotated ? crop.height : crop.width, rotated ? crop.width : crop.height), sourceId: source.id, sourcePage: index };
  });
  return { source, pages };
}
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
export async function exportFreePdfProject(original: FreePdfProject) {
  const project = pruneFreePdfAssets(original); validateFreePdfProject(project);
  const files: Record<string, Uint8Array> = {};
  const assets = [], sources = [];
  for (const asset of Object.values(project.assets)) { const file = 'assets/' + asset.id + '.png'; files[file] = new Uint8Array(await asset.blob.arrayBuffer()); assets.push({ id: asset.id, name: asset.name, width: asset.width, height: asset.height, file }); }
  for (const source of Object.values(project.sources)) { const file = 'sources/' + source.id + '.pdf'; files[file] = new Uint8Array(await source.blob.arrayBuffer()); sources.push({ id: source.id, name: source.name, ...(source.baseId ? { baseId: source.baseId } : {}), file }); }
  files['project.json'] = strToU8(JSON.stringify({ schemaVersion: 1, name: project.name, pages: project.pages, manualUnitPages: project.manualUnitPages, assets, sources }));
  if (files['project.json'].length > MAX_MANIFEST_BYTES) throw new Error('O projeto contém informações demais. Divida o trabalho em projetos menores.');
  return new Blob([new Uint8Array(zipSync(files, { level: 0 }))], { type: 'application/zip' });
}
async function readFreePdfProject(file: Blob): Promise<FreePdfProject> {
  if (!file.size || file.size > FREE_PDF_MAX_ASSETS_BYTES + MAX_MANIFEST_BYTES + 1024 * 1024) throw new Error('Projeto inválido ou maior que 150 MB.');
  let total = 0, count = 0;
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter(entry) {
    if (++count > 350 || !/^(?:project\.json|assets\/[a-f0-9-]{36}\.png|sources\/[a-f0-9-]{36}\.pdf)$/.test(entry.name) || entry.originalSize > MAX_ARTWORK_BYTES || (total += entry.originalSize) > FREE_PDF_MAX_ASSETS_BYTES + MAX_MANIFEST_BYTES) throw new Error('O projeto contém arquivos inválidos ou excede o limite.');
    return true;
  } });
  if (!entries['project.json'] || entries['project.json'].length > MAX_MANIFEST_BYTES) throw new Error('Projeto editável não encontrado.');
  const data = JSON.parse(strFromU8(entries['project.json']));
  if (data.schemaVersion !== 1 || typeof data.name !== 'string' || !Array.isArray(data.pages) || !data.pages.length || data.pages.length > STAFF_PDF_MAX_PAGES || !Array.isArray(data.assets) || !Array.isArray(data.sources) || data.assets.length + data.sources.length > 320) throw new Error('Estrutura do projeto inválida.');
  const project = { schemaVersion: 1, name: data.name, pages: data.pages, assets: {}, sources: {}, ...(data.manualUnitPages === undefined ? {} : { manualUnitPages: data.manualUnitPages }) } as FreePdfProject;
  const used = new Set<string>();
  for (const asset of data.assets) {
    if (!asset || typeof asset.name !== 'string' || !/^[a-f0-9-]{36}$/.test(asset.id) || used.has(asset.id) || asset.file !== `assets/${asset.id}.png` || !entries[asset.file]) throw new Error('Imagem do projeto não encontrada.');
    used.add(asset.id);
    const image = await importFreePdfImage(new Blob([new Uint8Array(entries[asset.file])], { type: 'image/png' }), asset.name);
    if (image.width !== asset.width || image.height !== asset.height) throw new Error('As dimensões da imagem não correspondem ao projeto.');
    project.assets[asset.id] = { ...image, id: asset.id };
  }
  for (const source of data.sources) {
    if (!source || typeof source.name !== 'string' || !/^[a-f0-9-]{36}$/.test(source.id) || used.has(source.id) || source.file !== `sources/${source.id}.pdf` || !entries[source.file]) throw new Error('Base do projeto não encontrada.');
    used.add(source.id);
    const result = await importFreePdfSource(new Blob([new Uint8Array(entries[source.file])], { type: 'application/pdf' }), source.name);
    project.sources[source.id] = { ...result.source, id: source.id };
    for (const page of project.pages.filter(page => page.sourceId === source.id)) {
      const expected = result.pages[page.sourcePage]; if (!expected || Math.abs(expected.width - page.width) > .1 || Math.abs(expected.height - page.height) > .1) throw new Error('O tamanho da página difere da base.');
    }
  }
  return validateFreePdfProject(project);
}

export async function importFreePdfProject(file: Blob): Promise<FreePdfProject> {
  try { return await readFreePdfProject(file); }
  catch (error) { if (error instanceof TypeError || error instanceof SyntaxError || typeof (error as any)?.code === 'number') throw new Error('Não foi possível abrir o projeto. Use um arquivo salvo pelo Editor livre.'); throw error; }
}
