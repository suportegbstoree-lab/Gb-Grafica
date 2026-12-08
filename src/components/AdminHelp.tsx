import type { ReactNode } from 'react';

/** Optional explanations stay available without competing with the current task. */
export default function AdminHelp({ title = 'Como funciona', children, open }: { title?: string; children: ReactNode; open?: boolean }) {
  return <details className="admin-help" open={open || undefined}><summary>{title}</summary><div className="admin-help-content">{children}</div></details>;
}
