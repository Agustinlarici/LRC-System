'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** Un'unica fila di pastiglie per tutta la sezione «Ordini produzione». */
export function OrdiniNav() {
  const pathname = usePathname();
  const cls = (on: boolean) => `whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${on ? 'bg-ink-800 text-white' : 'text-muted hover:bg-stone-100 hover:text-ink-900'}`;
  return (
    <div className="d-print-none mb-6 max-w-full overflow-x-auto">
      <div className="inline-flex items-center gap-1 rounded-full bg-white p-1 shadow-card">
        <Link href="/ordini-produzione" className={cls(pathname === '/ordini-produzione')} aria-current={pathname === '/ordini-produzione' ? 'page' : undefined}>Commesse</Link>
        <Link href="/ordini-produzione/catalogo" className={cls(pathname.startsWith('/ordini-produzione/catalogo'))} aria-current={pathname.startsWith('/ordini-produzione/catalogo') ? 'page' : undefined}>Catalogo componenti</Link>
      </div>
    </div>
  );
}
