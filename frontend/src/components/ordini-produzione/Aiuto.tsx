'use client';

import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';

export interface Guida { cosa: string; fare: string[]; esempio?: string; finito: string; problema: string }

// «i» accanto al titolo di un passo: stesse voci in tutti i passi.
export function Aiuto({ titolo, guida }: { titolo: string; guida: Guida }) {
  const [aperto, setAperto] = useState(false);
  const voce = 'mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-muted';
  return (
    <>
      <button type="button" onClick={() => setAperto(true)} aria-label={`Come si fa: ${titolo}`} title="Come si fa?"
        className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-stone-300 bg-white text-xs font-bold text-muted hover:border-accent hover:text-accent-ink">i</button>
      {aperto && (
        <Modal onClose={() => setAperto(false)} className="max-h-[85vh] max-w-lg overflow-y-auto">
          <div className="rounded-card bg-white p-5 text-sm text-ink-800 shadow-float">
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-base font-semibold">{titolo}</h2>
              <button type="button" className="btn-secondary !px-3" onClick={() => setAperto(false)}>Chiudi</button>
            </div>
            <p className={voce}>Che cos&apos;è</p><p>{guida.cosa}</p>
            <p className={voce}>Cosa fare</p>
            <ol className="list-decimal space-y-1 pl-5">{guida.fare.map(f => <li key={f}>{f}</li>)}</ol>
            {guida.esempio && <><p className={voce}>Esempio</p><p className="rounded-ctl bg-stone-100 px-3 py-2 font-mono text-xs">{guida.esempio}</p></>}
            <p className={voce}>Hai finito se</p><p>{guida.finito}</p>
            <p className={voce}>Se non funziona</p><p>{guida.problema}</p>
          </div>
        </Modal>
      )}
    </>
  );
}
