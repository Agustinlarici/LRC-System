'use client';

import { useState } from 'react';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { Valori } from '@/components/ordini-produzione/Valori';
import { PageHeader } from '@/components/ui/PageHeader';
import { useAuth } from '@/lib/auth';

export default function ColoriPage() {
  const { canManage } = useAuth();
  const [salvati, setSalvati] = useState(0);
  return (
    <div>
      <PageHeader title="Colori e varianti" />
      <OrdiniNav aggiorna={salvati} />
      <Valori puoModificare={canManage('ferrari_schede')} onSalvati={() => setSalvati(n => n + 1)} />
    </div>
  );
}
