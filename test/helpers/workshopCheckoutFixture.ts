import { randomUUID, createHash } from 'node:crypto';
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
  const memory = memoryFirestore();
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
  const bytes = Buffer.from('%PDF-1.7\nPDF de etiqueta para teste'), bucket = { file: (name: string, options?: any) => ({ name, getMetadata: async () => [{ size: bytes.length, contentType: 'application/pdf', generation: '123', ...(digestMetadata ? { metadata: { gbPrintSha256: createHash('sha256').update(bytes).digest('hex') } } : {}) }], getSignedUrl: async (settings: any) => ['https://storage.googleapis.com/test/' + name + '?generation=' + settings.queryParams.generation], download: async () => { downloads++; if (options?.generation !== '123') throw new Error('Generation required'); return [bytes]; } }) } as any;
  const deps = { db: () => memory.db, bucket: () => bucket, now: () => clock };
  const service = workshopCheckoutService(deps);
  const pair = await service.pair(checkoutActor, { name: 'Embalagem 1' });
  const paired = await service.pairAgent({ code: pair.code, platform: 'win32', deviceName: 'Windows', printers: ['Térmica USB'] });
  const scan = (actor = checkoutActor, stationId = paired.stationId, requestId = randomUUID()) => service.scan(actor, { code: checkoutBarcode, stationId, printer: 'Térmica USB', requestId });
  const current = (id: string) => memory.docs.get(CHECKOUT_SESSIONS + '/' + id) as any;
  const order = () => memory.docs.get(PRODUCTION_ORDERS + '/' + productionOrderId(checkoutBarcode)) as any;
  async function verified(actor = checkoutActor) { const value = await scan(actor); for (const unit of value.units) await service.confirm(actor, { id: value.id, unitId: unit.id }); return current(value.id); }
  async function queued() { const value = await verified(); const requestId = randomUUID(); const job = await service.print(checkoutActor, { id: value.id, requestId, label }); return { value, requestId, ...job }; }
  return { ...memory, deps, service, label, pagePath, paired, pair, scan, current, order, verified, queued, advance: (ms: number) => { clock += ms; }, get downloads() { return downloads; } };
}

export const testSpoolReceipt = (id: string, printer = 'Térmica USB') => ({ version: 1, jobId: 123, printer, document: 'GB-' + id, pages: 1, queueStatus: 0 });
