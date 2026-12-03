import React from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface FreePdfMenuItem {
  id: string; label: string; icon?: React.ReactNode; disabled?: boolean; danger?: boolean; divider?: boolean;
  action?(): void; children?: FreePdfMenuItem[];
}
export default function FreePdfContextMenu({ point, anchor, items, onClose }: {
  point: { x: number; y: number }; anchor: HTMLElement | null; items: FreePdfMenuItem[]; onClose(): void;
}) {
  const panel = React.useRef<HTMLDivElement>(null);
  const returnItem = React.useRef<string>();
  const [branch, setBranch] = React.useState<string>();
  const [position, setPosition] = React.useState(point);
  const parent = items.find(item => item.id === branch), visible = parent?.children ?? items;
  const close = React.useRef(onClose); close.current = onClose;
  const dismiss = (restore = true) => { if (restore && anchor?.isConnected) anchor.focus({ preventScroll: true }); close.current(); };
  const back = () => { returnItem.current = parent?.id; setBranch(undefined); };
  React.useLayoutEffect(() => {
    const node = panel.current; if (!node) return;
    const rect = node.getBoundingClientRect();
    setPosition({ x: Math.max(8, Math.min(point.x, window.innerWidth - rect.width - 8)), y: Math.max(8, Math.min(point.y, window.innerHeight - rect.height - 8)) });
    const previous = returnItem.current && !branch ? node.querySelector<HTMLButtonElement>(`button[data-submenu="${returnItem.current}"]`) : undefined;
    (previous ?? node.querySelector<HTMLButtonElement>('button:not([disabled]):not([data-menu-back])'))?.focus({ preventScroll: true }); returnItem.current = undefined;
  }, [branch, point.x, point.y]);
  React.useEffect(() => {
    const outside = (event: PointerEvent) => { if (!panel.current?.contains(event.target as Node)) close.current(); };
    const scroll = (event: Event) => { if (!(event.target instanceof Node) || !panel.current?.contains(event.target)) close.current(); };
    const resize = () => close.current();
    document.addEventListener('pointerdown', outside, true); document.addEventListener('wheel', scroll, true); document.addEventListener('touchmove', scroll, true); window.addEventListener('resize', resize);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('wheel', scroll, true); document.removeEventListener('touchmove', scroll, true); window.removeEventListener('resize', resize); };
  }, []);
  const row = 'flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm outline-none hover:bg-pink-400/10 focus:bg-pink-400/15 focus:ring-1 focus:ring-inset focus:ring-pink-400 disabled:opacity-35 disabled:hover:bg-transparent';
  return createPortal(<div ref={panel} role="menu" aria-label={parent?.label ?? 'Ações do editor livre'} className="admin-controls fixed z-[150] w-64 max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl border border-gray-700 bg-[#17171c] p-1.5 text-white shadow-2xl" style={{ left: position.x, top: position.y, maxHeight: 'calc(100dvh - 16px)' }}
    onContextMenu={event => event.preventDefault()} onKeyDown={event => {
      event.stopPropagation();
      const buttons = [...panel.current!.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'Escape') { event.preventDefault(); dismiss(); }
      else if (['Tab', 'PageDown', 'PageUp'].includes(event.key)) dismiss();
      else if (event.key === 'ArrowLeft' && parent) { event.preventDefault(); back(); }
      else if (event.key === 'ArrowRight') { const id = (event.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.submenu; if (id) { event.preventDefault(); setBranch(id); } }
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault(); const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus({ preventScroll: true });
      }
    }}>
    {parent && <><button type="button" role="menuitem" data-menu-back className={row + ' text-gray-300'} onClick={back}><ChevronLeft size={16} />Voltar</button><div role="separator" className="my-1 border-t border-gray-700" /></>}
    {visible.map(item => <React.Fragment key={item.id}>{item.divider && <div role="separator" className="my-1 border-t border-gray-700" />}<button type="button" role="menuitem" className={row + (item.danger ? ' text-red-300' : '')} disabled={item.disabled} aria-haspopup={item.children ? 'menu' : undefined} data-submenu={item.children ? item.id : undefined} onClick={() => {
      if (item.children) setBranch(item.id); else { dismiss(); item.action?.(); }
    }}>{item.icon && <span className="shrink-0 text-pink-300">{item.icon}</span>}<span className="flex-1">{item.label}</span>{item.children && <ChevronRight size={15} />}</button></React.Fragment>)}
  </div>, document.body);
}
