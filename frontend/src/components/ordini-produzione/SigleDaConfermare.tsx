'use client';

// Sigle scritte in modo diverso dentro un testo (es. «TML5» per TML05): il programma non le assegna da solo, chiede.
// La risposta vale per tutte le schede e si puo' annullare.

import { useState } from 'react';
import { aliasApi, type SiglaDaConfermare } from '@/lib/ordini-produzione';

export function SigleDaConfermare({ voci, puoGestire, onCambia }: { voci: SiglaDaConfermare[]; puoGestire: boolean; onCambia: () => void }) {
  const [decise, setDecise] = useState<{ scritto: string; sigla: string | null }[] | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [occupato, setOccupato] = useState(false);

  async function esegui(f: () => Promise<unknown>) {
    setOccupato(true);
    try {
      await f();
      setErrore(null);
      if (decise) setDecise(await aliasApi.elenco());
      onCambia();
    } catch (e) { setErrore((e as Error).message); } finally { setOccupato(false); }
  }

  return (
    <div className={voci.length > 0 ? 'card d-print-none mb-4 !py-3 text-sm' : 'd-print-none mb-2 text-right text-xs'}>
      {voci.length > 0 && (
        <>
          <p className="mb-2 font-medium">Sigle scritte in modo diverso: {voci.length} da confermare</p>
          <ul className="mb-2 space-y-2">
            {voci.map(v => (
              <li key={v.scritto} className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{v.scritto}</span>
                <span className="text-muted" title={v.frase}>commessa {v.commessa}, dentro {v.dentro}</span>
                {puoGestire && v.suggeriti.map(s => (
                  <button key={s} type="button" className="btn-secondary !py-1" disabled={occupato} onClick={() => void esegui(() => aliasApi.decidi(v.scritto, s))}>È {s}</button>
                ))}
                {puoGestire && <button type="button" className="text-xs text-muted hover:text-ink-900" disabled={occupato} onClick={() => void esegui(() => aliasApi.decidi(v.scritto, null))}>Non è una sigla</button>}
              </li>
            ))}
          </ul>
        </>
      )}
      <details onToggle={e => { if (e.currentTarget.open && !decise) aliasApi.elenco().then(setDecise).catch(x => setErrore((x as Error).message)); }}>
        <summary className="cursor-pointer text-muted">Risposte già date sulle sigle</summary>
        <ul className="mt-2 space-y-1">
          {decise?.length === 0 && <li className="text-muted">Nessuna</li>}
          {decise?.map(a => (
            <li key={a.scritto} className="flex items-center gap-3">
              <span>{a.scritto} → {a.sigla ?? 'non è una sigla'}</span>
              {puoGestire && <button type="button" className="text-xs text-muted hover:text-danger" disabled={occupato} onClick={() => void esegui(() => aliasApi.annulla(a.scritto))}>Annulla</button>}
            </li>
          ))}
        </ul>
      </details>
      {errore && <p className="mt-2 text-danger">{errore}</p>}
    </div>
  );
}
