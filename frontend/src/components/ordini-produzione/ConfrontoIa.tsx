'use client';

import { useEffect, useState } from 'react';
import { iaApi, TIPO_DISCREPANZA, type DettaglioJob, type SchedaIa } from '@/lib/ferrari-ia';
import { StatusBadge } from '@/components/ui/StatusBadge';

// Differenze tra la lettura della VM (per codice di sigla) e quella della IA, per una commessa. Sola lettura: i dati li calcola il backend
// (modulo ferrari/ia); qui si mostrano soltanto. Stessa informazione di «Elaborazione», ma accanto alla riga della commessa.

export type FiltroIa = '' | 'non_ok' | 'differenze' | 'avvisi' | 'ok' | 'in_corso' | 'senza';
export const FILTRI_IA: { v: FiltroIa; l: string }[] = [
  { v: '', l: 'IA vs VM: tutte' }, { v: 'non_ok', l: 'Non ok (differenze o avvisi)' }, { v: 'differenze', l: 'Con differenze' },
  { v: 'avvisi', l: 'Con avvisi della IA' }, { v: 'ok', l: 'VM = IA' }, { v: 'in_corso', l: 'IA in corso o in attesa' }, { v: 'senza', l: 'Senza analisi IA' },
];

/** Una scheda risponde a un filtro? «ok» = confronto finito, nessuna differenza e nessun avviso. */
export function corrispondeFiltroIa(s: SchedaIa | undefined, f: FiltroIa): boolean {
  if (!f) return true;
  const finito = !!s?.job_id && s.stato === 'fatto' && !!s.esito;
  const diff = finito && s!.esito === 'discrepanze';
  const avvisi = finito && s!.n_avvisi > 0;
  switch (f) {
    case 'non_ok': return diff || avvisi;
    case 'differenze': return diff;
    case 'avvisi': return avvisi;
    case 'ok': return finito && !diff && !avvisi;
    case 'in_corso': return !!s?.job_id && !finito;
    case 'senza': return !s?.job_id;
  }
}

/** Badge nella colonna «IA vs VM». Senza lavoro IA (IA spenta o scheda mai inviata) non si mostra niente di inventato: trattino. */
export function BadgeConfrontoIa({ s, onApri }: { s: SchedaIa | undefined; onApri: () => void }) {
  if (!s || !s.job_id) return <span className="text-muted">—</span>;
  const avvisi = s.n_avvisi > 0 ? ` · ${s.n_avvisi} ${s.n_avvisi === 1 ? 'avviso' : 'avvisi'}` : '';
  if (s.stato === 'errore' || s.stato === 'attesa_ia') return <StatusBadge tone="neutral">IA in attesa</StatusBadge>;
  if (s.stato !== 'fatto' || !s.esito) return <StatusBadge tone="info">IA in corso</StatusBadge>;
  const diff = s.esito === 'discrepanze';
  return (
    <button type="button" onClick={onApri} title="Vedi il confronto tra VM e IA">
      <StatusBadge tone={diff ? 'warning' : s.n_avvisi > 0 ? 'info' : 'success'}>{diff ? 'Differenze' : 'VM = IA'}{avvisi}</StatusBadge>
    </button>
  );
}

/** Finestra con le differenze e gli avvisi della IA per una scheda. */
export function ConfrontoIaDialog({ commessa, jobId, onChiudi }: { commessa: string; jobId: string; onChiudi: () => void }) {
  const [d, setD] = useState<DettaglioJob | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    iaApi.dettaglio(jobId).then(r => { if (vivo) setD(r); }).catch(e => { if (vivo) setErrore((e as Error).message); });
    return () => { vivo = false; };
  }, [jobId]);

  const r = d?.risultato;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4" onClick={onChiudi}>
      <div className="max-h-[85vh] w-full max-w-3xl space-y-4 overflow-y-auto rounded-card bg-white p-6 shadow-xl" role="dialog" aria-label={`Confronto VM e IA, commessa ${commessa}`} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-medium text-ink">Commessa {commessa}: lettura VM e lettura IA</h2>
          <button type="button" className="btn-secondary text-sm" onClick={onChiudi}>Chiudi</button>
        </div>
        {errore ? <p className="text-sm text-danger">{errore}</p> : !d ? <p className="text-sm text-muted">Caricamento…</p> : !r ? <p className="text-sm text-muted">Confronto non ancora disponibile.</p> : (
          <>
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Differenze (per codice di sigla)</h3>
              {r.discrepanze.length === 0 ? <p className="text-sm text-success">Le due letture coincidono per ogni codice.</p> : (
                <table className="w-full text-xs">
                  <thead><tr className="text-left text-muted"><th className="pb-1 pr-2 font-medium">Sigla</th><th className="pb-1 pr-2 font-medium">Differenza</th><th className="pb-1 font-medium">VM / IA</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {r.discrepanze.map((x, i) => (
                      <tr key={i} className="align-top">
                        <td className="py-1.5 pr-2 font-semibold">{x.codice}{x.peso === 'info' && <span className="ml-1 font-normal text-muted">(info)</span>}</td>
                        <td className="py-1.5 pr-2">{TIPO_DISCREPANZA[x.tipo]}<div className="text-muted">{x.dettaglio}</div></td>
                        <td className="py-1.5 text-muted">{x.vm !== undefined && <div>VM: {x.vm || '—'}</div>}{x.ia !== undefined && <div>IA: {x.ia || '—'}</div>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            {(r.avvisi?.length ?? 0) > 0 && (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Avvisi della IA</h3>
                <table className="w-full text-xs">
                  <thead><tr className="text-left text-muted"><th className="pb-1 pr-2 font-medium">Sigla</th><th className="pb-1 pr-2 font-medium">Riga</th><th className="pb-1 font-medium">Avviso</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {r.avvisi!.map((a, i) => (
                      <tr key={i} className="align-top">
                        <td className="py-1.5 pr-2 font-semibold">{a.codice ?? '—'}</td>
                        <td className="py-1.5 pr-2 tabular-nums text-muted">{a.riga ?? ''}</td>
                        <td className="py-1.5 text-ink-700">{a.motivo}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
