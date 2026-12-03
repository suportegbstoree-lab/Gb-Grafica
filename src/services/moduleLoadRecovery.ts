const noticeId = 'gb-module-load-error';

/** Loading errors must not clear local drafts or force a reload while the user is working. */
export function showModuleLoadFailure(bootstrap = false) {
  const previous = document.getElementById(noticeId);
  if (previous && !bootstrap) return;
  previous?.remove();
  const notice = document.createElement('section');
  notice.id = noticeId; notice.setAttribute('role', 'alert'); notice.setAttribute('aria-labelledby', noticeId + '-title');
  notice.className = bootstrap
    ? 'mx-auto my-12 max-w-lg rounded-2xl border border-gray-700 bg-[#111111] p-6 text-white shadow-2xl'
    : 'fixed bottom-4 left-4 right-4 z-[200] mx-auto max-w-lg rounded-2xl border border-gray-700 bg-[#111111] p-5 text-white shadow-2xl';
  const title = document.createElement('h1'); title.id = noticeId + '-title'; title.className = 'text-xl font-bold';
  title.textContent = 'Não foi possível carregar esta parte do site';
  const message = document.createElement('p'); message.className = 'mt-3 text-sm text-gray-300';
  message.textContent = 'Pode ter ocorrido uma atualização do site ou uma falha de conexão. Recarregue a página para tentar novamente.';
  const hint = document.createElement('p'); hint.className = 'mt-2 text-xs text-gray-400';
  hint.textContent = 'Se persistir, use Ctrl + Shift + R. Não é necessário limpar os dados do site.';
  const actions = document.createElement('div'); actions.className = 'mt-5 flex flex-wrap gap-3';
  const reload = document.createElement('button'); reload.type = 'button'; reload.className = 'rounded-lg bg-pink-600 px-4 py-3 text-sm font-semibold text-white';
  reload.textContent = 'Recarregar página'; reload.addEventListener('click', () => window.location.reload()); actions.append(reload);
  if (!bootstrap) {
    const dismiss = document.createElement('button'); dismiss.type = 'button'; dismiss.className = 'rounded-lg border border-gray-600 px-4 py-3 text-sm text-white';
    dismiss.textContent = 'Continuar nesta página'; dismiss.addEventListener('click', () => notice.remove()); actions.append(dismiss);
  }
  notice.append(title, message, hint, actions);
  if (bootstrap) (document.getElementById('root') ?? document.body).replaceChildren(notice);
  else document.body.append(notice);
}

export function installModuleLoadRecovery() {
  window.addEventListener('vite:preloadError', () => showModuleLoadFailure());
}
