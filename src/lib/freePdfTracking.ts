import { type FreePdfPage, type FreePdfProject, type FreePdfBarcode } from './freePdf.js';
import { STAFF_PDF_DPI } from './staffPdf.js';
import { STAFF_BARCODE_VERSION, STAFF_PDF_BARCODE_DEFAULT, normalizeStaffBarcode, staffBarcodeBoxes, type StaffBarcodeSize } from './staffPdfBarcode.js';

/** Convert the base/mold editor's PDF coordinates (bottom origin) to the free canvas's top origin. */
export function freePdfTrackingLayers(page: FreePdfPage, barcode: string, size: StaffBarcodeSize = { ...STAFF_PDF_BARCODE_DEFAULT }, locked = false): FreePdfBarcode[] {
  const value = normalizeStaffBarcode(barcode), pixelsPerPoint = STAFF_PDF_DPI / 72;
  return staffBarcodeBoxes(page.width, page.height, value, STAFF_BARCODE_VERSION, size).map((box, index) => ({
    type: 'barcode', id: crypto.randomUUID(), name: `Rastreio ${value} · ${index === 0 ? 'topo' : 'rodapé'}`, value, size: { ...size }, rotation: 0, opacity: 100, locked,
    box: { x: box.x * pixelsPerPoint, y: (page.height - box.y - box.height) * pixelsPerPoint, width: box.width * pixelsPerPoint, height: box.height * pixelsPerPoint },
  }));
}

/** Upgrade only old automatic single-code layers. Preserve artwork and already edited pairs. */
export function upgradeManualTracking(project: FreePdfProject, barcode: string): FreePdfProject {
  let changed = false;
  const pages = project.pages.map(page => {
    const codes = page.layers.filter((layer): layer is FreePdfBarcode => layer.type === 'barcode' && layer.value === barcode);
    if (codes.length !== 1 || !codes[0].locked || codes[0].name !== 'Rastreio ' + barcode) return page;
    changed = true;
    return { ...page, layers: [...page.layers.filter(layer => layer.id !== codes[0].id), ...freePdfTrackingLayers(page, barcode, codes[0].size, true)] };
  });
  return changed ? { ...project, pages } : project;
}
