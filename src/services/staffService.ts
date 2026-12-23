import type { CorporateStaffInput, CorporateStaffInvite } from '../lib/corporateStaff';
import type { User } from 'firebase/auth';
import { auth } from '../firebase';
import { apiFetch } from './apiClient';
import { apiErrorMessage, type ApiErrorPayload } from '../lib/apiError';
import type { StaffOverview, StaffRoleId, StaffRoleView, StaffPermission, AssignedRole } from '../lib/staffAccess';

export interface StaffAssignmentResult { changed: boolean; uid: string; email: string; role: AssignedRole; notification: { id?: string; status: string }; }
export interface StaffAdministrationApi {
  load(): Promise<StaffOverview>;
  checkCorporate?(): Promise<{ domain: string; mailboxCount: number; truncated: boolean; symbolicSubaddressing?: boolean }>;
  createCorporate?(input: CorporateStaffInput): Promise<CorporateStaffInvite>;
  retryCorporate?(id: string): Promise<CorporateStaffInvite>;
  cancelCorporate?(id: string): Promise<void>;
  saveRole(id: StaffRoleId, permissions: StaffPermission[], expectedRevision: string | null, name?: string): Promise<StaffRoleView>;
  deleteMember(uid: string): Promise<void>;
  cancelMemberDeletion?(uid: string): Promise<void>;
  deleteRole(id: StaffRoleId, expectedRevision: string | null): Promise<void>;
  assign(email: string, role: AssignedRole, name?: string): Promise<StaffAssignmentResult>;
  saveName?(uid: string, name: string): Promise<void>;
  retryNotification(id: string): Promise<{ status: string }>;
}
async function request<T>(path: string, body?: unknown): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sua sessão expirou. Faça login novamente.');
  const response = await apiFetch(`/api/admin/staff${path}`, {
    method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${await user.getIdToken()}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(apiErrorMessage(data as ApiErrorPayload, 'Não foi possível atualizar os acessos.'));
  return data as T;
}
export const staffAdministrationApi: StaffAdministrationApi = {
  checkCorporate: () => request('/corporate/check', {}),
  createCorporate: input => request('/corporate/create', input),
  retryCorporate: id => request('/corporate/' + encodeURIComponent(id) + '/retry', {}),
  cancelCorporate: id => request('/corporate/' + encodeURIComponent(id) + '/cancel', {}),
  cancelMemberDeletion: uid => request(`/members/${encodeURIComponent(uid)}/cancel-deletion`, {}),
  deleteMember: uid => request(`/members/${encodeURIComponent(uid)}/delete`, {}),
  deleteRole: (id, expectedRevision) => request(`/roles/${encodeURIComponent(id)}/delete`, { expectedRevision }),
  saveName: (uid, name) => request(`/profiles/${encodeURIComponent(uid)}`, { name }),
  load: () => request(''), saveRole: (id, permissions, expectedRevision, name) => request(`/roles/${encodeURIComponent(id)}`, { permissions, expectedRevision, name }),
  assign: (email, role, name) => request('/assign', { email, role, name }), retryNotification: id => request(`/notifications/${encodeURIComponent(id)}/retry`, {}),
};


export async function activateCorporateStaffSession(user: User): Promise<boolean> {
  const response = await apiFetch('/api/account/corporate/activate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${await user.getIdToken()}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!response.ok) throw new Error('Não foi possível conferir o convite corporativo.');
  const data = await response.json();
  return data.activated === true;
}
