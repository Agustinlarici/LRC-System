'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/lib/auth';

const VOCI: { href: string; testo: string; permesso?: 'fatturazione' }[] = [
  { href: '/ordini-produzione', testo: 'Commesse' },
  { href: '/ordini-produzione/componenti', testo: 'Componenti' },
  { href: '/ordini-produzione/analisi', testo: 'Analisi in diretta' },
  { href: '/ordini-produzione/regole', testo: 'Regole' },
  { href: '/ordini-produzione/catalogo', testo: 'Catalogo componenti' },
  { href: '/ordini-produzione/associazioni', testo: 'Associazioni' },
  { href: '/ordini-produzione/sop', testo: 'Controllo SOP' },
  // i prezzi si vedono solo con il permesso di Fatturazione (non basta quello delle schede)
  { href: '/ordini-produzione/prezzi', testo: 'Prezzi (prova)', permesso: 'fatturazione' },
];

/** Un'unica fila di pastiglie per tutta la sezione «Ordini produzione». */
export function OrdiniNav() {
  const pathname = usePathname();
  const { canView } = useAuth();
  const cls = (on: boolean) => `whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${on ? 'bg-ink-800 text-white' : 'text-muted hover:bg-stone-100 hover:text-ink-900'}`;
  return (
    <div className="d-print-none mb-6 max-w-full overflow-x-auto">
      <div className="inline-flex items-center gap-1 rounded-full bg-white p-1 shadow-card">
        {VOCI.filter(v => !v.permesso || canView(v.permesso)).map(v => {
          const on = v.href === '/ordini-produzione' ? pathname === v.href : pathname.startsWith(v.href);
          return <Link key={v.href} href={v.href} className={cls(on)} aria-current={on ? 'page' : undefined}>{v.testo}</Link>;
        })}
      </div>
    </div>
  );
}
