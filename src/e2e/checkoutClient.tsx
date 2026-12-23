import React from 'react';
import type { CheckoutApi, CheckoutSession } from '../lib/workshopCheckout';
import WorkshopCheckout from '../components/WorkshopCheckout';
import WorkshopProduction from '../components/WorkshopProduction';
export function checkoutFixtureClient(store: string, role: string): CheckoutApi {
  const base = '/__e2e/checkout-api/' + encodeURIComponent(store);
  const post = async (action: string, body: object = {}) => {
    const response = await fetch(base + '/' + action, { method: 'POST', headers: { 'content-type': 'application/json', 'x-e2e-checkout-role': role }, body: JSON.stringify(body) });
    const value = await response.json(); if (!response.ok) throw new Error(value.error || 'Falha no checkout'); return value;
  };
  const live = (next: (value: any) => void, error: (failure: Error) => void) => {
    const stream = new EventSource(base + '/live'); stream.onmessage = event => next(JSON.parse(event.data)); stream.onerror = () => error(new Error('Conexão interrompida.')); return () => stream.close();
  };
  return {
    downloadAgent: async () => {},
    preview: (id, label) => post('preview', { id, label }),
    packed: (count, next, error) => live(value => next(value.orders.filter(order => order.packedDay).sort((a, b) => b.packedDay.localeCompare(a.packedDay) || b.id.localeCompare(a.id)).slice(0, count)), error),
    stations: (next, error) => live(value => next(value.stations), error),
    watch: (id, next, error) => live(value => { const session = value.sessions.find((session: CheckoutSession) => session.id === id); if (session) next(session); }, error),
    pending: (next, error) => live(value => next(value.sessions.filter(session => session.status === 'uncertain')), error),
    scan: (code, stationId, printer, requestId) => post('scan', { code, stationId, printer, requestId }),
    verifyQuantity: (id, unitId, quantity, version) => post('verifyQuantity', { id, unitId, quantity, version }),
    confirm: (id, unitId) => post('confirm', { id, unitId }), print: (id, requestId, label, grantId, reprint) => post('print', { id, requestId, label, grantId, reprint }),
    bypass: (stationId, password) => post('bypass', { stationId, password }), refresh: id => post('refresh', { id }), cancel: id => post('cancel', { id }), resolve: (id, printed, reason) => post('resolve', { id, printed, reason }),
    settings: () => post('settings'), password: (password, expectedVersion) => post('password', { password, expectedVersion }), pair: name => post('pair', { name }), revoke: id => post('revoke', { id }),
  };
}
export function CheckoutFixture() {
  const params = new URLSearchParams(location.search), store = params.get('store') || 'default', role = params.get('role') || 'admin';
  const api = React.useMemo(() => checkoutFixtureClient(store, role), []);
  const production = React.useMemo(() => ({
    watch: (_day, next, error) => {
      const stream = new EventSource('/__e2e/checkout-api/' + encodeURIComponent(store) + '/live');
      stream.onmessage = event => next({ orders: JSON.parse(event.data).orders, pending: false, fromCache: false }); stream.onerror = () => error(new Error('Conexão interrompida')); return () => stream.close();
    }, importOrders: async () => {}, reconcile: async () => {}, mark: async () => {},
  }), []);
  return <main className="admin-controls min-h-screen space-y-8 bg-[#0b0b0d] p-5 text-white">{params.has('dashboard') ? <WorkshopProduction api={production} /> : <WorkshopCheckout api={api} owner={role} canManage={role === 'admin'} canBypass={role === 'admin'} />}</main>;
}
