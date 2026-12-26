'use client';

import { PageHeader } from '@/components/ui/PageHeader';
import { useEffect } from 'react';
import { ImpostazioniFlow } from './ImpostazioniFlow';
import { FullscreenButton } from '../FullscreenButton';

export default function QualitaImpostazioniPage() {
  useEffect(() => { document.title = 'Impostazioni Qualità — STR'; }, []);

  return (
    <div>
      <PageHeader
        title="Impostazioni Qualità"
        description={<>Gestisci il catalogo componenti e le immagini di riferimento</>}
        back={{ label: 'Qualità', href: '/qualita' }}
        actions={<>
          <FullscreenButton href="/qualita/tablet/impostazioni" />
        </>}
      />
      <ImpostazioniFlow />
    </div>
  );
}
