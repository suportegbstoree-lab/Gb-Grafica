import { CORPORATE_DOMAIN, type CorporateStaffDeletion } from '../lib/corporateStaff';
import CorporateStaffManagement from './CorporateStaffManagement';
import AdminHelp from './AdminHelp';
import AdminActionButton from './AdminActionButton';
import { ChevronDown, Save, Trash2 } from 'lucide-react';
import React from 'react';
import ConfirmDialog from './ConfirmDialog';
import { STAFF_PERMISSIONS, STAFF_PERMISSION_DEPENDENCIES, staffRoleName, type StaffRoleView, type StaffMember, type StaffOverview, type AssignedRole, type StaffPermission } from '../lib/staffAccess';
import { staffAdministrationApi, type StaffAdministrationApi } from '../services/staffService';

export default function StaffManagement({ api = staffAdministrationApi, view }: {
  api?: StaffAdministrationApi;
  view?: 'members' | 'roles';
}) {
  const [search, setSearch] = React.useState('');
  const normalizeSearch = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
  const matches = (item: { name?: string; email: string }) => [item.name || '', item.email].some(value => normalizeSearch(value).includes(normalizeSearch(search.trim())));
  const [cancelDeletion, setCancelDeletion] = React.useState<CorporateStaffDeletion | null>(null);
  const [memberToDelete, setMemberToDelete] = React.useState<StaffMember | null>(null);
  const [pendingDelete, setPendingDelete] = React.useState<StaffRoleView | null>(null);
  const [overview, setOverview] = React.useState<StaffOverview | null>(null);
  const [name, setName] = React.useState(''), [newRole, setNewRole] = React.useState('');
  const [email, setEmail] = React.useState(''), [role, setRole] = React.useState<AssignedRole>('designer');
  const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [message, setMessage] = React.useState('');
  const [notification, setNotification] = React.useState<{ id?: string; status: string } | null>(null);
  const dirtyRoles = React.useRef(new Set<string>());
  const [expandedRoles, setExpandedRoles] = React.useState<Set<string>>(() => new Set());
  const rolePanelId = React.useId();
  const alive = React.useRef(true), sequence = React.useRef(0);
  const reload = React.useCallback(async () => {
    const request = ++sequence.current;
    const value = await api.load();
    if (alive.current && request === sequence.current) setOverview(current => ({ ...value, roles: value.roles.map(role => dirtyRoles.current.has(role.id) ? current?.roles.find(previous => previous.id === role.id) || role : role) }));
  }, [api]);
  React.useEffect(() => { alive.current = true; void reload().catch(reason => { if (alive.current) setError(reason.message); }); return () => { alive.current = false; sequence.current++; }; }, [reload]);
  const run = async (action: () => Promise<void>) => {
    if (busy) return; setBusy(true); setError(''); setMessage('');
    try { await action(); } catch (reason) { if (alive.current) setError(reason instanceof Error ? reason.message : 'Não foi possível atualizar os acessos.'); }
    finally { if (alive.current) setBusy(false); }
  };
  const save = async (value: StaffRoleView) => run(async () => {
    await api.saveRole(value.id, value.permissions, value.configured ? value.revision : null, value.name || staffRoleName(value.id));
    dirtyRoles.current.delete(value.id);
    await reload(); if (alive.current) setMessage('Permissões do cargo salvas.');
  });
  const assign = async (targetEmail: string, targetRole: AssignedRole, targetName?: string) => run(async () => {
    const result = await api.assign(targetEmail, targetRole, targetName);
    if (alive.current) { setNotification(result.notification); setMessage(result.changed ? 'Função atualizada. A pessoa deve sair e entrar novamente para renovar a sessão.' : 'Esta conta já possui a função selecionada.'); setEmail(''); setName(''); }
    await reload();
  });
  React.useEffect(() => {
    if (overview && !['administrator', 'none'].includes(role) && !overview.roles.some(item => item.id === role && !item.deletionPending)) setRole('none');
  }, [overview, role]);
  const removeRole = async () => {
    const target = pendingDelete; if (!target) return;
    await run(async () => {
      dirtyRoles.current.delete(target.id);
      try {
        await api.deleteRole(target.id, target.configured ? target.revision : null);
        await reload();
        if (alive.current) { setNotification(null); setMessage('Cargo excluído. As pessoas vinculadas ficaram sem acesso ao painel até receberem outro cargo.'); }
      } catch (reason) { await reload().catch(() => undefined); throw reason; }
      finally { if (alive.current) setPendingDelete(null); }
    });
  };
  const changePermission = (id: string, permission: StaffPermission, checked: boolean) => { dirtyRoles.current.add(id); setOverview(current => current && ({ ...current, roles: current.roles.map(value => {
    if (value.id !== id) return value;
    const permissions = new Set(value.permissions);
    if (checked) {
      permissions.add(permission);
      STAFF_PERMISSION_DEPENDENCIES[permission]?.forEach(dependency => permissions.add(dependency));
    } else {
      permissions.delete(permission);
      for (const { id } of STAFF_PERMISSIONS) {
        if (STAFF_PERMISSION_DEPENDENCIES[id]?.includes(permission)) permissions.delete(id);
      }
    }
    return { ...value, permissions: STAFF_PERMISSIONS.map(item => item.id).filter(item => permissions.has(item)) };
  }) })); };
  return <section className="max-w-5xl space-y-6">
    <header><h2 className="text-2xl font-bold">{view === 'roles' ? 'Cargos e permissões' : view === 'members' ? 'Funcionários' : 'Funcionários e permissões'}</h2><p className="mt-2 text-sm text-gray-400">{view === 'roles' ? 'Defina as áreas e ações disponíveis para cada cargo da equipe.' : 'Cadastre os funcionários e escolha o cargo de cada pessoa.'}</p></header>
    {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">{error}</p>}
    {message && <p role="status" className="rounded-xl border border-green-500/30 bg-green-500/10 p-4 text-sm text-green-300">{message}</p>}
    {notification && notification.status !== 'unchanged' && <div role="status" className="rounded-xl border border-gray-700 p-4 text-xs text-gray-300">
      {notification.status === 'accepted' ? 'O serviço de e-mail aceitou o aviso para envio.' : notification.status === 'not_configured' ? 'Acesso atualizado; o aviso está pendente porque o envio de e-mail não foi configurado.' : 'Acesso atualizado; o aviso por e-mail está pendente.'}
      {notification.id && notification.status !== 'accepted' && <button type="button" disabled={busy} onClick={() => void run(async () => { const value = await api.retryNotification(notification.id!); if (alive.current) setNotification({ id: notification.id, ...value }); })} className="ml-3 font-bold text-pink-400 disabled:opacity-40">Tentar enviar aviso</button>}
    </div>}
    {!overview ? <p role="status">Carregando funções...</p> : <fieldset disabled={busy} className="min-w-0 space-y-6">
      <div hidden={view === 'roles'} className="space-y-6">
      {!overview.emailConfigured && <AdminHelp title="Sobre os avisos por e-mail"><p>Os avisos por e-mail ainda não estão configurados. Você pode atualizar os acessos normalmente.</p></AdminHelp>}
      {Boolean(overview.notifications?.length) && <section className="space-y-3 rounded-xl border border-amber-500/30 p-4"><h3 className="text-sm font-bold">Avisos por e-mail pendentes</h3>{overview.notifications!.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 text-xs"><span className="break-all">{item.email} · {new Date(item.createdAt).toLocaleString('pt-BR')}</span><button type="button" onClick={() => void run(async () => { const value = await api.retryNotification(item.id); if (alive.current) setNotification({ id: item.id, ...value }); await reload(); })} className="font-bold text-pink-400">Reenviar aviso pendente</button></div>)}</section>}
      {dirtyRoles.current.size > 0 && <p className="text-xs text-amber-300">Salve as permissões alteradas antes de atribuir funções.</p>}
      {overview.corporate && <CorporateStaffManagement configuration={overview.corporate} roles={overview.roles} api={api} onReload={reload} disabled={dirtyRoles.current.size > 0} />}
      <form onSubmit={event => { event.preventDefault(); void assign(email, role, name); }} className="grid gap-4 rounded-xl border border-gray-800 bg-[#111111] p-5 sm:grid-cols-2">
        <label className="text-xs text-gray-400">Nome do funcionário<input aria-label="Nome do funcionário" required minLength={2} maxLength={120} value={name} onChange={event => setName(event.target.value)} className="ui-field mt-2 h-10 w-full min-w-0 border border-gray-700 bg-black text-white" /></label>
        <label className="text-xs text-gray-400">E-mail cadastrado<input type="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} className="ui-field mt-2 h-10 w-full min-w-0 border border-gray-700 bg-black text-white" /></label>
        <label className="text-xs text-gray-400">Função<select aria-label="Função" value={role} onChange={event => setRole(event.target.value as AssignedRole)} className="ui-field mt-2 h-10 w-full min-w-0 border border-gray-700 bg-black text-white">{[['administrator', 'Administrador'], ...overview.roles.filter(item => !item.deletionPending).map(item => [item.id, staffRoleName(item.id, item)]), ['none', 'Sem acesso ao painel']].map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <button type="submit" disabled={dirtyRoles.current.size > 0} className="admin-primary-action h-10 self-end">{busy ? 'Atualizando...' : 'Aplicar função'}</button>
      </form>
      <label className="block text-sm">Pesquisar funcionários<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Nome ou e-mail" className="ui-field mt-2 w-full border border-gray-700 bg-black" /></label>
      {!!overview.corporateDeletions?.length && <details className="group rounded-xl border border-gray-800 px-4 py-3">
        <summary className="flex cursor-pointer list-none items-center justify-between text-sm text-gray-300"><h3 className="font-medium">Exclusões programadas · {overview.corporateDeletions.filter(matches).length}</h3><ChevronDown size={16} aria-hidden="true" className="transition-transform group-open:rotate-180" /></summary>
        <div className="mt-3 space-y-2">{overview.corporateDeletions.filter(matches).map(item => <article key={item.uid} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-800 p-3 text-sm">
          <div className="min-w-0 flex-1"><p className="font-medium [overflow-wrap:anywhere]">{item.name} · {item.email}</p>
            <p className="text-xs text-amber-300">{item.stage === 'preparing' ? 'Revogação pendente' : item.stage === 'deleting' ? 'Exclusão definitiva em andamento' : `Exclusão a partir de ${new Date(item.deleteAt).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`}</p>
            {item.issue && <p className="mt-1 text-xs text-red-300 break-words">{item.issue}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {item.stage === 'preparing' && <button type="button" onClick={() => void run(async () => { await api.deleteMember(item.uid); await reload(); setMessage('Exclusão programada.'); })} className="ui-button ui-button--secondary text-xs">Retomar exclusão</button>}
            {(item.stage === 'preparing' || item.stage === 'scheduled' && Date.parse(item.deleteAt) > Date.now()) && api.cancelMemberDeletion && <button type="button" onClick={() => setCancelDeletion(item)} className="ui-button ui-button--secondary text-xs">Cancelar exclusão</button>}
          </div>
        </article>)}{!overview.corporateDeletions.some(matches) && <p className="text-xs text-gray-400">Nenhuma exclusão corresponde à pesquisa.</p>}</div>
      </details>}
      <div className="space-y-3"><h3 className="font-bold">Contas da equipe</h3>{overview.members.filter(matches).map(member => <article aria-label={`Funcionário ${member.email}`} key={member.uid} className="staff-member-row grid min-w-0 gap-4 rounded-xl border border-gray-800 p-4 text-sm md:grid-cols-[minmax(0,1fr)_14rem_4.25rem]">
        <div className="min-w-0 space-y-2"><label className="block text-xs text-gray-400">Nome<input aria-label={`Nome de ${member.email}`} maxLength={120} value={member.name || ''} onChange={event => setOverview(current => current && ({ ...current, members: current.members.map(item => item.uid === member.uid ? { ...item, name: event.target.value } : item) }))} className="ui-field mt-1 h-10 w-full min-w-0 border border-gray-700 bg-black text-white" /></label><span className="block break-words text-xs text-gray-400 [overflow-wrap:anywhere]">{member.email}{!member.enabled && <span className="ml-2 text-amber-400">Conta desativada</span>}</span></div>
        <label className="block min-w-0 text-xs text-gray-400">Função<select disabled={!(member.canChangeRole ?? member.role !== 'administrator') || dirtyRoles.current.size > 0} aria-label={`Função de ${member.email}`} value={member.role} onChange={event => void assign(member.email, event.target.value as AssignedRole)} className="ui-field mt-1 h-10 w-full min-w-0 border border-gray-700 bg-black text-white">{[['administrator', 'Administrador'], ...overview.roles.filter(item => !item.deletionPending).map(item => [item.id, staffRoleName(item.id, item)]), ['none', 'Sem acesso ao painel']].map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <div aria-label={`Ações de ${member.email}`} className="flex min-h-10 items-center gap-1 md:mt-5">
          <AdminActionButton icon={Save} label={`Salvar nome de ${member.email}`} onClick={() => void run(async () => { if (!api.saveName) throw new Error('Atualize o painel para editar o nome.'); await api.saveName(member.uid, member.name || ''); await reload(); setMessage('Nome do funcionário atualizado.'); })} />
          {(member.canChangeRole ?? member.role !== 'administrator') && <AdminActionButton icon={Trash2} danger label={`Excluir funcionário ${member.email}`} onClick={() => setMemberToDelete(member)} />}
        </div>
      </article>)}{!overview.members.some(matches) && <p className="text-sm text-gray-400">Nenhum funcionário encontrado.</p>}{overview.truncated && <p className="text-xs text-amber-300">A lista mostra até 200 contas. Use o e-mail cadastrado para alterar outra conta.</p>}</div>
      </div>
      <div hidden={view === 'members'} className="space-y-6">
      <form className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-700 p-5" onSubmit={event => { event.preventDefault(); void run(async () => { const id = `role-${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`; await api.saveRole(id, [], null, newRole); setNewRole(''); await reload(); setMessage('Cargo criado. Selecione as permissões e salve antes de atribuí-lo.'); }); }}>
        <label className="min-w-0 flex-1 text-sm">Nome do novo cargo<input required minLength={1} maxLength={80} value={newRole} onChange={event => setNewRole(event.target.value)} className="ui-field mt-2 w-full border border-gray-700 bg-black" /></label><button type="submit" className="admin-primary-action">Criar cargo</button>
      </form>
      <div className="grid items-start gap-3 lg:grid-cols-2">{overview.roles.map(value => {
        const expanded = expandedRoles.has(value.id);
        const panelId = rolePanelId + '-' + value.id;
        return <section key={value.id} className="min-w-0 rounded-xl border border-gray-800 bg-[#111111]">
        <button type="button" aria-expanded={expanded} aria-controls={panelId}
          onClick={() => setExpandedRoles(current => { const next = new Set(current); if (next.has(value.id)) next.delete(value.id); else next.add(value.id); return next; })}
          className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left text-sm font-semibold hover:bg-gray-800/40">
          <span className="min-w-0 break-words [overflow-wrap:anywhere]">{staffRoleName(value.id, value)}</span>
          <ChevronDown size={18} aria-hidden="true" className={`shrink-0 text-gray-400 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
        <div id={panelId} hidden={!expanded} className="space-y-4 border-t border-gray-800 p-4">
        <label className="block text-sm font-bold">Nome do cargo<input disabled={value.deletionPending} aria-label={`Nome do cargo ${staffRoleName(value.id, value)}`} maxLength={80} value={value.name || staffRoleName(value.id)} onChange={event => { dirtyRoles.current.add(value.id); setOverview(current => current && ({ ...current, roles: current.roles.map(item => item.id === value.id ? { ...item, name: event.target.value } : item) })); }} className="ui-field mt-2 w-full border border-gray-700 bg-black" /></label>{value.deletionPending && <p className="text-xs text-amber-300">Exclusão pendente. Conclua a exclusão deste cargo.</p>}{!value.enabled && !value.deletionPending && <p className="text-xs text-amber-300">Função bloqueada. Confira e salve as permissões para concluir a configuração.</p>}
        <div className="space-y-3">{STAFF_PERMISSIONS.map(permission => <label key={permission.id} className="flex items-start gap-3 text-sm text-gray-300"><input type="checkbox" disabled={value.deletionPending} checked={value.permissions.includes(permission.id)} onChange={event => changePermission(value.id, permission.id, event.target.checked)} aria-label={`${staffRoleName(value.id, value)}: ${permission.label}`} className="mt-1 shrink-0" /><span>{permission.label}</span></label>)}</div>
        <button type="button" disabled={value.deletionPending} onClick={() => void save(value)} className="admin-primary-action max-w-full break-words [overflow-wrap:anywhere]">Salvar permissões de {staffRoleName(value.id, value)}</button>
        <AdminActionButton icon={Trash2} danger label={`${value.deletionPending ? "Concluir exclusão de" : "Excluir cargo"} ${staffRoleName(value.id, value)}`} onClick={() => setPendingDelete(value)} />
        </div>
      </section>;
      })}</div>
      </div>
    </fieldset>}
    {memberToDelete && <ConfirmDialog title="Excluir funcionário" message={`Remover ${memberToDelete.name || memberToDelete.email} da equipe e revogar o acesso ao painel? ${memberToDelete.email.toLowerCase().endsWith('@' + CORPORATE_DOMAIN) ? 'A conta e a caixa de e-mail serão excluídas após 30 dias. O cancelamento é possível durante esse prazo. O histórico operacional será preservado.' : 'A conta da loja e o histórico ficam disponíveis.'}`} confirmLabel="Excluir funcionário" busy={busy} danger onCancel={() => setMemberToDelete(null)} onConfirm={() => void run(async () => {
      await api.deleteMember(memberToDelete.uid);
      await reload();
      if (alive.current) { setMemberToDelete(null); setMessage(memberToDelete.email.toLowerCase().endsWith('@' + CORPORATE_DOMAIN) ? 'Acesso revogado. Exclusão definitiva programada para após 30 dias.' : 'Funcionário excluído da equipe.'); }
    })} />}
    {cancelDeletion && <ConfirmDialog title="Cancelar exclusão" message={`Preservar a caixa e a conta de ${cancelDeletion.email}? Nenhum cargo será restaurado automaticamente.`} confirmLabel="Cancelar exclusão" busy={busy} onCancel={() => setCancelDeletion(null)} onConfirm={() => void run(async () => { await api.cancelMemberDeletion!(cancelDeletion.uid); await reload(); setCancelDeletion(null); setMessage('Exclusão cancelada. Atribua um cargo pelo e-mail cadastrado.'); })} />}
    {pendingDelete && <ConfirmDialog title="Excluir cargo" message={`Excluir o cargo “${staffRoleName(pendingDelete.id, pendingDelete)}”? Todas as pessoas com este cargo ficarão sem acesso ao painel até receberem outro. As contas, os pedidos e o histórico serão preservados. Alterações não salvas deste cargo serão descartadas.`} confirmLabel="Excluir cargo" busy={busy} danger onCancel={() => setPendingDelete(null)} onConfirm={() => void removeRole()} />}
  </section>;
}
