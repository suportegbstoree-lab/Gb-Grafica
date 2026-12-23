import { MANUAL_DESIGN_SIGNAL } from '../lib/workshopManualMetrics';
import { collection, doc, onSnapshot, query, where, limit } from 'firebase/firestore';
import { db } from '../firebase';
import { staffPdfRequest } from './staffPdfRequest';
import { PRODUCTION_ORDERS, PRODUCTION_EVENTS, productionPeriod, type ProductionOrder, type WorkshopProductionApi } from '../lib/workshopProduction';

export const workshopProductionApi: WorkshopProductionApi = {
  manualDetails: (day, metric, page, search) => staffPdfRequest('/production/manual-design-details', { day, metric, page, search }),
  watchManualDesigns(day, next, error) {
    let live = true, running = false, dirty = false, timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      dirty = true;
      if (running || !live) return;
      running = true;
      try {
        while (live && dirty) {
          dirty = false;
          const result = await staffPdfRequest('/production/manual-designs', { day });
          if (live) next(result.metrics);
        }
      } catch { if (live) error(new Error('Não foi possível atualizar os designs manuais. Reconecte o painel para tentar novamente.')); }
      finally { running = false; }
    };
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => void refresh(), 150); };
    const stop = onSnapshot(doc(db, PRODUCTION_EVENTS, MANUAL_DESIGN_SIGNAL), { includeMetadataChanges: true }, schedule,
      () => { if (live) error(new Error('A leitura dos indicadores manuais foi recusada. Confira a conexão e o acesso ao painel.')); });
    const fallback = setInterval(schedule, 60000);
    window.addEventListener('online', schedule); window.addEventListener('gb:manual-orders-updated', schedule);
    return () => { live = false; stop(); clearTimeout(timer); clearInterval(fallback); window.removeEventListener('online', schedule); window.removeEventListener('gb:manual-orders-updated', schedule); };
  },
  async deadlines(barcodes) {
    let days: Record<string, string | null> = {};
    const codes = [...new Set(barcodes)];
    for (let start = 0; start < codes.length; start += 100)
      days = { ...days, ...(await staffPdfRequest('/production/deadlines', { barcodes: codes.slice(start, start + 100) })).deadlines };
    return days;
  },
  async importOrders(orders) {
    for (let start = 0; start < orders.length; start += 25)
      await staffPdfRequest('/production/import', { orders: orders.slice(start, start + 25) });
  },
  syncLabels: (input = {}) => staffPdfRequest('/production/sync-labels', input),
  reconcile: () => staffPdfRequest('/production/reconcile', {}),
  mark: (id, version, stage, day) => staffPdfRequest('/production/mark', { id, version, stage, day }),
  watch(day, next, error) {
    const source = collection(db, PRODUCTION_ORDERS), { start } = productionPeriod(day);
    const queries = [query(source, where('open', '==', true)), query(source, where('lastEventDay', '>=', start)), query(source, where('dueDay', '==', day))];
    const parts = new Map<number, { orders: ProductionOrder[]; cached: boolean }>();
    let syncing = false, linkOffset = 0;
    let live = true, pending = false, running = false, retry: ReturnType<typeof setTimeout> | undefined;
    const failed = (failure: { code?: string }) => {
      if (live) error(new Error(failure.code === 'permission-denied'
        ? 'A leitura da produção foi recusada. Confira o acesso da sua função e se as regras do painel foram publicadas.'
        : 'Não foi possível acompanhar a produção. Confira a conexão e tente reconectar o painel.'));
    };
    const publish = () => {
      if (!live || parts.size !== queries.length) return;
      const merged = new Map<string, ProductionOrder>();
      for (const part of parts.values()) for (const order of part.orders)
        if (!merged.has(order.id) || order.version > merged.get(order.id)!.version) merged.set(order.id, order);
      const orders = [...merged.values()];
      next({ orders, pending, fromCache: [...parts.values()].some(part => part.cached) });
    };
    const syncLinks = async () => {
      if (!live || syncing || parts.size !== queries.length) return;
      syncing = true;
      try {
        const barcodes = [...new Set([...parts.values()].flatMap(part => part.orders.map(order => order.barcode)))];
        if (linkOffset >= barcodes.length) linkOffset = 0;
        const selection = barcodes.slice(linkOffset, linkOffset + 100); linkOffset += selection.length;
        for (let i = 0; live && i < selection.length; i += 25) await workshopProductionApi.syncLabels!({ barcodes: selection.slice(i, i + 25) });
      } catch { /* The explicit repair button reports failures and can retry. */ }
      finally { syncing = false; }
    };
    const firstSync = setTimeout(() => void syncLinks(), 1500);
    const linksTimer = setInterval(() => void syncLinks(), 60000);
    const recover = async () => {
      if (!live || running || !pending) return;
      running = true;
      let recovered = false;
      try { await workshopProductionApi.reconcile(); recovered = true; }
      catch { /* The pending receipt remains visible and is retried without touching generation. */ }
      finally {
        running = false;
        if (live && pending) retry = setTimeout(() => { void recover(); }, recovered ? 150 : 15000);
      }
    };
    const stops = queries.map((q, index) => onSnapshot(q, { includeMetadataChanges: true }, snapshot => {
      parts.set(index, { orders: snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as ProductionOrder)), cached: snapshot.metadata.fromCache });
      publish();
    }, failed));
    stops.push(onSnapshot(query(collection(db, PRODUCTION_EVENTS), where('state', '==', 'pending'), limit(1)), snapshot => {
      pending = !snapshot.empty;
      publish();
      if (retry) { clearTimeout(retry); retry = undefined; }
      void recover();
    }, failed));
    return () => { live = false; clearTimeout(firstSync); clearInterval(linksTimer); if (retry) clearTimeout(retry); stops.forEach(stop => stop()); };
  },
};
