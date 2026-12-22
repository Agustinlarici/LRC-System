'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { IconSettings } from '@/components/icons/ModuleIcons';
import { useAuth } from '@/lib/auth';

// Cio' che si usa ogni giorno resta in vista; il resto (regole, catalogo, ecc.) sta sotto «Impostazioni».
const PRINCIPALI: { href: string; testo: string }[] = [
  { href: '/ordini-produzione', testo: 'Commesse' },
  { href: '/ordini-produzione/componenti', testo: 'Componenti' },
  { href: '/ordini-produzione/sop', testo: 'Controllo SOP' },
];
const IMPOSTAZIONI: { href: string; testo: string; permesso?: 'fatturazione' }[] = [
  { href: '/ordini-produzione/regole', testo: 'Regole' },
  { href: '/ordini-produzione/catalogo', testo: 'Catalogo componenti' },
  { href: '/ordini-produzione/categorie', testo: 'Categorie colonne' },
  { href: '/ordini-produzione/associazioni', testo: 'Associazioni' },
  { href: '/ordini-produzione/analisi', testo: 'Analisi in diretta' },
  // i prezzi si vedono solo con il permesso di Fatturazione (non basta quello delle schede)
  { href: '/ordini-produzione/prezzi', testo: 'Prezzi (prova)', permesso: 'fatturazione' },
];

/** Tre voci in vista (Commesse, Componenti, Controllo SOP) e «Impostazioni» a destra con le altre pagine della sezione. */
export function OrdiniNav() {
  const pathname = usePathname();
  const { canView } = useAuth();
  const cls = (on: boolean) => `whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${on ? 'bg-ink-800 text-white' : 'text-muted hover:bg-stone-100 hover:text-ink-900'}`;
  const impostazioni = IMPOSTAZIONI.filter(v => !v.permesso || canView(v.permesso));
  const inImpostazioni = impostazioni.find(v => pathname.startsWith(v.href));
  return (
    <div className="d-print-none mb-6 flex max-w-full flex-wrap items-center justify-between gap-3">
      <div className="inline-flex flex-wrap items-center gap-1 rounded-full bg-white p-1 shadow-card">
        {PRINCIPALI.map(v => {
          const on = v.href === '/ordini-produzione' ? pathname === v.href : pathname.startsWith(v.href);
          return <Link key={v.href} href={v.href} className={cls(on)} aria-current={on ? 'page' : undefined}>{v.testo}</Link>;
        })}
      </div>
      {/* Impostazioni a destra, con l'ingranaggio come negli altri moduli; se si e' in una di queste pagine mostra quale */}
      <ActionMenu
        label={inImpostazioni ? `Impostazioni · ${inImpostazioni.testo}` : 'Impostazioni'}
        icon={<IconSettings className="gear h-4 w-4" />}
        buttonClassName={`group-gear inline-flex items-center gap-2 ${inImpostazioni ? 'btn-primary' : 'btn-secondary'}`}
        items={impostazioni.map(v => ({ label: v.testo, href: v.href }))}
      />
    </div>
  );
}
