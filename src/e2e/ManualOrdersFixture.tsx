import StaffLabelCategories from '../components/StaffLabelCategories';
import React from 'react';
import StaffPdfWorkspace from '../components/StaffPdfWorkspace';
import { useStaffPdfFixture } from './StaffPdfFixture';
import { labelCategoryClient, type StaffPdfApi } from '../services/staffPdfService';
import { manualOrdersClient } from '../services/staffManualOrders';
import { productionFixtureClient } from './productionClient';
import type { CheckoutApi } from '../lib/workshopCheckout';
import { staffPdfBatchApi, zipChecksum } from '../services/staffPdfBatchService';

export default function ManualOrdersFixture() {
  const { api: library } = useStaffPdfFixture(false, true), params = new URLSearchParams(location.search), scope = params.get('scope') || 'manual', legacy = params.has('legacy');
  const [labels, setLabels] = React.useState(params.has('labels'));
  const api = React.useMemo<StaffPdfApi>(() => {
    const root = '/__e2e/manual/' + scope;
    async function call(path: string, body?: object) {
      const response = await fetch(root + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const result = await response.json(); if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status }); return result;
    }
    const manualOrders = manualOrdersClient((path, body) => call('/library' + path, body as object));
    if (legacy) { delete manualOrders.importSharedWorksheet; delete manualOrders.listSharedWorksheet; }
    manualOrders.watchPacked = (codes, next, error) => {
      let active = true, busy = false;
      const refresh = async () => {
        if (!active || busy) return; busy = true;
        try {
          const status = await manualOrders.lookup(codes);
          if (active) next(new Set(codes.filter(code => status[code]?.packedDay)));
        } catch (failure) { if (active) error(failure as Error); }
        finally { busy = false; }
      };
      void refresh(); const timer = setInterval(refresh, 200);
      return () => { active = false; clearInterval(timer); };
    };
    const poll = (path: string, next: (value: any) => void, error: (failure: Error) => void) => {
      let live = true;
      const read = () => void call(path).then(value => { if (live && value) next(value); }).catch(failure => { if (live) error(failure); });
      read(); const timer = setInterval(read, 200);
      return () => { live = false; clearInterval(timer); };
    };
    const checkoutRequest = (path: string, body: object) => call('/library/checkout/' + path, body);
    const checkout = {
      stations: (next, error) => poll('/print-stations', next, error),
      watch: (id, next, error) => poll('/checkout-state/' + id, next, error),
      scan: (code, stationId, printer, requestId, fresh) => checkoutRequest('scan', { code, stationId, printer, requestId, fresh }),
      confirm: (id, unitId) => checkoutRequest('confirm', { id, unitId }),
      print: (id, requestId, label, grantId, reprint) => checkoutRequest('print', { id, requestId, label, grantId, reprint }),
      refresh: id => checkoutRequest('refresh', { id }),
      cancel: id => checkoutRequest('cancel', { id }),
    } as CheckoutApi;
    return { ...library, manualOrders, checkout, production: { ...productionFixtureClient(scope), importOrders: async (orders, sourceId) => { for (let start = 0; start < orders.length; start += 25) await call('/production/import', { orders: orders.slice(start, start + 25), ...(sourceId ? { sourceId } : {}) }); }, deadlines: async codes => { let days = {}; for (let start = 0; start < codes.length; start += 100) days = { ...days, ...(await call('/production/deadlines', { barcodes: codes.slice(start, start + 100) })).deadlines }; return days; } }, labelCategories: labelCategoryClient((path, body) => call('/library' + path, body as object)),
      generateFree: async (freePdf, pdf, requestId) => {
        const created = await call('/documents', { freePdf, requestId });
        if (created.document.status === 'ready') return created.document;
        if (!created.uploadExists) await fetch(root + '/upload/' + created.document.id, { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: pdf });
        return (await call('/documents/' + created.document.id + '/finalize', {})).document;
      },
      batches: { ...staffPdfBatchApi,
        list: cursor => call('/library/batches' + (cursor ? '?cursor=' + cursor : '')),
        create: async (requestId, name, marketplace) => (await call('/library/batches', { requestId, name, marketplace })).batch,
        addManual: async (id, documentId, marketplace) => (await call(`/library/batches/${id}/manual-items`, { documentId, marketplace })).item,
        save: (id, job, requestId, production) => call(`/library/batches/${id}/items`, { job, requestId, production }),
        recipe: (id, itemId) => call(`/library/batches/${id}/items/${itemId}`),
        upload: async (id, itemId, pdf) => {
          const target = await call(`/library/batches/${id}/items/${itemId}/upload`, { size: pdf.size, crc32: await zipChecksum(pdf) });
          if (target.uploaded) return;
          const response = await fetch(target.url, { method: 'PUT', headers: target.headers, body: pdf });
          if (!response.ok && response.status !== 412) throw new Error('Falha no upload do PDF de teste.');
        },
        complete: async (id, itemId) => { await call(`/library/batches/${id}/items/${itemId}/complete`, {}); },
        items: id => call(`/library/batches/${id}/items`),
        file: async (id, itemId) => (await call(`/library/batches/${id}/items/${itemId}/file`)).file,
        archive: (id, progress, format = 'zip') => call(`/library/batches/${id}/archive`, { ...progress, format }),
      },
    };
  }, [library, scope, legacy]);
  return <main className="admin-controls min-h-screen bg-[#0b0b0d] p-3 text-white sm:p-6">{!legacy && <button onClick={() => setLabels(value => !value)} className="mb-4 rounded-lg border border-gray-700 p-2">{labels ? 'Ir para Oficina de PDFs' : 'Ir para Importar etiquetas'}</button>}{labels ? <StaffLabelCategories api={api.labelCategories!} library={api} owner={'manual-fixture:' + scope}/> : <StaffPdfWorkspace fonts={[]} canManage canGenerate api={api} storageOwner={'manual-fixture:' + scope} onGenerated={async () => {}} />}</main>;
}
