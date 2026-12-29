import express from 'express';
import { defaultPdfLayout } from '../src/lib/staffPdf.js';
import { createHash } from 'node:crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { memoryFirestore } from '../test/helpers/memoryFirestore.js';
import { createStaffPdfLibraryRouter } from '../src/server/staffPdfLibrary.js';
import { createStaffDocumentRouters } from '../src/server/staffDocuments.js';
import { labelTrackingIndex } from '../src/server/staffLabelTracking.js';
import type { ImportedLabel } from '../src/lib/staffLabelImport.js';
import { manualOrderRef } from '../src/server/workshopManualOrders.js';
import { workshopProductionRouter } from '../src/server/workshopProduction.js';
import { workshopCheckoutService } from '../src/server/workshopCheckout.js';
import { CHECKOUT_SESSIONS, PRINT_STATION_VIEWS } from '../src/lib/workshopCheckout.js';
import { PRODUCTION_ORDERS } from '../src/lib/workshopProduction.js';
import { testSpoolReceipt } from '../test/helpers/workshopCheckoutFixture.js';

/** Isolated real routers, Firestore and Storage substitutes. No production credentials or network. */
export function mountE2EWorkshopManual(app: express.Express) {
  const scopes = new Map<string, Promise<express.Router>>();
  app.use('/__e2e/manual/:scope', (req, res, next) => {
    const scope = req.params.scope;
    if (!scopes.has(scope)) scopes.set(scope, build(scope));
    void scopes.get(scope)!.then(router => router(req, res, next)).catch(next);
  });
  async function build(scope: string) {
    const router = express.Router(), memory = memoryFirestore(), { db, docs } = memory;
    const objects = new Map<string, { bytes: Buffer; meta: any }>(); let generation = 10;
    const importId = 'a'.repeat(64), revision = 'b'.repeat(32), headerPath = '_staffLabelImports/' + importId;
    docs.set(headerPath, { id: importId, revision, name: 'Etiquetas da semana.pdf', state: 'ready', total: 4, count: 4, importedAt: Date.now(), confirmed: true, trackingVersion: 1 });
    for (const [index, name] of ['Cadernos com foto', 'Adesivos', '2 Receitas'].entries()) docs.set('_staffLabelCategories/' + String(index + 1).repeat(64), { name });
    const products = ['Caderno 10', 'Caderno 2', 'Adesivo Floral', 'Receitas da Maria'];
    const bucket = {
      name: 'e2e.test',
      combine: async (sources: any[], destination: any) => {
        const bytes = Buffer.concat(sources.map(source => objects.get(source.name)!.bytes));
        objects.set(destination.name, { bytes, meta: { generation: String(++generation), size: bytes.length } });
      },
      file(name: string, opts?: any) {
        function entry() { const result = objects.get(name); if (!result || opts?.generation && opts.generation !== String(result.meta.generation)) throw Object.assign(new Error('missing'), { code: 404 }); return result; }
        return { name, generation: opts?.generation, exists: async () => [objects.has(name)], getMetadata: async () => [entry().meta],
          download: async (range?: any) => [range ? entry().bytes.subarray(range.start, range.end + 1) : entry().bytes],
          save: async (bytes: Buffer, options: any) => { if (options.preconditionOpts?.ifGenerationMatch === 0 && objects.has(name)) throw Object.assign(new Error('exists'), { code: 412 }); objects.set(name, { bytes: Buffer.from(bytes), meta: { ...options.metadata, generation: String(++generation), size: bytes.length } }); },
          delete: async () => { objects.delete(name); },
          getSignedUrl: async () => [`/__e2e/manual/${scope}/files/${Buffer.from(name).toString('base64url')}`],
        };
      },
    };
    const baseId = 'a'.repeat(32), layoutId = 'b'.repeat(32), basePath = `staff-pdf-bases/${baseId}/original.pdf`;
    const basePdf = await PDFDocument.create(); basePdf.addPage([240, 240]);
    await bucket.file(basePath).save(Buffer.from(await basePdf.save()), { metadata: { contentType: 'application/pdf' } });
    docs.set('_staffPdfBases/' + baseId, { name: 'Kit de teste.pdf', status: 'ready', path: basePath, generation: objects.get(basePath)!.meta.generation, revision: baseId, pageCount: 1, pages: [{ width: 240, height: 240 }] });
    docs.set('_staffPdfLayouts/' + layoutId, { name: 'Kit de teste', enabled: true, revision: layoutId, layout: { ...defaultPdfLayout(), font_name: 'Arial', pos_x: 80, pos_y: 380, max_width_pixels: 840, max_height_pixels: 220, pos_x_landscape: 1000, pos_y_landscape: 600, max_width_pixels_landscape: 2000, max_height_pixels_landscape: 300 } });
    for (let i = 0; i < products.length; i++) {
      const barcode = '000123456789000' + i, key = createHash('sha256').update('product-' + i).digest('hex');
      const label = { number: i + 1, products: [{ key, sku: 'SKU' + i, description: products[i], variation: '', quantity: 1 }], tracking: { version: 1, barcode } };
      docs.set(`${headerPath}/versions/${revision}/pages/${i + 1}`, { state: 'ready', number: i + 1, label });
      docs.set(labelTrackingIndex(db, { id: importId, revision }, i + 1).path, { barcode, importId, revision, number: i + 1 });
      docs.set('_staffLabelProductCategories/' + key, { key, categoryId: (i < 2 ? '1' : i === 2 ? '2' : '3').repeat(64) });
      const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica), page = pdf.addPage([288, 432]);
      page.drawText(products[i], { x: 20, y: 390, size: 16, font }); page.drawText(barcode, { x: 20, y: 350, size: 13, font });
      await bucket.file(`staff-label-imports/${importId}/${revision}/${i + 1}.pdf`).save(Buffer.from(await pdf.save()), { metadata: { contentType: 'application/pdf' } });
    }
    // Orphan labels may have saved deadline/origin metadata, but no worksheet membership.
    for (const [barcode, dueDay] of [['0001234567890000', '2026-12-02'], ['0001234567890001', '2026-12-05']])
      docs.set(manualOrderRef(db, barcode).path, { barcode, dueDay });
    router.post('/seed-label-products', (req, res) => {
      const path = `${headerPath}/versions/${revision}/pages/${req.body.number}`;
      const saved = docs.get(path)!;
      const label = saved.label as ImportedLabel, first = label.products[0];
      docs.set(path, { ...saved, label: { ...label, products: req.body.quantities.map((quantity: number, index: number) => ({ ...first, sku: first.sku + '-' + index, variation: 'Variação ' + (index + 1), quantity })), ...(req.body.warning ? { warning: req.body.warning } : {}) } });
      res.json({ ok: true });
    });
    router.post('/seed-manual-metadata', (req, res) => {
      const { barcode, dueDay = null, marketplace } = req.body;
      const path = manualOrderRef(db, barcode).path;
      docs.set(path, { ...docs.get(path), barcode, dueDay, ...(marketplace ? { marketplace } : {}) });
      res.json({ ok: true });
    });
    // A fake Windows spooler drives the real checkout service and database.
    const checkout = workshopCheckoutService({ db: () => db, bucket: () => bucket as any });
    const administrator = { uid: 'ana', admin: true, name: 'Ana Teste', permissions: [] };
    docs.set('_staffProfiles/ana', { name: administrator.name });
    const paired = await checkout.pair(administrator, { name: 'Embalagem teste' });
    const station = await checkout.pairAgent({ code: paired.code, platform: 'win32', deviceName: 'Windows', printers: ['Térmica teste'] });
    router.get('/print-stations', (_req, res) => res.json([...docs].filter(([path]) => path.startsWith(PRINT_STATION_VIEWS + '/')).map(([path, value]) => ({ ...value, id: path.split('/').at(-1) }))));
    router.get('/checkout-state/:id', (req, res) => res.json(docs.get(CHECKOUT_SESSIONS + '/' + req.params.id) ?? null));
    router.get('/print-state', (_req, res) => res.json({
      jobs: [...docs].filter(([path]) => path.startsWith('_workshopPrintJobs/')).map(([, value]) => value),
      orders: [...docs].filter(([path]) => path.startsWith(PRODUCTION_ORDERS + '/')).map(([, value]) => value),
    }));
    router.post('/finish-print', async (req, res, next) => {
      try {
        const claimToken = 'a'.repeat(64), result = await checkout.next(station.stationId, { claimToken });
        if (!result.job) return void res.status(409).json({ error: 'Nenhuma tarefa' });
        const input = { id: result.job.id, claimToken };
        if (req.body.outcome === 'accepted') await checkout.start(station.stationId, input);
        await checkout.finish(station.stationId, { ...input, outcome: req.body.outcome, ...(req.body.outcome === 'accepted' ? { spool: testSpoolReceipt(input.id, 'Térmica teste') } : {}) });
        res.json({ ok: true });
      } catch (error) { next(error); }
    });
    router.use('/production', (_req, res, next) => { res.locals.user = { uid: 'ana', admin: false, permissions: ['documents.generate'] }; next(); }, workshopProductionRouter(() => db));
    router.get('/files/:file', (req, res) => { const entry = objects.get(Buffer.from(req.params.file, 'base64url').toString()); if (!entry) return void res.sendStatus(404); res.type(entry.meta.contentType || 'application/pdf').send(entry.bytes); });
    router.put('/files/:file', express.raw({ type: 'application/pdf', limit: '50mb' }), async (req, res) => {
      const path = Buffer.from(req.params.file, 'base64url').toString();
      if (objects.has(path)) return void res.sendStatus(412);
      await bucket.file(path).save(req.body, { metadata: { contentType: 'application/pdf', metadata: { zipcrc: req.get('x-goog-meta-zipcrc') } } }); res.sendStatus(200);
    });
    router.post('/upload/:id', express.raw({ type: 'application/pdf', limit: '50mb' }), (req, res) => {
      const name = `staff-documents/ana/${req.params.id}/upload.pdf`;
      objects.set(name, { bytes: req.body, meta: { contentType: 'application/pdf', generation: String(++generation), size: req.body.length, metadata: { ownerId: 'ana', documentId: req.params.id } } }); res.json({ saved: true });
    });
    router.get('/inspect', (_req, res) => res.json({
      documents: [...docs].filter(([path, value]) => path.startsWith('_staffDocuments/') && value.status === 'ready').map(([path, value]) => ({ id: path.split('/').at(-1), label: (value.customization as any)?.manualLabel })),
      items: [...docs].filter(([path]) => path.startsWith('_staffPdfBatchItems/')).map(([path, value]) => ({ id: path.split('/').at(-1), ...value })),
    }));
    const deps = { services: () => ({ db, bucket }) as any, origin: () => 'https://example.test', authorize: async () => ({ uid: 'ana', admin: false, permissions: ['documents.generate', 'checkout.operate'] }) };
    router.use('/library', createStaffPdfLibraryRouter(deps));
    router.use('/documents', createStaffDocumentRouters(deps).admin);
    return router;
  }
}
