import express from 'express';
import { createHash } from 'node:crypto';
import { memoryFirestore } from '../test/helpers/memoryFirestore.js';
import { workshopProductionRouter, productionBinding, productionEventId, newProductionEvent, applyProductionEvent } from '../src/server/workshopProduction.js';
import { PRODUCTION_ORDERS, PRODUCTION_EVENTS } from '../src/lib/workshopProduction.js';

export function mountE2EWorkshopProduction(app: express.Express) {
  const stores = new Map<string, ReturnType<typeof memoryFirestore> & { listeners: Set<express.Response> }>();
  app.use('/__e2e/production-api/:store', (req, res, next) => {
    const id = req.params.store;
    if (!stores.has(id)) stores.set(id, { ...memoryFirestore(), listeners: new Set() });
    const memory = stores.get(id)!;
    const role = req.get('x-e2e-production-role') || String(req.query.role || 'admin');
    res.locals.user = { uid: role, admin: role === 'admin', permissions: role === 'view' ? ['production.view'] : role === 'pack' ? ['production.view', 'production.manage'] : role === 'generate' ? ['documents.generate'] : [] };
    const publish = () => {
      const orders = [...memory.docs].filter(([path]) => path.startsWith(PRODUCTION_ORDERS + '/')).map(([path, value]) => ({ ...value, id: path.split('/').at(-1) }));
      const pending = [...memory.docs].some(([path, value]) => path.startsWith(PRODUCTION_EVENTS + '/') && value.state === 'pending');
      const body = 'data: ' + JSON.stringify({ orders, pending, fromCache: false }) + '\n\n';
      for (const listener of memory.listeners) listener.write(body);
    };
    if (req.path === '/live') {
      if (!['admin', 'generate', 'view', 'pack'].includes(role)) { res.sendStatus(403); return; }
      res.setHeader('Content-Type', 'text/event-stream'); res.setHeader('Cache-Control', 'no-store');
      res.flushHeaders(); memory.listeners.add(res); publish();
      req.on('close', () => memory.listeners.delete(res)); return;
    }
    res.on('finish', publish);
    if (req.path === '/seed-label') {
      if (role !== 'admin') { res.sendStatus(403); return; }
      const importId = 'a'.repeat(64), revision = 'b'.repeat(32), barcode = String(req.body.barcode);
      memory.docs.set('_staffLabelImports/' + importId, { state: 'ready', revision, name: 'Anterior.pdf' });
      memory.docs.set(`_staffLabelImports/${importId}/versions/${revision}/pages/1`, { state: 'ready', label: { tracking: { barcode } } });
      memory.docs.set('_staffLabelBarcodeIndex/active', { importId, revision, number: 1, barcode });
      res.json({ ok: true }); return;
    }
    if (req.path === '/consolidate') {
      if (!['admin', 'generate'].includes(role)) { res.sendStatus(403); return; }
      void (async () => {
        const bindings = (req.body.units ?? []).flatMap((unit: any) => {
          const value = productionBinding(unit, unit.barcode); return value ? [value] : [];
        });
        const fingerprint = createHash('sha256').update(JSON.stringify(bindings)).digest('hex');
        const event = memory.db.collection(PRODUCTION_EVENTS).doc(productionEventId(req.body.batchId, fingerprint));
        if (!(await event.get()).exists) await event.create(newProductionEvent(req.body.batchId, fingerprint, bindings, Date.now()));
        await applyProductionEvent(memory.db, event.id);
        res.json({ ok: true });
      })().catch(next);
      return;
    }
    workshopProductionRouter(() => memory.db)(req, res, next);
  });
}
