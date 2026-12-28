import { randomUUID, createHash } from 'node:crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { memoryFirestore } from './memoryFirestore';
import { workshopCheckoutService } from '../../src/server/workshopCheckout';
import { importProductionOrders, productionOrderId } from '../../src/server/workshopProduction';
import { CHECKOUT_SESSIONS } from '../../src/lib/workshopCheckout';
import { PRODUCTION_ORDERS } from '../../src/lib/workshopProduction';
export const checkoutBarcode = 'BR123456789012A';
export const labelOnlyBarcode = 'BR000000000007X';
export const legacyLabelBarcode = 'BR000000000008X';
export const checkoutActor = { uid: 'admin', admin: true, permissions: [] } as any;
export async function checkoutFixture(digestMetadata = false) {
  let clock = Date.now(), downloads = 0;
  const memory = memoryFirestore([['_staffProfiles/admin', { name: 'João Teste' }], ['_staffProfiles/operador', { name: 'Maria Operadora' }], ['_staffProfiles/operator', { name: 'João Teste' }]]);
  const label = { importId: 'a'.repeat(64), revision: 'b'.repeat(32), number: 1, name: 'Semana.pdf' };
  const pagePath = `_staffLabelImports/${label.importId}/versions/${label.revision}/pages/1`;
  memory.docs.set('_staffLabelImports/' + label.importId, { state: 'ready', revision: label.revision, name: label.name });
  memory.docs.set(pagePath, { state: 'ready', label: { tracking: { barcode: checkoutBarcode }, products: [{ sku: 'A', quantity: 2 }] } });
  memory.docs.set('_staffLabelBarcodeIndex/checkout', { ...label, barcode: checkoutBarcode });
  for (const [number, barcode, quantity] of [[2, labelOnlyBarcode, 2], [3, legacyLabelBarcode, undefined]] as const) {
    memory.docs.set(`_staffLabelImports/${label.importId}/versions/${label.revision}/pages/${number}`, { state: 'ready', label: { tracking: { barcode }, products: [{ sku: 'FOTO', description: 'Caderno personalizado com foto', variation: 'Azul', ...(quantity ? { quantity } : {}) }] } });
    memory.docs.set('_staffLabelBarcodeIndex/avulsa-' + number, { ...label, number, barcode });
  }
  await importProductionOrders(memory.db, [{ barcode: checkoutBarcode, reference: 'Pedido teste', dueDay: '2026-11-30', units: [JSON.stringify(['Caderneta Azul', 0]), JSON.stringify(['Caderneta Azul', 1])] }], clock);
  const document = await PDFDocument.create();
  const page = document.addPage([283.46, 425.2]);
  page.drawText('Etiqueta original', { x: 20, y: 400, font: await document.embedFont(StandardFonts.Helvetica), size: 10 });
  const bytes = Buffer.from(await document.save());
  const objects = new Map<string, { bytes: Buffer; metadata: any }>();
  for (const number of [1, 2, 3, 4]) objects.set(`staff-label-imports/${label.importId}/${label.revision}/${number}.pdf`, {
    bytes, metadata: { size: bytes.length, contentType: 'application/pdf', generation: '123',
      ...(digestMetadata ? { metadata: { gbPrintSha256: createHash('sha256').update(bytes).digest('hex') } } : {}) },
  });
  let gen = 123;
  const bucket = { file: (name: string, options?: any) => ({
    name,
    getMetadata: async () => { const object = objects.get(name); if (!object) throw new Error('Missing PDF'); return [object.metadata]; },
    getSignedUrl: async (settings: any) => {
      if (options?.generation && objects.get(name)?.metadata.generation !== options.generation) throw new Error('Generation mismatch');
      return ['https://storage.googleapis.com/test/' + name + '?generation=' + settings.queryParams.generation];
    },
    download: async () => { downloads++; const object = objects.get(name); if (!object || options?.generation !== object.metadata.generation) throw new Error('Generation required'); return [object.bytes]; },
    save: async (data: Buffer, settings: any) => {
      if (objects.has(name)) throw new Error('Cannot replace a PDF');
      objects.set(name, { bytes: data, metadata: { ...settings.metadata, size: data.length, generation: String(++gen) } });
    },
    delete: async () => { if (!options?.generation || objects.get(name)?.metadata.generation === options.generation) objects.delete(name); },
  }) } as any;
  const deps = { db: () => memory.db, bucket: () => bucket, now: () => clock };
  const service = workshopCheckoutService(deps);
  const pair = await service.pair(checkoutActor, { name: 'Embalagem 1' });
  const paired = await service.pairAgent({ code: pair.code, platform: 'win32', deviceName: 'Windows', printers: ['Térmica USB'] });
  const scan = (actor = checkoutActor, stationId = paired.stationId, requestId = randomUUID()) => service.scan(actor, { code: checkoutBarcode, stationId, printer: 'Térmica USB', requestId });
  const current = (id: string) => memory.docs.get(CHECKOUT_SESSIONS + '/' + id) as any;
  const order = () => memory.docs.get(PRODUCTION_ORDERS + '/' + productionOrderId(checkoutBarcode)) as any;
  async function verified(actor = checkoutActor) { const value = await scan(actor); for (const unit of value.units) await service.confirm(actor, { id: value.id, unitId: unit.id }); return current(value.id); }
  async function queued() { const value = await verified(); const requestId = randomUUID(); const job = await service.print(checkoutActor, { id: value.id, requestId, label }); return { value, requestId, ...job }; }
  return { ...memory, objects, originalBytes: bytes, deps, service, label, pagePath, paired, pair, scan, current, order, verified, queued, advance: (ms: number) => { clock += ms; }, get downloads() { return downloads; } };
}

export const testSpoolReceipt = (id: string, printer = 'Térmica USB') => ({ version: 1, jobId: 123, printer, document: 'GB-' + id, pages: 1, queueStatus: 0 });
