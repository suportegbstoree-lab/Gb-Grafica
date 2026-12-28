import React from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { PRODUCTION_EVENTS } from '../lib/workshopProduction';
import { WORKSHOP_RESET_CONTROL } from '../lib/workshopManualMetrics';
import { clearOldStaffPdfDrafts } from './staffPdfLocalState';
import { clearOldLabelImports } from './staffLabelImport';

export function resetOwner(owner: string | undefined, resetId?: string) {
  return owner && resetId ? owner + ':reset:' + resetId : owner;
}
type State = { owner?: string; ready: boolean; failed?: boolean; workspaceResetId?: string; labelsResetId?: string };
const validResetId = (value: unknown) => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value) ? value : undefined;

export function useWorkshopResetState(owner: string | undefined, enabled: boolean): State {
  const [state, setState] = React.useState<State>({ ready: false });
  React.useEffect(() => {
    if (!owner || !enabled) return;
    let live = true;
    const stop = onSnapshot(doc(db, PRODUCTION_EVENTS, WORKSHOP_RESET_CONTROL), { includeMetadataChanges: true }, snapshot => {
      if (!live || snapshot.metadata.fromCache) return;
      const workspaceResetId = validResetId(snapshot.data()?.workspaceResetId);
      const labelsResetId = validResetId(snapshot.data()?.labelsResetId);
      setState({ owner, ready: true, workspaceResetId, labelsResetId });
      // Namespaces prevent stale drafts from ever being restored even if IndexedDB
      // is unavailable. Physical cleanup of the obsolete owner keys is best-effort.
      if (workspaceResetId) void clearOldStaffPdfDrafts(owner, resetOwner(owner, workspaceResetId)!).catch(() => {});
      if (labelsResetId) void clearOldLabelImports(owner, resetOwner(owner, labelsResetId)!).catch(() => {});
    }, () => { if (live) setState({ owner, ready: false, failed: true }); });
    return () => { live = false; stop(); };
  }, [owner, enabled]);
  return !owner || !enabled ? { owner, ready: true } : state.owner === owner ? state : { owner, ready: false };
}
