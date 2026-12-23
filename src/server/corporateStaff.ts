import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { Auth, UserRecord } from 'firebase-admin/auth';
import { validCorporateLocalPart, type CorporateStaffInput, type CorporateStaffInvite, type CorporateStaffStage } from '../lib/corporateStaff.js';
import { validFullName } from '../lib/customerProfile.js';
import { isValidAccountPassword } from '../lib/passwordPolicy.js';
import { isStaffRoleId } from '../lib/staffAccess.js';
import { StaffAccessError } from './staffAccess.js';
import { CLOSED_CUSTOMER_ACCOUNTS } from './customerAccountDeletion.js';
import { PurelymailError, purelymailConfiguration, createPurelymailMailbox } from './purelymail.js';
import { staffEmailConfigured } from './staffEmail.js';

const COLLECTION = '_corporateStaffInvites';
const PENDING: CorporateStaffStage[] = ['mailbox-creating', 'mailbox-uncertain', 'mailbox-ready', 'awaiting-activation'];
export const corporateInviteId = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
const validId = (id: string) => /^[a-f0-9]{64}$/.test(id);
const missing = (error: unknown) => (error as { code?: string })?.code === 'auth/user-not-found';
type RecordData = Omit<CorporateStaffInvite, 'id'> & { uid: string; createdBy: string; updatedAt: string };
type AuthApi = Pick<Auth, 'getUser' | 'getUserByEmail' | 'createUser' | 'generatePasswordResetLink'>;
export type CorporateStaffDeps = {
  db: Firestore; auth: AuthApi;
  domain: string;
  createMailbox: (localPart: string, password: string) => Promise<void>;
  checkRole: (role: string) => Promise<void>;
  creatorStillAdmin: (uid: string) => Promise<boolean>;
  hasExistingAccess: (uid: string) => Promise<boolean>;
  grantRole: (uid: string, role: string, actor: string) => Promise<void>;
  sendInvitation: (email: string) => Promise<boolean>;
};
const refFor = (db: Firestore, email: string) => db.collection(COLLECTION).doc(corporateInviteId(email));
const now = () => new Date().toISOString();
const randomFirebasePassword = () => 'Aa1!' + randomBytes(32).toString('hex');
function view(id: string, data: RecordData): CorporateStaffInvite {
  return { id, email: data.email, name: data.name, role: data.role, stage: data.stage, invitation: data.invitation, createdAt: data.createdAt };
}
function validRecord(data: RecordData | undefined, id: string): data is RecordData {
  return Boolean(data && typeof data.email === 'string' && corporateInviteId(data.email) === id && typeof data.uid === 'string' && /^corp-[a-f0-9-]{36}$/.test(data.uid)
    && typeof data.createdBy === 'string' && typeof data.name === 'string' && (data.role === 'administrator' || data.role === 'none' || isStaffRoleId(data.role))
    && [...PENDING, 'active', 'cancelled'].includes(data.stage) && ['not-sent', 'accepted', 'pending'].includes(data.invitation));
}
async function getByEmail(auth: AuthApi, email: string): Promise<UserRecord | null> {
  try { return await auth.getUserByEmail(email); } catch (error) { if (missing(error)) return null; throw error; }
}
async function readRecord(db: Firestore, id: string) {
  if (!validId(id)) throw new StaffAccessError(422, 'Convite inválido.');
  const ref = db.collection(COLLECTION).doc(id);
  const data = (await ref.get()).data() as RecordData | undefined;
  if (!validRecord(data, id)) throw new StaffAccessError(404, 'Convite não encontrado.');
  return { ref, data };
}
export function parseCorporateStaffInput(input: unknown): CorporateStaffInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new StaffAccessError(422, 'Informe os dados do funcionário.');
  const { localPart, name, role, mailboxPassword } = input as Partial<CorporateStaffInput>;
  if (Object.keys(input).some(key => !['localPart', 'name', 'role', 'mailboxPassword'].includes(key)) ||
      !validFullName(name) || name.length > 120 || !validCorporateLocalPart(localPart) ||
      !(role === 'administrator' || role === 'none' || isStaffRoleId(role)) ||
      typeof mailboxPassword !== 'string' || mailboxPassword.length > 128 || !/^[!-~]+$/.test(mailboxPassword) || !isValidAccountPassword(mailboxPassword)) {
    throw new StaffAccessError(422, 'Informe nome completo, endereço corporativo válido, cargo e senha de e-mail forte (12 a 128 caracteres ASCII).');
  }
  return { localPart, name: name.trim().replace(/\s+/g, ' '), role, mailboxPassword };
}

/** All mutations run under the same staff-management lock as role changes. */
export async function provisionCorporateStaff(deps: CorporateStaffDeps, actor: string, input: unknown) {
  const value = parseCorporateStaffInput(input);
  const email = value.localPart + '@' + deps.domain, ref = refFor(deps.db, email);
  await deps.checkRole(value.role);
  // Never adopt an existing Firebase account or overwrite a mailbox.
  if ((await ref.get()).exists || await getByEmail(deps.auth, email)) throw new StaffAccessError(409, 'Este endereço já possui cadastro ou tentativa de criação. Confira os convites e a conta existente.');
  const data: RecordData = { email, uid: 'corp-' + randomUUID(), name: value.name, role: value.role, createdBy: actor, stage: 'mailbox-creating', invitation: 'not-sent', createdAt: now(), updatedAt: now() };
  await ref.create(data);
  try { await deps.createMailbox(value.localPart, value.mailboxPassword); }
  catch (error) {
    if (error instanceof PurelymailError && !error.uncertain) {
      // Provider definitively refused; no mailbox was created by this request.
      await ref.delete();
      throw new StaffAccessError(422, error.message);
    }
    await ref.set({ stage: 'mailbox-uncertain', updatedAt: now() }, { merge: true });
    throw new StaffAccessError(503, 'A criação da caixa não foi confirmada. Confira o Purelymail. Nenhum cargo foi concedido.');
  }
  await ref.set({ stage: 'mailbox-ready', updatedAt: now() }, { merge: true });
  return finishCorporateStaff(deps, ref.id);
}

/** Retry only confirmed mailboxes, using the UID reserved before API calls. */
export async function finishCorporateStaff(deps: CorporateStaffDeps, id: string): Promise<CorporateStaffInvite> {
  const { ref, data } = await readRecord(deps.db, id);
  if (!['mailbox-ready', 'awaiting-activation'].includes(data.stage)) throw new StaffAccessError(409, 'Este convite não pode ser retomado automaticamente.');
  if (data.email.split('@')[1] !== deps.domain) throw new StaffAccessError(409, 'Domínio corporativo alterado.');
  let account = await getByEmail(deps.auth, data.email);
  if (account && account.uid !== data.uid) throw new StaffAccessError(409, 'Já existe outra conta com esse e-mail. Vincule-a manualmente após confirmar o endereço.');
  if (!account) {
    if (data.stage !== 'mailbox-ready') throw new StaffAccessError(409, 'A conta do convite não está mais disponível.');
    try {
      account = await deps.auth.createUser({ uid: data.uid, email: data.email, displayName: data.name, password: randomFirebasePassword(), emailVerified: false, disabled: false });
    } catch {
      // On an ambiguous Firebase response, retain a resumable state, never delete mail.
      throw new StaffAccessError(503, 'Caixa criada. Não foi possível confirmar o cadastro no site. Use Retomar convite para tentar novamente.');
    }
  }
  if (account.disabled || account.email?.toLowerCase() !== data.email) throw new StaffAccessError(409, 'O cadastro associado ao convite foi alterado.');
  if (data.stage === 'mailbox-ready') {
    await deps.db.collection('_staffProfiles').doc(data.uid).set({ name: data.name, updatedAt: now(), updatedBy: data.createdBy }, { merge: true });
    await ref.set({ stage: 'awaiting-activation', updatedAt: now() }, { merge: true });
    data.stage = 'awaiting-activation';
  }
  // The random Firebase credential is never exposed or stored. The employee sets
  // their own password using the link in their independent mailbox.
  let accepted = false;
  try { accepted = await deps.sendInvitation(data.email); } catch { /* no link or provider response logged */ }
  data.invitation = accepted ? 'accepted' : 'pending';
  await ref.set({ invitation: data.invitation, updatedAt: now() }, { merge: true });
  return view(id, data);
}

export async function corporateStaffActivationPending(db: Firestore, user: { uid: string; email?: string; email_verified?: boolean }) {
  if (!user.email_verified || !user.email) return false;
  const ref = refFor(db, user.email);
  const data = (await ref.get()).data() as RecordData | undefined;
  return validRecord(data, ref.id) && data.uid === user.uid && data.stage === 'awaiting-activation';
}

export async function activateCorporateStaff(deps: CorporateStaffDeps, user: { uid: string; email?: string; email_verified?: boolean }) {
  if (!user.email_verified || !user.email || !user.email.toLowerCase().endsWith('@' + deps.domain)) return false;
  const ref = refFor(deps.db, user.email);
  const data = (await ref.get()).data() as RecordData | undefined;
  if (!validRecord(data, ref.id) || data.stage !== 'awaiting-activation' || data.uid !== user.uid) return false;
  const account = await deps.auth.getUser(user.uid);
  if (account.disabled || !account.emailVerified || account.email?.toLowerCase() !== data.email ||
      (await deps.db.collection(CLOSED_CUSTOMER_ACCOUNTS).doc(user.uid).get()).exists) return false;
  // Never overwrite an independent manual grant/revocation (even disabled records).
  if (await deps.hasExistingAccess(user.uid) || !await deps.creatorStillAdmin(data.createdBy)) {
    await ref.set({ stage: 'cancelled', updatedAt: now() }, { merge: true });
    return false;
  }
  await deps.checkRole(data.role);
  if (data.role !== 'none') await deps.grantRole(data.uid, data.role, data.createdBy);
  await ref.set({ stage: 'active', updatedAt: now() }, { merge: true });
  return data.role !== 'none';
}

export async function cancelCorporateStaffInvite(db: Firestore, id: string) {
  const { ref, data } = await readRecord(db, id);
  if (!PENDING.includes(data.stage)) throw new StaffAccessError(409, 'Este convite já foi encerrado.');
  await ref.set({ stage: 'cancelled', updatedAt: now() }, { merge: true });
}
export async function cancelCorporateStaffInviteForEmail(db: Firestore, email: string) {
  const ref = refFor(db, email);
  const data = (await ref.get()).data() as RecordData | undefined;
  if (validRecord(data, ref.id) && PENDING.includes(data.stage)) await ref.set({ stage: 'cancelled', updatedAt: now() }, { merge: true });
}
export async function corporateStaffOverview(db: Firestore) {
  const { enabled, domain } = purelymailConfiguration();
  const rows = await db.collection(COLLECTION).where('stage', 'in', PENDING).limit(200).get();
  return { enabled, domain, invitationConfigured: staffEmailConfigured(), invites: rows.docs.flatMap(doc => {
    const data = doc.data() as RecordData;
    return validRecord(data, doc.id) ? [view(doc.id, data)] : [];
  }) };
}

export async function sendCorporateStaffInvitation(auth: AuthApi, email: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!staffEmailConfigured()) return false;
  // Generate an action link but never persist it. Firebase hosts the reset page;
  // its password policy and address-verification gate remain authoritative.
  const link = await auth.generatePasswordResetLink(email);
  const response = await fetcher('https://api.resend.com/emails', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8_000),
    headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY!.trim(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: (process.env.STAFF_EMAIL_FROM || process.env.EMAIL_FROM)!.trim(), to: [email],
      subject: 'Seu acesso à GB Gráfica',
      text: 'Sua conta corporativa está pronta. Defina uma senha exclusiva para o site: ' + link +
        '\n\nDepois entre em https://www.gblgrafica.com.br/ com seu novo endereço e confirme o e-mail se solicitado. Sua função será liberada após a ativação. Se necessário, saia e entre novamente. Se o link expirar, use Esqueci minha senha na loja.',
    }),
  });
  const body = await response.json().catch(() => null);
  return response.ok && typeof body?.id === 'string';
}

export function corporateMailboxCreator() {
  const config = purelymailConfiguration();
  return { domain: config.domain, enabled: config.enabled, createMailbox: (localPart: string, password: string) => {
    if (!config.enabled) throw new StaffAccessError(503, 'Configure o Purelymail no servidor.');
    return createPurelymailMailbox(config.token, config.domain, localPart, password);
  } };
}
