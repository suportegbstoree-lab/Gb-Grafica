import type { ProductionOrder } from './workshopProduction.js';
import type { LabelReference } from './staffLabelTracking.js';
export const CHECKOUT_SESSIONS = '_workshopCheckoutSessions';
export const PRINT_STATION_VIEWS = '_workshopPrintStationViews';
export type CheckoutState = 'checking' | 'printing' | 'failed' | 'uncertain' | 'packed' | 'cancelled';
export interface CheckoutUnit { id: string; title: string }
export interface CheckoutQuantityItem { id: string; title: string; quantity: number | null }
export interface LabelCheckout { manifest: string; items: CheckoutQuantityItem[]; units: CheckoutUnit[]; reviewed: boolean }
export interface PrintStationView {
  id: string; name: string; enabled: boolean; printers: string[]; lastSeenAt: number;
}
export interface CheckoutSession {
  id: string; ownerId: string; orderId: string; reference: string; barcode: string;
  stationId: string; printer: string; units: CheckoutUnit[]; confirmed: string[];
  source?: 'worksheet' | 'label'; quantityReview?: CheckoutQuantityItem[];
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
  quantities(id: string, items: { id: string; quantity: number }[]): Promise<void>;
  pending(next: (sessions: CheckoutSession[]) => void, error: (failure: Error) => void): () => void;
  watch(id: string, next: (session: CheckoutSession) => void, error: (failure: Error) => void): () => void;
  scan(code: string, stationId: string, printer: string, requestId: string): Promise<CheckoutSession>;
  confirm(id: string, unitId: string): Promise<void>;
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
