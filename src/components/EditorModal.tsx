import { useCompactLayout } from '../hooks/useCompactLayout';
import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export default function EditorModal({ title, children, onClose, busy = false, footerText = 'Conclua a edição e salve as configurações para publicar as fontes.', closeLabel = 'Fechar editor de fontes', doneLabel = 'Concluir edição de fontes', wide = false, compact = false, sheet = false, workspace = false, footerActions, initialFocus = 'first-control' }: { title: string; children: React.ReactNode; onClose: () => void; busy?: boolean; footerText?: string; closeLabel?: string; doneLabel?: string; wide?: boolean; compact?: boolean; sheet?: boolean; workspace?: boolean; footerActions?: React.ReactNode; initialFocus?: 'first-control' | 'dialog' }) {
  const dialog = React.useRef<HTMLElement>(null); const titleId = React.useId();
  const compactScreen = useCompactLayout();
  const [viewport, setViewport] = React.useState<{ height: number; top: number }>();
  React.useEffect(() => {
    if (!compactScreen || !window.visualViewport) return;
    const view = window.visualViewport, update = () => setViewport({ height: view.height, top: view.offsetTop });
    update(); view.addEventListener('resize', update); view.addEventListener('scroll', update);
    return () => { view.removeEventListener('resize', update); view.removeEventListener('scroll', update); };
  }, [compactScreen]);
  const close = React.useRef(onClose); close.current = onClose;
  const blocked = React.useRef(busy); blocked.current = busy;
  React.useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    if (initialFocus === 'dialog') dialog.current?.focus();
    else dialog.current?.querySelector<HTMLElement>('button')?.focus();
    const key = (event: KeyboardEvent) => {
      const top = [...document.querySelectorAll<HTMLElement>('[role=dialog][aria-modal=true],[role=alertdialog][aria-modal=true]')].filter(node => node.getClientRects().length).at(-1);
      if (top !== dialog.current || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        if (dialog.current?.querySelector(':popover-open')) return;
        event.preventDefault();
        if (!blocked.current) close.current();
      }
      if (event.key !== 'Tab') return;
      const items = [...(dialog.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]') || [])].filter(item => item.getClientRects().length);
      const first = items[0], last = items.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = overflow; if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, []);
  React.useEffect(() => {
    const first = [...(dialog.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') || [])].find(button => button.getClientRects().length);
    if (initialFocus === 'dialog') dialog.current?.focus(); else first?.focus();
  }, [compact, initialFocus, title]);
  return createPortal(<div style={compactScreen && viewport ? { height: viewport.height, top: viewport.top, bottom: "auto", "--editor-visible-height": `${viewport.height}px` } as React.CSSProperties : undefined} data-editor-modal data-editor-workspace={workspace || undefined} data-mobile-sheet={sheet || undefined} className="admin-controls fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6">
    <button data-admin-backdrop type="button" tabIndex={-1} aria-label={`Fechar ${title}`} disabled={busy} onClick={onClose} className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
    <section ref={dialog} role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby={titleId} aria-busy={busy} className={`relative flex max-h-[92dvh] w-full ${compact ? "max-w-lg" : wide ? "max-w-6xl" : "max-w-4xl"} flex-col overflow-hidden rounded-2xl border border-gray-800 bg-[#111111] text-white shadow-2xl`}>
      <header className={`${compact ? "hidden" : "flex"} shrink-0 items-center justify-between gap-3 border-b border-gray-800 px-6 py-4`}><h2 id={titleId} className="text-lg font-bold">{title}</h2><button type="button" aria-label={closeLabel} onClick={onClose} disabled={busy} className="rounded-lg p-2 hover:bg-gray-800 disabled:opacity-40"><X size={20} /></button></header>
      <div data-editor-modal-body className="min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-6">{children}</div>
      <footer className={`${compact ? "hidden" : "flex"} shrink-0 flex-wrap items-center justify-between gap-3 border-t border-gray-800 px-6 py-4`}><p className="max-w-md text-xs text-gray-400">{footerText}</p><div className="flex flex-wrap items-center gap-2"><button type="button" disabled={busy} onClick={onClose} className="rounded-xl bg-purple-500 px-6 py-3 text-xs font-bold hover:bg-purple-600 disabled:opacity-40">{doneLabel}</button>{footerActions}</div></footer>
    </section>
  </div>, document.body);
}
