import type { StaffManualOrdersApi } from '../lib/workshopManualOrders';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { MANUAL_DESIGN_SIGNAL } from '../lib/workshopManualMetrics';
import { PRODUCTION_EVENTS, PRODUCTION_ORDERS, fulfillmentDay, type ProductionOrder } from '../lib/workshopProduction';
import { staffPdfRequest } from './staffPdfRequest';

export function manualOrdersClient(request = staffPdfRequest): StaffManualOrdersApi {
  return {
    ...(request === staffPdfRequest ? { watchPacked(barcodes, next, error) {
      const codes = [...new Set(barcodes)];
      const groups = Array.from({length: Math.ceil(codes.length / 30)}, (_, i) => codes.slice(i * 30, i * 30 + 30));
      if (!groups.length) { next(new Set()); return () => {}; }
      const parts = new Map<number, string[]>();
      let live = true;
      const stops = groups.map((group, i) => onSnapshot(query(collection(db, PRODUCTION_ORDERS), where('barcode', 'in', group)), { includeMetadataChanges: true }, snapshot => {
        if (!live || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
        parts.set(i, snapshot.docs.flatMap(doc => { const order = doc.data() as ProductionOrder; return !order.cancelled && fulfillmentDay(order) ? [order.barcode] : []; }));
        if (parts.size === groups.length) next(new Set([...parts.values()].flat()));
      }, () => { if (live) error(new Error('Não foi possível acompanhar os pedidos embalados.')); }));
      return () => { live = false; stops.forEach(stop => stop()); };
    }, watchWorksheetChanges(refresh: (change?: { labels: boolean; library: boolean }) => void) {
      let revision: unknown, labels: unknown, library: unknown, initialized = false;
      return onSnapshot(doc(db, PRODUCTION_EVENTS, MANUAL_DESIGN_SIGNAL), { includeMetadataChanges: true }, snapshot => {
        if (snapshot.metadata.fromCache) return;
        const data = snapshot.data(), next = data?.revision;
        if (initialized && revision !== next) refresh({ labels: labels !== data?.labelsRevision, library: library !== data?.libraryRevision });
        revision = next; labels = data?.labelsRevision; library = data?.libraryRevision; initialized = true;
      }, () => { /* The unified refresh remain available offline or if denied. */ });
    } } : {}),
    async mark(label, stage) { await request('/manual-orders/mark', { label, stage }); },
    async markMany(labels, stage) { return (await request('/manual-orders/mark-many', { labels, stage })).results; },
    async lookup(barcodes) {
      const codes = [...new Set(barcodes)]; let orders = {};
      for (let start = 0; start < codes.length; start += 300) {
        const group = codes.slice(start, start + 300);
        const batches = Array.from({length: Math.ceil(group.length / 100)}, (_, i) => group.slice(i * 100, i * 100 + 100));
        orders = Object.assign(orders, ...await Promise.all(batches.map(async barcodes => (await request('/manual-orders/lookup', { barcodes })).orders)));
      }
      return orders;
    },
    async importSharedWorksheet(sourceId, orders, progress) {
      // Bounded both by order count and request body size; large multi-item orders travel alone.
      const size = (data: unknown) => new TextEncoder().encode(JSON.stringify(data)).length;
      if (orders.some(order => size(order) > 180000)) throw new Error('Um pedido excede o limite de dados. Confira as quantidades e os textos na planilha.');
      let start = 0;
      while (start < orders.length) {
        let end = start + 1;
        while (end < orders.length && end - start < 25 && size({ sourceId, orders: orders.slice(start, end + 1) }) < 200000) end++;
        await request('/manual-orders/shared-worksheet', { sourceId, orders: orders.slice(start, end) });
        start = end; progress?.(start);
      }
    },
    async listSharedWorksheet() {
      const orders = [];
      let cursor: string | undefined;
      do {
        const page = await request('/manual-orders/worksheet-list', { cursor });
        orders.push(...page.orders); cursor = page.next;
      } while (cursor);
      return orders;
    },
    async clearSharedWorksheet(orders) {
      const result: Awaited<ReturnType<NonNullable<StaffManualOrdersApi['clearSharedWorksheet']>>> = { removed: [], skipped: [] };
      for (let start = 0; start < orders.length; start += 25) {
        const response = await request('/manual-orders/worksheet-clear', { orders: orders.slice(start, start + 25) });
        result.removed.push(...response.removed); result.skipped.push(...response.skipped);
      }
      return result;
    },
    async clearImportDraft(sourceId, preserve, legacyOrders = []) {
      return request('/manual-orders/import-draft-clear', { sourceId, preserve, legacyOrders: legacyOrders.map(({barcode, units}) => ({barcode, units})) });
    },
    async moveObservationToManual(label) {
      return request('/manual-orders/observation-manual', { label });
    },
    async recordWorksheet(sourceId, orders) {
      for (let start = 0; start < orders.length; start += 25) await request('/manual-orders/worksheet', { sourceId, orders: orders.slice(start, start + 25) });
    },
  };
}
