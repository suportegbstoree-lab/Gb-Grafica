import type { ProductionOrder } from './workshopProduction.js';
import type { LabelReference } from './staffLabelTracking.js';
export const CHECKOUT_SESSIONS = '_workshopCheckoutSessions';
export const PRINT_STATION_VIEWS = '_workshopPrintStationViews';
export type CheckoutState = 'checking' | 'printing' | 'failed' | 'uncertain' | 'packed' | 'cancelled';
export interface CheckoutUnit { id: string; title: string; groupKey?: string }
export interface CheckoutQuantityItem { id: string; title: string; quantity: number | null; groupKey?: string; sku?: string }
export interface LabelCheckout { manifest: string; items: CheckoutQuantityItem[]; units: CheckoutUnit[]; reviewed: boolean }
export interface PrintStationView {
  id: string; name: string; enabled: boolean; printers: string[]; lastSeenAt: number;
}
export interface CheckoutSession {
  id: string; ownerId: string; orderId: string; reference: string; barcode: string;
  stationId: string; printer: string; units: CheckoutUnit[]; confirmed: string[];
  buyerNote?: string;
  source?: 'worksheet' | 'label'; quantityReview?: CheckoutQuantityItem[]; labelItems?: CheckoutQuantityItem[];
  labels: LabelReference[]; status: CheckoutState; expiresAt: number; version: number;
  jobId?: string; error?: string; bypassed?: boolean; previouslyPacked?: boolean;
}
export interface CheckoutSettings { passwordConfigured: boolean; version: number }
export interface CheckoutGrant { id: string; expiresAt: number }
export interface CheckoutApi {
  downloadAgent(): Promise<void>;
  stations(next: (stations: PrintStationView[]) => void, error: (failure: Error) => void): () => void;
  packed(count: number, next: (orders: ProductionOrder[]) => void, error: (failure: Error) => void): () => void;
  preview(id: string, label: LabelReference): Promise<{ url: string }>;
  pending(next: (sessions: CheckoutSession[]) => void, error: (failure: Error) => void): () => void;
  watch(id: string, next: (session: CheckoutSession) => void, error: (failure: Error) => void): () => void;
  scan(code: string, stationId: string, printer: string, requestId: string, fresh?: boolean): Promise<CheckoutSession>;
  confirm(id: string, unitId: string): Promise<void>;
  verifyQuantity(id: string, unitId: string, quantity: number, version: number): Promise<CheckoutSession>;
  print(id: string, requestId: string, label: LabelReference, grantId?: string, reprint?: boolean): Promise<void>;
  bypass(stationId: string, password: string): Promise<CheckoutGrant>;
  refresh(id: string): Promise<void>;
  cancel(id: string): Promise<void>;
  resolve(id: string, printed: boolean, reason: string): Promise<void>;
  settings(): Promise<CheckoutSettings>;
  password(password: string, expectedVersion: number): Promise<void>;
  pair(name: string): Promise<{ stationId: string; code: string; expiresAt: number }>;
  revoke(id: string): Promise<void>;
}

/** Same grouping on both sides of the API. Keep variants separate and retain individual unit IDs. */
export function checkoutUnitGroups(units: readonly CheckoutUnit[], confirmed: readonly string[]) {
  const checked = new Set(confirmed);
  const groups = new Map<string, { key: string; title: string; units: CheckoutUnit[]; verified: number }>();
  for (const unit of units) {
    // Older sessions contain only titles; use the whole stored title, not a partial SKU.
    const key = unit.groupKey ? 'group:' + unit.groupKey : 'title:' + unit.title;
    let row = groups.get(key);
    if (!row) {
      row = { key, title: unit.title, units: [], verified: 0 };
      groups.set(key, row);
    }
    row.units.push(unit);
    if (checked.has(unit.id)) row.verified++;
  }
  return [...groups.values()];
}
