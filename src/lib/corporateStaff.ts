import { validStaffName } from './staffAccess.js';
import { isValidAccountPassword } from './passwordPolicy.js';

export const CORPORATE_DOMAIN = 'gblgrafica.com.br';

export type CorporateStaffStage = 'mailbox-creating' | 'mailbox-uncertain' | 'mailbox-ready' | 'awaiting-activation' | 'active' | 'cancelled';
export interface CorporateStaffInvite {
  id: string;
  email: string;
  name: string;
  role: string;
  stage: CorporateStaffStage;
  invitation: 'not-sent' | 'accepted' | 'pending';
  createdAt: string;
}
export interface CorporateStaffConfiguration { enabled: boolean; domain: string; invitationConfigured: boolean; invites: CorporateStaffInvite[]; }
export interface CorporateStaffInput { localPart: string; name: string; role: string; mailboxPassword: string; }

// Avoid '+' aliases and ambiguous leading/trailing or repeated punctuation.
export const validCorporateLocalPart = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 64 && /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(value);

// Corporate staff profiles may have a single name; customer billing names are unchanged.
export const validCorporateStaffName = (value: unknown): value is string =>
  validStaffName(value) && value.length <= 120 && /\p{L}/u.test(value);

export const validCorporateMailboxPassword = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 128 && /^[!-~]+$/.test(value) && isValidAccountPassword(value);

export interface CorporateStaffDeletion {
  uid: string;
  email: string;
  name: string;
  stage: 'preparing' | 'scheduled' | 'deleting' | 'cancelled' | 'done';
  deleteAt: string;
  issue?: string;
}
