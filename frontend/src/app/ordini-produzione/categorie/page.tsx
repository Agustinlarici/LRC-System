'use client';

import { CategorieGestione } from '@/components/ferrari/CategorieGestione';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { PageHeader } from '@/components/ui/PageHeader';
import { useAuth } from '@/lib/auth';

// Le categorie sono le stesse di «Programma produzione (schede)»: raggruppano le colonne delle due tabelle.
export default function CategoriePage() {
  const { canManage } = useAuth();
  return (
    <div>
      <PageHeader title="Categorie" description="Raggruppano le colonne di Commesse (le stesse di «Programma produzione (schede)»)" />
      <OrdiniNav />
      {canManage('ferrari_schede') ? <div className="max-w-3xl"><CategorieGestione /></div>
        : <p className="text-sm text-muted">Serve il permesso di modifica per cambiare le categorie.</p>}
    </div>
  );
}
