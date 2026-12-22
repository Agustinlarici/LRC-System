'use client';

import { useEffect, useState } from 'react';
import { iaApi, TIPO_DISCREPANZA, type DettaglioJob, type SchedaIa } from '@/lib/ferrari-ia';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { iaSigleApi } from '@/lib/ordini-produzione';

// Differenze tra la lettura della VM (per codice di sigla) e quella della IA, per una commessa. Sola lettura: i dati li calcola il backend
// (modulo ferrari/ia); qui si mostrano soltanto. Stessa informazione di «Elaborazione», ma accanto alla riga della commessa.

export type FiltroIa = '' | 'differenze' | 'ok' | 'in_corso' | 'senza';
export const FILTRI_IA: { v: FiltroIa; l: string }[] = [
  { v: '', l: 'IA vs VM: tutte' }, { v: 'differenze', l: 'Con differenze' }, { v: 'ok', l: 'VM = IA' },
  { v: 'in_corso', l: 'IA in corso o in attesa' }, { v: 'senza', l: 'Senza analisi IA' },
];

/** Una scheda risponde a un filtro? «ok» = confronto finito e nessuna differenza (gli avvisi della IA sono solo informazione). */
export function corrispondeFiltroIa(s: SchedaIa | undefined, f: FiltroIa): boolean {
  if (!f) return true;
  const finito = !!s?.job_id && s.stato === 'fatto' && !!s.esito;
  const diff = finito && s!.esito === 'discrepanze';
  switch (f) {
    case 'differenze': return diff;
    case 'ok': return finito && !diff;
    case 'in_corso': return !!s?.job_id && !finito;
    case 'senza': return !s?.job_id;
  }
}

/** Badge nella colonna «IA vs VM». Senza lavoro IA (IA spenta o scheda mai inviata) non si mostra niente di inventato: trattino. */
export function BadgeConfrontoIa({ s, onApri }: { s: SchedaIa | undefined; onApri: () => void }) {
  if (!s || !s.job_id) return <span className="text-muted">—</span>;
  if (s.stato === 'errore' || s.stato === 'attesa_ia') return <StatusBadge tone="neutral">IA in attesa</StatusBadge>;
  if (s.stato !== 'fatto' || !s.esito) return <StatusBadge tone="info">IA in corso</StatusBadge>;
  const diff = s.esito === 'discrepanze';
  return (
    <button type="button" onClick={onApri} title="Vedi il confronto tra VM e IA">
      <StatusBadge tone={diff ? 'warning' : 'success'}>{diff ? 'Differenze' : 'VM = IA'}</StatusBadge>
    </button>
  );
}

const chiave = (c: string) => c.trim().toUpperCase().replace(/\s+/g, ' ');

/** Finestra con le differenze (da guardare) e gli avvisi della IA (solo informazione) per una scheda. Si vedono le sigle che hanno una regola; le altre a richiesta. */
export function ConfrontoIaDialog({ commessa, jobId, sigle, onChiudi }: { commessa: string; jobId: string; sigle: string[]; onChiudi: () => void }) {
  const [tutte, setTutte] = useState(false);
  const [ignorate, setIgnorate] = useState<string[]>([]);
  useEffect(() => { iaSigleApi.elenco().then(setIgnorate).catch(() => { /* senza elenco si mostrano tutte */ }); }, []);
  const [d, setD] = useState<DettaglioJob | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    iaApi.dettaglio(jobId).then(r => { if (vivo) setD(r); }).catch(e => { if (vivo) setErrore((e as Error).message); });
    return () => { vivo = false; };
  }, [jobId]);

  const r = d?.risultato;
  const conRegola = new Set(sigle.map(chiave));
  const saltate = new Set(ignorate.map(chiave));
  const serve = (codice: string | undefined) => !codice || (conRegola.has(chiave(codice)) && !saltate.has(chiave(codice)));
  const differenze = (r?.discrepanze ?? []).filter(x => tutte || serve(x.codice));
  const avvisi = (r?.avvisi ?? []).filter(x => tutte || serve(x.codice));
  const nascoste = (r?.discrepanze.length ?? 0) - differenze.length + (r?.avvisi?.length ?? 0) - avvisi.length;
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
              {differenze.length === 0 ? <p className="text-sm text-success">Le due letture coincidono per le sigle che hanno una regola.</p> : (
                <table className="w-full text-xs">
                  <thead><tr className="text-left text-muted"><th className="pb-1 pr-2 font-medium">Sigla</th><th className="pb-1 pr-2 font-medium">Differenza</th><th className="pb-1 font-medium">VM / IA</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {differenze.map((x, i) => (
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
            {avvisi.length > 0 && (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Avvisi della IA (solo informazione, non serve fare niente)</h3>
                <table className="w-full text-xs">
                  <thead><tr className="text-left text-muted"><th className="pb-1 pr-2 font-medium">Sigla</th><th className="pb-1 pr-2 font-medium">Riga</th><th className="pb-1 font-medium">Avviso</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {avvisi.map((a, i) => (
                      <tr key={i} className="align-top">
                        <td className="py-1.5 pr-2 font-semibold">{a.codice ?? '—'}</td>
                        <td className="py-1.5 pr-2 tabular-nums text-muted">{a.riga ?? ''}</td>
                        <td className="py-1.5 text-muted">{a.motivo}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            {(nascoste > 0 || tutte) && (
              <button type="button" className="text-xs text-muted hover:text-ink-900" onClick={() => setTutte(x => !x)}>
                {tutte ? 'Mostra solo le sigle che hanno una regola' : `Vedi anche le altre ${nascoste} (sigle senza regola o ignorate)`}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
