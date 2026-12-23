import type { Firestore } from 'firebase-admin/firestore';
import type { Auth, UserRecord } from 'firebase-admin/auth';
import { CORPORATE_DOMAIN, validCorporateLocalPart, type CorporateStaffDeletion } from '../lib/corporateStaff.js';
import { STAFF_ACCESS_COLLECTION, STAFF_EPOCH_CLAIM, STAFF_ROLE_CLAIM } from '../lib/staffAccess.js';
import { ADMIN_ACCESS_COLLECTION, ADMIN_EPOCH_CLAIM } from '../lib/adminAccess.js';
import { CLOSED_CUSTOMER_ACCOUNTS } from './customerAccountDeletion.js';
import { corporateInviteId } from './corporateStaff.js';
import { StaffAccessError } from './staffAccess.js';
import { PurelymailError } from './purelymail.js';

const COLLECTION = '_corporateStaffDeletions';
const DAY = 86_400_000;
const states = ['preparing', 'scheduled', 'deleting', 'cancelled', 'done'] as const;
type RecordData = CorporateStaffDeletion & { originallyDisabled: boolean; requestedBy: string; mailboxDeleted?: boolean; dueAt?: string; requestedAt: string };
export type CorporateDeletionDeps = {
  db: Firestore; mirrors: Firestore[]; auth: Pick<Auth, 'getUser' | 'getUserByEmail' | 'updateUser' | 'deleteUser' | 'revokeRefreshTokens'>;
  protectedAdmin(uid: string): Promise<boolean>;
  isStaff(uid: string): Promise<boolean>;
  revoke(uid: string, actor: string): Promise<void>;
  hasAccess(uid: string): Promise<boolean>;
  checkDomain(): Promise<unknown>;
  listMailboxes(): Promise<string[]>;
  deleteMailbox(email: string): Promise<void>;
};
const refFor = (db: Firestore, uid: string) => db.collection(COLLECTION).doc(uid);
const missing = (error: unknown) => (error as { code?: unknown })?.code === 'auth/user-not-found';
export function isCorporateStaffEmail(email: unknown): email is string {
  return typeof email === 'string' && email.endsWith('@' + CORPORATE_DOMAIN) && validCorporateLocalPart(email.slice(0, -(CORPORATE_DOMAIN.length + 1)));
}
function valid(data: RecordData | undefined, uid: string): data is RecordData {
  return Boolean(data && data.uid === uid && isCorporateStaffEmail(data.email) && states.includes(data.stage) && Number.isFinite(Date.parse(data.deleteAt)) && typeof data.originallyDisabled === 'boolean');
}
async function account(auth: CorporateDeletionDeps['auth'], uid: string): Promise<UserRecord | null> {
  try { return await auth.getUser(uid); } catch (error) { if (missing(error)) return null; throw error; }
}
const date = (time: number) => new Date(time).toISOString();
const view = (r: RecordData): CorporateStaffDeletion => ({ uid: r.uid, email: r.email, name: r.name, stage: r.stage, deleteAt: r.deleteAt, ...(r.issue ? { issue: r.issue } : {}) });

export async function pendingCorporateStaffDeletion(db: Firestore, uid: string) {
  const data = (await refFor(db, uid).get()).data() as RecordData | undefined;
  return valid(data, uid) && ['preparing', 'scheduled', 'deleting'].includes(data.stage);
}
export async function listCorporateStaffDeletions(db: Firestore) {
  const rows = await db.collection(COLLECTION).where('stage', 'in', ['preparing', 'scheduled', 'deleting']).limit(200).get();
  return rows.docs.flatMap(row => { const data = row.data() as RecordData; return valid(data, row.id) ? [view(data)] : []; });
}

/** Called under the staff-management lock. Save intent before revoking; only a successful revocation starts the 30-day clock. */
export async function scheduleCorporateStaffDeletion(deps: CorporateDeletionDeps, uid: string, actor: string, now = Date.now()) {
  if (uid === actor || await deps.protectedAdmin(uid)) throw new StaffAccessError(403, 'Administrador protegido.');
  const target = await account(deps.auth, uid);
  const email = target?.email?.toLowerCase();
  if (!target || !isCorporateStaffEmail(email) || !target.emailVerified) throw new StaffAccessError(422, 'A conta corporativa precisa estar vinculada a um endereço confirmado.');
  const ref = refFor(deps.db, uid);
  const stored = (await ref.get()).data() as RecordData | undefined;
  if (valid(stored, uid) && stored.stage === 'scheduled') return view(stored);
  if (valid(stored, uid) && stored.stage === 'deleting') throw new StaffAccessError(409, 'A exclusão definitiva já começou.');
  let data: RecordData;
  if (valid(stored, uid) && stored.stage === 'preparing') {
    if (stored.email !== email) throw new StaffAccessError(409, 'O endereço da conta mudou.');
    data = stored;
  } else {
    if (!await deps.isStaff(uid)) throw new StaffAccessError(404, 'Funcionário não encontrado.');
    data = { uid, email, name: target.displayName || email, stage: 'preparing', deleteAt: date(now + 30 * DAY), requestedAt: date(now), requestedBy: actor, originallyDisabled: target.disabled };
    await ref.set(data);
  }
  await deps.revoke(uid, actor);
  // Block login during retention, but do not delete a mailbox or Auth account yet.
  await deps.auth.updateUser(uid, { disabled: true });
  await deps.auth.revokeRefreshTokens(uid);
  const due = date(now + 30 * DAY);
  await ref.set({ ...data, stage: 'scheduled', deleteAt: due, dueAt: due, issue: '' });
  return view({ ...data, stage: 'scheduled', deleteAt: due });
}

export async function cancelCorporateStaffDeletion(deps: CorporateDeletionDeps, uid: string, now = Date.now()) {
  const ref = refFor(deps.db, uid);
  const data = (await ref.get()).data() as RecordData | undefined;
  if (!valid(data, uid) || !['scheduled', 'preparing'].includes(data.stage) ||
      (data.stage === 'scheduled' && Date.parse(data.deleteAt) <= now)) throw new StaffAccessError(409, 'O prazo de cancelamento terminou ou a exclusão não está pendente.');
  const target = await account(deps.auth, uid);
  if (!target || target.email?.toLowerCase() !== data.email) throw new StaffAccessError(409, 'A conta vinculada foi alterada.');
  // Clear dueAt by replacing the document; re-enable only accounts disabled by this workflow.
  // A new role must be assigned explicitly; cancellation never restores privileges.
  const { dueAt: _dueAt, ...rest } = data;
  if (!data.originallyDisabled && target.disabled) {
    try { await deps.auth.updateUser(uid, { disabled: false }); }
    catch { throw new StaffAccessError(503, 'Não foi possível reativar a conta. Tente cancelar novamente.'); }
  }
  await ref.set({ ...rest, stage: 'cancelled', issue: '' });
}

function hasPrivilegedClaims(target: UserRecord) {
  const claims = target.customClaims || {};
  return claims.admin === true || Boolean(claims[ADMIN_EPOCH_CLAIM] || claims[STAFF_ROLE_CLAIM] || claims[STAFF_EPOCH_CLAIM]);
}

async function cleanLinks(deps: CorporateDeletionDeps, data: RecordData, now: number) {
  // Preserve operational orders, financial records and audit history. Remove the
  // actual account/profile/authorization links and pending staff invitations.
  for (const db of [deps.db, ...deps.mirrors]) {
    await db.runTransaction(async tx => {
      const invite = deps.db.collection('_corporateStaffInvites').doc(corporateInviteId(data.email));
      const stored = db === deps.db ? (await tx.get(invite)).data() : undefined;
      tx.set(db.collection(CLOSED_CUSTOMER_ACCOUNTS).doc(data.uid), { closedAt: date(now) });
      for (const collection of ['users', '_customerProfiles', '_emailPreferences', '_staffProfiles', STAFF_ACCESS_COLLECTION, ADMIN_ACCESS_COLLECTION, '_adminCatalogLeases']) tx.delete(db.collection(collection).doc(data.uid));
      if (stored?.uid === data.uid) tx.delete(invite);
    });
  }
  const notifications = await deps.db.collection('_staffNotifications').where('email', '==', data.email).limit(200).get();
  await Promise.all(notifications.docs.filter(doc => doc.data().status !== 'accepted').map(doc => doc.ref.delete()));
}

/** Under the staff lock: never run before due date, never delete a re-enabled,
 * reassigned, protected, or different Firebase identity. Recheck mailbox absence. */
export async function processCorporateStaffDeletion(deps: CorporateDeletionDeps, uid: string, now = Date.now()) {
  const ref = refFor(deps.db, uid);
  const data = (await ref.get()).data() as RecordData | undefined;
  if (!valid(data, uid) || !['scheduled', 'deleting'].includes(data.stage) || Date.parse(data.deleteAt) > now) return false;
  const target = await account(deps.auth, uid);
  if (await deps.protectedAdmin(uid) || await deps.hasAccess(uid) ||
      (target && (!target.disabled || target.email?.toLowerCase() !== data.email || hasPrivilegedClaims(target))) ||
      (!target && !data.mailboxDeleted)) throw new StaffAccessError(409, 'A identidade ou as permissões mudaram. Nenhuma exclusão de caixa será realizada.');
  // An address must not be reassigned to a different UID during grace/processing.
  try {
    const byEmail = await deps.auth.getUserByEmail(data.email);
    if (byEmail.uid !== uid) throw new StaffAccessError(409, 'O endereço foi vinculado a outra conta.');
  } catch (error) { if (!missing(error)) throw error; }
  await ref.set({ stage: 'deleting', issue: '' }, { merge: true });
  if (!data.mailboxDeleted) {
    await deps.checkDomain();
    let users = await deps.listMailboxes();
    if (users.includes(data.email)) {
      await deps.deleteMailbox(data.email);
      users = await deps.listMailboxes();
    }
    if (users.includes(data.email) || users.length >= 1000) throw new StaffAccessError(503, 'Ainda não foi possível confirmar a ausência da caixa no Purelymail.');
    // Persist before deleting Firebase Auth; retries after Auth deletion do not touch Purelymail.
    await ref.set({ mailboxDeleted: true }, { merge: true });
  }
  // Auth still disabled, closed marker blocks stale tokens and profile recreation.
  await cleanLinks(deps, data, now);
  try { await deps.auth.deleteUser(uid); } catch (error) { if (!missing(error)) throw error; }
  await ref.set({ uid, stage: 'done', completedAt: date(now), deleteAt: data.deleteAt, mailboxDeleted: true });
  return true;
}

export async function processDueCorporateStaffDeletions(deps: CorporateDeletionDeps, now = Date.now()) {
  const rows = await deps.db.collection(COLLECTION).where('dueAt', '<=', date(now)).limit(10).get();
  const results = await Promise.all(rows.docs.map(async doc => {
    try { return await processCorporateStaffDeletion(deps, doc.id, now) ? 'done' : 'skipped'; }
    catch (error) {
      await doc.ref.set({ issue: error instanceof StaffAccessError || error instanceof PurelymailError ? error.message : 'Falha ao concluir a exclusão. A rotina tentará novamente.' }, { merge: true });
      return 'failed';
    }
  }));
  return { completed: results.filter(value => value === 'done').length, failed: results.filter(value => value === 'failed').length };
}
