'use client';

import { PageHeader } from '@/components/ui/PageHeader';
import { useEffect } from 'react';
import { NuovaSegnalazioneFlow } from './NuovaSegnalazioneFlow';
import { FullscreenButton } from '../FullscreenButton';

export default function NuovaSegnalazionePage() {
  useEffect(() => { document.title = 'Nuova segnalazione — Qualità'; }, []);

  return (
    <div>
      <PageHeader
        title="Nuova segnalazione"
        description={<>Segnala un difetto disegnando direttamente sull'immagine del componente</>}
        back={{ label: 'Qualità', href: '/qualita' }}
        actions={<>
          <FullscreenButton href="/qualita/tablet/nuova" />
        </>}
      />

      <NuovaSegnalazioneFlow tablet />
    </div>
  );
}
