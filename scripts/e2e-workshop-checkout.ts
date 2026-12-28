import express from 'express';
import { checkoutFixture, checkoutActor, checkoutBarcode, labelOnlyBarcode, legacyLabelBarcode } from '../test/helpers/workshopCheckoutFixture.js';
import { workshopCheckoutRouter, workshopPrintAgentRouter } from '../src/server/workshopCheckout.js';
import { CHECKOUT_SESSIONS, PRINT_STATION_VIEWS } from '../src/lib/workshopCheckout.js';
import { PRODUCTION_ORDERS } from '../src/lib/workshopProduction.js';
export function mountE2EWorkshopCheckout(app: express.Express) {
  const stores = new Map<string, ReturnType<typeof checkoutFixture>>();
  app.use('/__e2e/checkout-api/:store', (req, res, next) => {
    const store = req.params.store;
    if (!stores.has(store)) stores.set(store, checkoutFixture());
    void stores.get(store)!.then(f => {
      const listeners: Set<express.Response> = (f as any).listeners ??= new Set();
      const snapshot = () => ({
        stations: [...f.docs].filter(([path]) => path.startsWith(PRINT_STATION_VIEWS + '/')).map(([, data]) => data),
        sessions: [...f.docs].filter(([path]) => path.startsWith(CHECKOUT_SESSIONS + '/')).map(([, data]) => data),
        orders: [...f.docs].filter(([path]) => path.startsWith(PRODUCTION_ORDERS + '/')).map(([path, data]) => ({ ...data, id: path.split('/').at(-1) })),
        jobCount: [...f.docs.keys()].filter(path => path.startsWith('_workshopPrintJobs/')).length,
      });
      const publish = () => { const data = 'data: ' + JSON.stringify(snapshot()) + '\n\n'; for (const listener of listeners) listener.write(data); };
      res.locals.user = req.get('x-e2e-checkout-role') === 'operator' ? { uid: 'operator', admin: false, permissions: ['checkout.operate'] } : checkoutActor;
      if (req.path === '/live') { res.setHeader('Content-Type', 'text/event-stream'); res.setHeader('Cache-Control', 'no-store'); res.flushHeaders(); listeners.add(res); publish(); req.on('close', () => listeners.delete(res)); return; }
      res.on('finish', publish);
      if (req.path === '/state') { res.json(snapshot()); return; }
      if (req.path === '/expire-retry') { f.advance(16 * 60000); void f.service.heartbeat(f.paired.stationId, { printers: ['Térmica USB'] }).then(() => res.json(snapshot())).catch(next); return; }
      if (req.path === '/seed') {
        if (typeof req.body.buyerNote === 'string') f.order().buyerNote = req.body.buyerNote;
        if (req.body.singleWorksheet) f.order().required = f.order().required.slice(0, 1);
        if (req.body.units === 30 || req.body.units === 1) (f.docs.get(`_staffLabelImports/${f.label.importId}/versions/${f.label.revision}/pages/2`)!.label as any).products[0].quantity = req.body.units;
        if (req.body.unconfirmedRetry) {
          void (async () => {
            (f.docs.get(`_staffLabelImports/${f.label.importId}/versions/${f.label.revision}/pages/2`)!.label as any).products[0].quantity = req.body.units || 1;
            const stationId = f.paired.stationId, claimToken = 'c'.repeat(64);
            const value = await f.service.scan(checkoutActor, { code: labelOnlyBarcode, stationId, printer: 'Térmica USB', requestId: '10000000-0000-4000-8000-000000000001' });
            await f.service.password(checkoutActor, { password: 'senha-e2e-retry', expectedVersion: 0 });
            const grant = await f.service.bypass(checkoutActor, { stationId, password: 'senha-e2e-retry' });
            const task = await f.service.print(checkoutActor, { id: value.id, requestId: '10000000-0000-4000-8000-000000000002', label: value.labels[0], grantId: grant.id });
            await f.service.next(stationId, { claimToken }); await f.service.start(stationId, { id: task.jobId, claimToken });
            await f.service.finish(stationId, { id: task.jobId, claimToken, outcome: 'uncertain' });
            res.json({ stationId, barcode: labelOnlyBarcode });
          })().catch(next); return;
        }
        res.json({ stationId: f.paired.stationId, barcode: checkoutBarcode, labelOnlyBarcode, legacyLabelBarcode }); return; }
      if (req.path === '/mock-agent') {
        void (async () => {
          const claimToken = 'c'.repeat(64), id = f.paired.stationId;
          const result = await f.service.next(id, { claimToken });
          if (result.job) {
            if (req.body.outcome !== 'failed') await f.service.start(id, { id: result.job.id, claimToken });
            await f.service.finish(id, { id: result.job.id, claimToken, outcome: req.body.outcome || 'accepted', ...(req.body.withoutSpool ? {} : {
              submission: { version: 1, engine: 'sumatra', taskId: result.job.id, printer: result.job.printer, sourceSha256: result.job.sha256, renderedSha256: 'e'.repeat(64), exitCode: 0, pages: 1 },
            }) });
          }
          res.json(snapshot());
        })().catch(next); return;
      }
      if (req.path.startsWith('/agent/')) { req.url = req.url.slice('/agent'.length); workshopPrintAgentRouter(f.deps)(req, res, next); return; }
      workshopCheckoutRouter(f.deps)(req, res, next);
    }).catch(next);
  });
  app.use('/__e2e/checkout-api/:store', (error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(error.status || 500).json({ error: error.message }); });
}
