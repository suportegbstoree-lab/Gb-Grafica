import { randomUUID } from 'node:crypto';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { PRODUCTION_EVENTS } from '../lib/workshopProduction.js';
import { MANUAL_DESIGN_SIGNAL } from '../lib/workshopManualMetrics.js';

/** Lightweight invalidation only; no names, documents or tracking codes are published. */
export function touchManualDesigns(db: Firestore, tx: Transaction, labelsChanged = false) {
  const revision = randomUUID();
  tx.set(db.collection(PRODUCTION_EVENTS).doc(MANUAL_DESIGN_SIGNAL), {
    state: 'manual-designs', revision, ...(labelsChanged ? { labelsRevision: revision } : {}),
  }, { merge: true });
}

/** Base and mold mutations must invalidate routing even while another employee is on the worksheet. */
export function touchWorksheetLibrary(db: Firestore, tx: Transaction) {
  const revision = randomUUID();
  tx.set(db.collection(PRODUCTION_EVENTS).doc(MANUAL_DESIGN_SIGNAL), {
    state: 'manual-designs', revision, libraryRevision: revision,
  }, { merge: true });
}
