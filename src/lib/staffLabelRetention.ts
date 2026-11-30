export const DEFAULT_LABEL_RETENTION_DAYS = 30;
export const MAX_LABEL_RETENTION_DAYS = 3650;
export const LABEL_RETENTION_DAY = 86400000;
export interface LabelRetentionPolicy {
  retentionDays: number;
  version: number;
  canManage: boolean;
}
export interface LabelImportHistory {
  importId: string;
  revision: string;
  name: string;
  total: number;
  importedAt: number;
  closedAt?: number;
  removedAt: number;
  reason: "manual" | "retention";
}
export function labelRetentionDays(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= MAX_LABEL_RETENTION_DAYS;
}
export function labelExpiry(closedAt: number | undefined, days: number) {
  return closedAt === undefined ? undefined : closedAt + days * LABEL_RETENTION_DAY;
}
