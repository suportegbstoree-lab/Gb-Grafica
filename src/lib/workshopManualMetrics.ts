export const MANUAL_DESIGN_SIGNAL = 'manual-designs';
export const WORKSHOP_RESET_CONTROL = 'reset-control';
export interface ManualDesignMetrics { pending: number; doneToday: number; overdue: number; withoutTracking: number }

export const manualDesignMetricKeys = ['pending', 'doneToday', 'overdue'] as const;
export type ManualDesignMetric = typeof manualDesignMetricKeys[number];
export const MANUAL_DETAIL_PAGE_SIZE = 100;
export interface ManualDesignDetailPage { codes: string[]; total: number; filtered: number }
