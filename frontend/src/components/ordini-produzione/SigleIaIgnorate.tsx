'use client';

import { useCallback, useEffect, useState } from 'react';
import { iaSigleApi } from '@/lib/ordini-produzione';

/** Siglas per cui la differenza tra lettura IA e VM non si segnala (il tooltip di «IA ≠ lettura» dice quale sigla è). */
export function SigleIaIgnorate({ puoGestire, onCambia }: { puoGestire: boolean; onCambia: () => void }) {
  const [sigle, setSigle] = useState<string[]>([]);
  const [nuova, setNuova] = useState('');
  const [errore, setErrore] = useState<string | null>(null);
  const carica = useCallback(async () => { try { setSigle(await iaSigleApi.elenco()); } catch { /* e' un di piu' */ } }, []);
  useEffect(() => { void carica(); }, [carica]);

  async function agg() {
    if (!nuova.trim()) return;
    try { await iaSigleApi.ignora(nuova); setNuova(''); setErrore(null); await carica(); onCambia(); } catch (e) { setErrore((e as Error).message); }
  }
  async function togli(s: string) {
    try { await iaSigleApi.segui(s); setErrore(null); await carica(); onCambia(); } catch (e) { setErrore((e as Error).message); }
  }

  if (!puoGestire && sigle.length === 0) return null;
  return (
    <details className="card mb-4 text-sm" open={sigle.length > 0}>
      <summary className="cursor-pointer font-medium">Sigle IA ignorate ({sigle.length})</summary>
      <p className="mt-2 text-xs text-muted">Per queste sigle non compare «IA ≠ lettura». Vale solo qui: «Programma produzione (schede)» non cambia.</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {sigle.map(s => (
          <span key={s} className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-xs font-semibold">
            {s}{puoGestire && <button className="text-muted hover:text-danger" title="Torna a segnalarla" aria-label={`Segnala di nuovo ${s}`} onClick={() => void togli(s)}>×</button>}
          </span>
        ))}
        {puoGestire && (
          <>
            <input className="input !w-32" placeholder="Es. LIVR" value={nuova} maxLength={40} onChange={e => setNuova(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void agg(); }} />
            <button className="btn-secondary" onClick={() => void agg()}>Ignora sigla</button>
          </>
        )}
      </div>
      {errore && <p className="mt-2 text-xs text-danger">{errore}</p>}
    </details>
  );
}
