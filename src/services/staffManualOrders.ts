import type { StaffManualOrdersApi } from '../lib/workshopManualOrders';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { MANUAL_DESIGN_SIGNAL } from '../lib/workshopManualMetrics';
import { PRODUCTION_EVENTS } from '../lib/workshopProduction';
import { staffPdfRequest } from './staffPdfRequest';

export function manualOrdersClient(request = staffPdfRequest): StaffManualOrdersApi {
  return {
    ...(request === staffPdfRequest ? { watchWorksheetChanges(refresh: () => void) {
      let revision: unknown, initialized = false;
      return onSnapshot(doc(db, PRODUCTION_EVENTS, MANUAL_DESIGN_SIGNAL), { includeMetadataChanges: true }, snapshot => {
        if (snapshot.metadata.fromCache) return;
        const next = snapshot.data()?.revision;
        if (initialized && revision !== next) refresh();
        revision = next; initialized = true;
      }, () => { /* Focus and the unified refresh remain available offline or if denied. */ });
    } } : {}),
    async lookup(barcodes) {
      const codes = [...new Set(barcodes)]; let orders = {};
      for (let start = 0; start < codes.length; start += 100) orders = { ...orders, ...(await request('/manual-orders/lookup', { barcodes: codes.slice(start, start + 100) })).orders };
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
    async recordWorksheet(sourceId, orders) {
      for (let start = 0; start < orders.length; start += 25) await request('/manual-orders/worksheet', { sourceId, orders: orders.slice(start, start + 25) });
    },
  };
}
