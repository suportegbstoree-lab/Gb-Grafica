import type { ProductionUnit, WorkshopProductionApi } from '../lib/workshopProduction';
import WorkshopProduction from '../components/WorkshopProduction';
import React from 'react';

export function productionFixtureClient(store: string, role = 'admin'): WorkshopProductionApi & { consolidated(batchId: string, units: ProductionUnit[]): Promise<void> } {
  const base = '/__e2e/production-api/' + encodeURIComponent(store);
  async function post(path: string, body: object) {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-e2e-production-role': role }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error || 'Falha na produção'), { status: response.status });
    return result;
  }
  return {
    async importOrders(orders) { for (let start = 0; start < orders.length; start += 25) await post('/import', { orders: orders.slice(start, start + 25) }); },
    reconcile: () => post('/reconcile', {}),
    syncLabels: (input = {}) => post('/sync-labels', input),
    mark: (id, version, stage, day) => post('/mark', { id, version, stage, day }),
    consolidated: (batchId, units) => post('/consolidate', { batchId, units }),
    manualDetails: (day, metric, page, search) => post('/manual-design-details', { day, metric, page, search }),
  watchManualDesigns(day, next, error) {
      const source = new EventSource(base + '/live?role=' + role); let live = true, timer: ReturnType<typeof setTimeout>;
      const update = () => { clearTimeout(timer); timer = setTimeout(() => void post('/manual-designs', { day }).then(result => { if (live) next(result.metrics); }).catch(error), 50); };
      source.onmessage = update; source.onerror = () => error(new Error('Conexão dos indicadores manuais interrompida.'));
      return () => { live = false; clearTimeout(timer); source.close(); };
    },
    watch(_day, next, error) {
      const source = new EventSource(base + '/live?role=' + role);
      source.onmessage = event => next(JSON.parse(event.data));
      source.onerror = () => error(new Error('Conexão da produção interrompida.'));
      return () => source.close();
    },
  };
}
export function ProductionFixture() {
  const params = new URLSearchParams(location.search), role = params.get('production-role') || 'admin';
  const api = React.useMemo(() => productionFixtureClient(params.get('production-store') || 'default', role), []);
  return React.createElement('main', { className: 'admin-controls min-h-screen bg-[#0b0b0d] p-5 text-white' },
    React.createElement(WorkshopProduction, { api, canManage: role === 'admin' || role === 'pack' }));
}
