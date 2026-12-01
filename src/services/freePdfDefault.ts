import templateUrl from '../assets/free-pdf-default.pdf?url';
import { importFreePdfSource } from './freePdfProject';
import { freePdfPixels, type FreePdfBarcode, type FreePdfProject } from '../lib/freePdf';
import { STAFF_PDF_DPI } from '../lib/staffPdf';
import { STAFF_PDF_BARCODE_DEFAULT, normalizeStaffBarcode, type StaffBarcodeSize } from '../lib/staffPdfBarcode';
import { staffBarcodeCanvas } from './staffPdfBarcode';

let template: Promise<Blob> | undefined;
export async function defaultFreePdfProject(): Promise<FreePdfProject> {
  const blob = await (template ??= fetch(templateUrl).then(async response => {
    if (!response.ok) throw new Error('Não foi possível carregar o molde padrão. Tente novamente.');
    return new Blob([await response.arrayBuffer()], { type: 'application/pdf' });
  }).catch(error => { template = undefined; throw error; }));
  const { source, pages } = await importFreePdfSource(blob, 'Molde padrão.pdf');
  return { schemaVersion: 1, name: 'Personalizado', pages, assets: {}, sources: { [source.id]: source } };
}
/** A real Code 128 on both sides, within the cutting outline, above the artwork. */
export async function withManualTracking(project: FreePdfProject, barcode: string, size: StaffBarcodeSize = { ...STAFF_PDF_BARCODE_DEFAULT }): Promise<FreePdfProject> {
  const value = normalizeStaffBarcode(barcode), canvas = await staffBarcodeCanvas(value, undefined, size);
  try {
    const pages = project.pages.map(page => {
      const bounds = freePdfPixels(page), width = Math.min(canvas.width, bounds.width * .7), height = width * canvas.height / canvas.width;
      // The supplied A4 mold has a top cut line at 60 pt. Keep the code inside it (24 mm from the top).
      const y = Math.min(24 * STAFF_PDF_DPI / 25.4, Math.max(0, bounds.height - height));
      const layer: FreePdfBarcode = { type: 'barcode', id: crypto.randomUUID(), name: 'Rastreio ' + value, value, size, box: { x: (bounds.width - width) / 2, y, width, height }, rotation: 0, opacity: 100, locked: true };
      return { ...page, layers: [...page.layers.filter(layer => layer.type !== 'barcode' || layer.value !== value), layer] };
    });
    return { ...project, pages };
  } finally { canvas.width = canvas.height = 1; }
}
