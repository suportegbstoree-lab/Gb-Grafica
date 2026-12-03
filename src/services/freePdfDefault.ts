import templateUrl from '../assets/free-pdf-default.pdf?url';
import { importFreePdfSource } from './freePdfProject';
import { type FreePdfProject } from '../lib/freePdf';
import { freePdfTrackingLayers } from '../lib/freePdfTracking';
import { STAFF_PDF_BARCODE_DEFAULT, normalizeStaffBarcode, type StaffBarcodeSize } from '../lib/staffPdfBarcode';

let template: Promise<Blob> | undefined;
export async function defaultFreePdfProject(): Promise<FreePdfProject> {
  const blob = await (template ??= fetch(templateUrl).then(async response => {
    if (!response.ok) throw new Error('Não foi possível carregar o molde padrão. Tente novamente.');
    return new Blob([await response.arrayBuffer()], { type: 'application/pdf' });
  }).catch(error => { template = undefined; throw error; }));
  const { source, pages } = await importFreePdfSource(blob, 'Molde padrão.pdf');
  return { schemaVersion: 1, name: 'Personalizado', pages, assets: {}, sources: { [source.id]: source } };
}
/** A Code 128 pair on each page, at the same positions as the base/mold editor. */
export async function withManualTracking(project: FreePdfProject, barcode: string, size: StaffBarcodeSize = { ...STAFF_PDF_BARCODE_DEFAULT }): Promise<FreePdfProject> {
  const value = normalizeStaffBarcode(barcode);
  return { ...project, pages: project.pages.map(page => ({ ...page, layers: [...page.layers.filter(layer => layer.type !== 'barcode' || layer.value !== value), ...freePdfTrackingLayers(page, value, size, true)] })) };
}
