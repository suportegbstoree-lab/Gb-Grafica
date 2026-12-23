import { validDay } from './operations.js';

export interface ManualDeadlineRange { start: string; end: string }

export const manualDeadlinePresets = [
  ['yesterday', 'Ontem'],
  ['today', 'Hoje'],
  ['tomorrow', 'Amanhã'],
  ['last7', 'Últimos 7 dias'],
  ['next7', 'Próximos 7 dias'],
  ['last30', 'Últimos 30 dias'],
  ['month', 'Este mês'],
] as const;
export type ManualDeadlinePreset = typeof manualDeadlinePresets[number][0];

export function shiftDeadlineDay(day: string, offset: number) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function shiftDeadlineMonth(day: string, offset: number) {
  const date = new Date(day.slice(0, 7) + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 10);
}

export function deadlinePresetRange(preset: ManualDeadlinePreset, today: string): ManualDeadlineRange {
  switch (preset) {
    case 'yesterday': { const day = shiftDeadlineDay(today, -1); return { start: day, end: day }; }
    case 'today': return { start: today, end: today };
    case 'tomorrow': { const day = shiftDeadlineDay(today, 1); return { start: day, end: day }; }
    case 'last7': return { start: shiftDeadlineDay(today, -6), end: today };
    case 'next7': return { start: shiftDeadlineDay(today, 1), end: shiftDeadlineDay(today, 7) };
    case 'last30': return { start: shiftDeadlineDay(today, -29), end: today };
    case 'month': return { start: today.slice(0, 7) + '-01', end: shiftDeadlineDay(shiftDeadlineMonth(today, 1), -1) };
  }
}

export function deadlineRange(start: string, end: string): ManualDeadlineRange | null {
  if (!validDay(start) || !validDay(end)) return null;
  return start <= end ? { start, end } : { start: end, end: start };
}

export function matchesDeadlineRange(day: string | null | undefined, range: ManualDeadlineRange | null) {
  return !range || (validDay(day) && day >= range.start && day <= range.end);
}

/** Monday-first calendar, with empty cells instead of duplicate dates from other months. */
export function deadlineCalendarDays(month: string): (string | null)[] {
  const first = shiftDeadlineMonth(month, 0);
  const offset = (new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const length = Number(shiftDeadlineDay(shiftDeadlineMonth(first, 1), -1).slice(-2));
  return Array.from({ length: 42 }, (_, i) => i < offset || i >= offset + length ? null : shiftDeadlineDay(first, i - offset));
}

export const formatDeadlineDay = (day: string) => day.split('-').reverse().join('/');
