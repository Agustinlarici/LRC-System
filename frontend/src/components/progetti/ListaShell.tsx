'use client';

import { createContext, useContext, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { PageHeader } from '@/components/ui/PageHeader';
import { Tabs } from '@/components/ui/Tabs';

const TABS = ['oggi', 'progetti'] as const;
type Tab = typeof TABS[number];
const HREF: Record<Tab, string> = { oggi: '/progetti', progetti: '/progetti/elenco' };

const LateCtx = createContext<{ late: number; setLate: (n: number) => void; creating: boolean; setCreating: (v: boolean) => void; pronto: boolean; setPronto: (v: boolean) => void }>(
  { late: 0, setLate: () => {}, creating: false, setCreating: () => {}, pronto: false, setPronto: () => {} });
/** Contatore delle attività in ritardo, mostrato sulla solapa «Oggi». */
export const useProgettiLate = () => useContext(LateCtx);

export function ListaShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [late, setLate] = useState(0);
  const tab: Tab = pathname.startsWith('/progetti/elenco') ? 'progetti' : 'oggi';
  const [creating, setCreating] = useState(false);
  const [pronto, setPronto] = useState(false);   // l'elenco è caricato: il modulo «Nuovo» può aprirsi
  const ctx = useMemo(() => ({ late, setLate, creating, setCreating, pronto, setPronto }), [late, creating, pronto]);
  // «venerdì 6 novembre»: in italiano il mese va in minuscolo, solo la prima lettera in maiuscolo
  const raw = new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  const today = raw.charAt(0).toUpperCase() + raw.slice(1);

  return (
    <LateCtx.Provider value={ctx}>
      <PageHeader title="Progetti" description={today}
        actions={tab === 'progetti' && pronto && !creating && <button type="button" className="btn-primary" onClick={() => setCreating(true)}>Nuovo progetto</button>} />
      <Tabs tabs={TABS} value={tab} onChange={t => { setCreating(false); router.push(HREF[t]); }} labels={{ oggi: 'Oggi', progetti: 'Progetti' }} badges={{ oggi: late }} />
      {children}
    </LateCtx.Provider>
  );
}
