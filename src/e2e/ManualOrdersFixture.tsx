import React from 'react';
import StaffPdfWorkspace from '../components/StaffPdfWorkspace';
import { useStaffPdfFixture } from './StaffPdfFixture';
import { labelCategoryClient, type StaffPdfApi } from '../services/staffPdfService';
import { manualOrdersClient } from '../services/staffManualOrders';
import { productionFixtureClient } from './productionClient';
import { staffPdfBatchApi } from '../services/staffPdfBatchService';

export default function ManualOrdersFixture() {
  const { api: library } = useStaffPdfFixture(false, true), scope = new URLSearchParams(location.search).get('scope') || 'manual';
  const api = React.useMemo<StaffPdfApi>(() => {
    const root = '/__e2e/manual/' + scope;
    async function call(path: string, body?: object) {
      const response = await fetch(root + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const result = await response.json(); if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status }); return result;
    }
    return { ...library, manualOrders: manualOrdersClient((path, body) => call('/library' + path, body as object)), production: { ...productionFixtureClient(scope), importOrders: async orders => { for (let start = 0; start < orders.length; start += 25) await call('/production/import', { orders: orders.slice(start, start + 25) }); }, deadlines: async codes => { let days = {}; for (let start = 0; start < codes.length; start += 100) days = { ...days, ...(await call('/production/deadlines', { barcodes: codes.slice(start, start + 100) })).deadlines }; return days; } }, labelCategories: labelCategoryClient((path, body) => call('/library' + path, body as object)),
      generateFree: async (freePdf, pdf, requestId) => {
        const created = await call('/documents', { freePdf, requestId });
        if (created.document.status === 'ready') return created.document;
        if (!created.uploadExists) await fetch(root + '/upload/' + created.document.id, { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: pdf });
        return (await call('/documents/' + created.document.id + '/finalize', {})).document;
      },
      batches: { ...staffPdfBatchApi,
        list: cursor => call('/library/batches' + (cursor ? '?cursor=' + cursor : '')),
        create: async (requestId, name, marketplace) => (await call('/library/batches', { requestId, name, marketplace })).batch,
        addManual: async (id, documentId) => (await call(`/library/batches/${id}/manual-items`, { documentId })).item,
        items: id => call(`/library/batches/${id}/items`),
        file: async (id, itemId) => (await call(`/library/batches/${id}/items/${itemId}/file`)).file,
        archive: (id, progress, format = 'zip') => call(`/library/batches/${id}/archive`, { ...progress, format }),
      },
    };
  }, [library, scope]);
  return <main className="admin-controls min-h-screen bg-[#0b0b0d] p-3 text-white sm:p-6"><StaffPdfWorkspace fonts={[]} canManage canGenerate api={api} storageOwner={'manual-fixture:' + scope} onGenerated={async () => {}} /></main>;
}
