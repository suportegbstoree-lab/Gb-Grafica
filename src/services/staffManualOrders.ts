import type { StaffManualOrdersApi } from '../lib/workshopManualOrders';
import { staffPdfRequest } from './staffPdfRequest';

export function manualOrdersClient(request = staffPdfRequest): StaffManualOrdersApi {
  return {
    async lookup(barcodes) {
      const codes = [...new Set(barcodes)]; let orders = {};
      for (let start = 0; start < codes.length; start += 100) orders = { ...orders, ...(await request('/manual-orders/lookup', { barcodes: codes.slice(start, start + 100) })).orders };
      return orders;
    },
    async recordWorksheet(sourceId, orders) {
      for (let start = 0; start < orders.length; start += 25) await request('/manual-orders/worksheet', { sourceId, orders: orders.slice(start, start + 25) });
    },
  };
}
