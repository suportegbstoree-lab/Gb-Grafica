import React from 'react';
import type { CheckoutApi, CheckoutSession } from '../lib/workshopCheckout';

const terminal = (value: CheckoutSession) => value.status === 'packed' || value.status === 'cancelled';
function readIds(key: string): string[] {
  try {
    const prefix = key + ':';
    return Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) || '')
      .filter(item => item.startsWith(prefix)).map(item => item.slice(prefix.length))
      .filter(id => /^[a-f0-9]{32}$/.test(id));
  } catch { return []; }
}

/** Track each accepted job independently of the scanner, including after a reload. */
export function useCheckoutPrintQueue(api: CheckoutApi | undefined, key: string, onError: (message: string) => void) {
  const [ids, setIds] = React.useState(() => readIds(key));
  const [rows, setRows] = React.useState<Record<string, CheckoutSession>>({});
  const idsRef = React.useRef(ids);
  const rememberIds = React.useCallback((next: string[]) => {
    const previous = idsRef.current;
    idsRef.current = next;
    try {
      // Separate keys keep concurrent tabs from overwriting each other's queue.
      for (const id of next) if (!previous.includes(id)) localStorage.setItem(key + ':' + id, '1');
      for (const id of previous) if (!next.includes(id)) localStorage.removeItem(key + ':' + id);
    } catch { /* Live tracking still works. */ }
    setIds(next);
  }, [key]);
  const track = React.useCallback((value: CheckoutSession) => {
    setRows(current => !current[value.id] || current[value.id].version <= value.version ? { ...current, [value.id]: value } : current);
    if (!idsRef.current.includes(value.id)) rememberIds([...idsRef.current, value.id]);
  }, [rememberIds]);
  React.useEffect(() => {
    if (!api) return;
    // Merge changes from another tab instead of replacing its outstanding tasks.
    const sync = (event: StorageEvent) => {
      if (!event.key?.startsWith(key + ':') || event.newValue !== '1') return;
      const merged = [...new Set([...idsRef.current, ...readIds(key)])];
      if (merged.length !== idsRef.current.length) { idsRef.current = merged; setIds(merged); }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [api, key]);
  React.useEffect(() => {
    if (!api) return;
    let live = true;
    const stops = ids.map(id => api.watch(id, value => {
      if (!live) return;
      setRows(current => !current[id] || current[id].version <= value.version ? { ...current, [id]: value } : current);
    }, failure => { if (live) onError(failure.message); }));
    return () => { live = false; stops.forEach(stop => stop()); };
  }, [api, ids, onError]);
  React.useEffect(() => {
    const remaining = idsRef.current.filter(id => !rows[id] || !terminal(rows[id]));
    if (remaining.length !== idsRef.current.length) rememberIds(remaining);
    const finished = (Object.values(rows) as CheckoutSession[]).filter(terminal);
    if (finished.length > 10) {
      const drop = new Set(finished.slice(0, -10).map(value => value.id));
      setRows(current => Object.fromEntries(Object.entries(current).filter(([id]) => !drop.has(id) || !terminal(current[id]))));
    }
  }, [ids, rows, rememberIds]);
  React.useEffect(() => {
    if (!api) return;
    const timer = setInterval(() => {
      for (const id of ids) if (rows[id]?.status === 'printing') void api.refresh(id).catch(failure => onError(failure.message));
    }, 10000);
    return () => clearInterval(timer);
  }, [api, ids, rows, onError]);
  // Keep internal status until all listeners acknowledge it; hide older completed
  // rows when a new attempt for the same order appears.
  const seen = new Set<string>();
  const visible = (Object.values(rows) as CheckoutSession[]).reverse().filter(value => {
    const older = seen.has(value.orderId);
    seen.add(value.orderId);
    return !older || !terminal(value);
  });
  return { track, rows: visible, restoring: ids.some(id => !rows[id]) };
}
