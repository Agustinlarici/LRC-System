'use client';

import { useState } from 'react';
import { useAuth } from '@/lib/auth';
import { VistaToggle } from '@/components/ferrari/Comuni';
import { LetturaRegole } from '@/components/ferrari/LetturaRegole';
import { LetturaValori } from '@/components/ferrari/LetturaValori';
import { LetturaControllo } from '@/components/ferrari/LetturaControllo';
import { PageHeader } from '@/components/ui/PageHeader';
import { Tabs } from '@/components/ui/Tabs';

// «Lettura e controllo»: le STESSE regole leggono la scheda e la descrizione degli ordini; qui si scrivono, si insegnano i valori
// (come si scrive un colore) e si controlla una commessa. Tre solapas, una cosa per solapa.

const SOLAPE = ['regole', 'valori', 'controllo'] as const;
type Solapa = (typeof SOLAPE)[number];

export default function LetturaPage() {
  const { canManage } = useAuth();
  const puoModificare = canManage('ferrari_schede');
  const [solapa, setSolapa] = useState<Solapa>('regole');
  return (
    <div>
      <PageHeader title="Programma produzione (schede)" description="Lettura e controllo: la scheda e la descrizione dell'ordine, lette con le stesse regole." />
      <VistaToggle />
      <Tabs tabs={SOLAPE} value={solapa} onChange={setSolapa} labels={{ regole: 'Regole', valori: 'Valori', controllo: 'Controllo ordine' }} />
      {solapa === 'regole' && <LetturaRegole puoModificare={puoModificare} />}
      {solapa === 'valori' && <LetturaValori puoModificare={puoModificare} />}
      {solapa === 'controllo' && <LetturaControllo />}
    </div>
  );
}
