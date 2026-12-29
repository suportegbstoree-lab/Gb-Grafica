import { PRODUCTION_ORDERS, type ProductionOrder } from '../lib/workshopProduction';
import { collection, doc, onSnapshot, query, where, orderBy, limit } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { apiFetch } from './apiClient';
import { staffPdfRequest } from './staffPdfRequest';
import { CHECKOUT_SESSIONS, PRINT_STATION_VIEWS, type CheckoutApi, type CheckoutSession, type PrintStationView } from '../lib/workshopCheckout';
const request = (action: string, body: object = {}) => staffPdfRequest('/checkout/' + action, body);
export const workshopCheckoutApi: CheckoutApi = {
  async downloadAgent() {
    if (!auth.currentUser) throw new Error('Entre novamente para continuar.');
    const response = await apiFetch('/api/admin/pdf-library/checkout/agent-download', { headers: { Authorization: 'Bearer ' + await auth.currentUser.getIdToken() } });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Não foi possível baixar o agente.');
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a'); link.href = url; link.download = 'gb-print-agent-windows.zip'; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  stations: (next, error) => onSnapshot(collection(db, PRINT_STATION_VIEWS), snapshot => next(snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as PrintStationView))),
    () => error(new Error('Não foi possível acompanhar as estações. Confira sua permissão e as regras do Firestore.'))),
  packed: (count, next, error) => onSnapshot(query(collection(db, PRODUCTION_ORDERS), where('packedDay', '>', ''), orderBy('packedDay', 'desc'), limit(Math.max(50, count))), snapshot => next(snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as ProductionOrder))), () => error(new Error('Não foi possível acompanhar os embalados. Confira a conexão e a permissão de produção.'))),
  preview: (id, label) => request('preview', { id, label }),
  pending: (next, error) => onSnapshot(query(collection(db, CHECKOUT_SESSIONS), where('status', '==', 'uncertain'), limit(100)), snapshot => next(snapshot.docs.map(doc => doc.data() as CheckoutSession)), () => error(new Error('Não foi possível carregar impressões pendentes.'))),
  watch: (id, next, error) => onSnapshot(doc(db, CHECKOUT_SESSIONS, id), snapshot => {
    if (!snapshot.exists()) error(new Error('A conferência não foi encontrada. Bipe o pedido novamente.'));
    else next(snapshot.data() as CheckoutSession);
  }, () => error(new Error('Não foi possível acompanhar a conferência. Confira a conexão e sua permissão.'))),
  scan: (code, stationId, printer, requestId, fresh) => request('scan', { code, stationId, printer, requestId, ...(fresh ? { fresh: true } : {}) }),
  verifyQuantity: (id, unitId, quantity, version) => request('verifyQuantity', { id, unitId, quantity, version }),
  confirm: (id, unitId) => request('confirm', { id, unitId }),
  print: (id, requestId, label, grantId, reprint) => request('print', { id, requestId, label, ...(grantId ? { grantId } : {}), ...(reprint ? { reprint: true } : {}) }),
  bypass: (stationId, password) => request('bypass', { stationId, password }),
  refresh: id => request('refresh', { id }),
  cancel: id => request('cancel', { id }),
  resolve: (id, printed, reason) => request('resolve', { id, printed, reason }),
  settings: () => request('settings'),
  password: (password, expectedVersion) => request('password', { password, expectedVersion }),
  pair: name => request('pair', { name }),
  revoke: id => request('revoke', { id }),
};
