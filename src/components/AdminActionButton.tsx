import React from 'react';
import type { LucideIcon } from 'lucide-react';

/** Shared row actions: the same size, stroke and spacing as Bases e moldes. */
export const ADMIN_ICON_ACTION = 'admin-icon-action';
export const ADMIN_DELETE_ACTION = 'admin-icon-action admin-icon-action-danger';
export default function AdminActionButton({ label, icon: Icon, danger = false, className = '', ...props }: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> & { label: string; icon: LucideIcon; danger?: boolean }) {
  return <button type="button" {...props} aria-label={label} title={label} className={`${danger ? ADMIN_DELETE_ACTION : ADMIN_ICON_ACTION} ${className}`}><Icon size={16} aria-hidden="true" /></button>;
}
