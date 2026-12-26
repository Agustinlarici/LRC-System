'use client';

import { PageHeader } from '@/components/ui/PageHeader';
import { useEffect } from 'react';
import { CercaFlow } from './CercaFlow';
import { FullscreenButton } from '../FullscreenButton';

export default function CercaQualitaPage() {
  useEffect(() => { document.title = 'Cerca — Qualità'; }, []);

  return (
    <div className="max-w-5xl mx-auto">
      <PageHeader
        title="Cerca segnalazioni"
        description={<>Cerca per commessa e componente, confronta le segnalazioni nel tempo</>}
        back={{ label: 'Qualità', href: '/qualita' }}
        actions={<>
          <FullscreenButton href="/qualita/tablet/cerca" />
        </>}
      />
      <CercaFlow />
    </div>
  );
}
