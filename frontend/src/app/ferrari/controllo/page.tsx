'use client';

import { useState } from 'react';
import Link from 'next/link';
import { controlloApi, type EsitoCommessa, type EsitoControllo } from '@/lib/ferrari-regole';
import { Errore, VistaToggle } from '@/components/ferrari/Comuni';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { StatusBadge, type Tone } from '@/components/ui/StatusBadge';

// «Controllo ordine»: per una commessa, le STESSE regole leggono la scheda Ferrari e la descrizione aggiuntiva degli ordini
// e qui si vede dove non coincidono. Il controllo e' in sola lettura; le regole si modificano nella pagina Regole.

const ESITO: Record<EsitoControllo, { testo: string; tono: Tone; aiuto: string }> = {
  diverso: { testo: 'Diverso', tono: 'danger', aiuto: 'La scheda e l\'ordine dicono cose diverse' },
  non_letto: { testo: 'Non letto', tono: 'warning', aiuto: 'Si nomina la sigla ma il valore non si legge: va guardato da una persona (forse manca un valore nei Valori)' },
  manca: { testo: 'Manca nell\'ordine', tono: 'warning', aiuto: 'La scheda lo dice, l\'ordine no' },
  in_piu: { testo: 'In più nell\'ordine', tono: 'warning', aiuto: 'L\'ordine lo dice, la scheda no' },
  ok: { testo: 'OK', tono: 'success', aiuto: 'Uguali' },
};
const ORDINE: EsitoControllo[] = ['diverso', 'non_letto', 'manca', 'in_piu', 'ok'];

function Valori({ v }: { v: string[] }) {
  if (v.length === 0) return <span className="text-stone-300">—</span>;
  return <span className="font-semibold">{v.join(' · ')}</span>;
}

export default function ControlloOrdinePage() {
  const [commessa, setCommessa] = useState('');
  const [r, setR] = useState<EsitoCommessa | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [carico, setCarico] = useState(false);

  async function controlla(ev: React.FormEvent) {
    ev.preventDefault();
    const c = commessa.trim();
    if (!c) return;
    setCarico(true); setErrore(null);
    try { setR(await controlloApi.commessa(c)); } catch (e) { setR(null); setErrore((e as Error).message); } finally { setCarico(false); }
  }

  return (
    <div>
      <PageHeader title="Programma produzione (schede)" description="Controllo ordine: la scheda e la descrizione dell'ordine, lette con le stesse regole."
        actions={<Link href="/ferrari/regole" className="btn-secondary">Regole</Link>} />
      <Errore messaggio={errore} />
      <VistaToggle />

      <form className="d-print-none mb-4 flex flex-wrap items-center gap-2" onSubmit={controlla}>
        <input className="input !w-56" placeholder="Commessa…" value={commessa} onChange={e => setCommessa(e.target.value)} autoFocus aria-label="Commessa" />
        <button className="btn-primary" type="submit" disabled={!commessa.trim() || carico}>{carico ? 'Controllo…' : 'Controlla'}</button>
      </form>

      {carico && <SkeletonTable rows={4} cols={5} />}

      {!carico && !r && !errore && (
        <div className="rounded-card border border-line bg-white">
          <EmptyState title="Scrivi una commessa" hint="Si confrontano le regole che leggono un testo («si legge (sequenza)») sulla scheda e sugli ordini di quella commessa." />
        </div>
      )}

      {!carico && r && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <b>Commessa {r.commessa}</b>
            <span className="text-muted">· {r.modello} · {r.ordini.righe} {r.ordini.righe === 1 ? 'riga d\'ordine' : 'righe d\'ordine'} · {r.regole_confrontate} {r.regole_confrontate === 1 ? 'regola' : 'regole'}</span>
            <span className="ml-auto flex flex-wrap gap-2">
              {ORDINE.filter(e => r.riepilogo[e] > 0).map(e => <StatusBadge key={e} tone={ESITO[e].tono}>{r.riepilogo[e]} {ESITO[e].testo.toLowerCase()}</StatusBadge>)}
            </span>
          </div>

          {r.avvisi.length > 0 && (
            <ul className="rounded-card border border-line bg-white px-4 py-3 text-sm text-warning">
              {r.avvisi.map(a => <li key={a}>{a}</li>)}
            </ul>
          )}

          {r.controllo.length > 0 && (
            <div className="overflow-hidden rounded-card border border-line bg-white">
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-stone-50 text-left text-xs font-medium text-muted">
                  <tr><th className="px-4 py-2">Componente</th><th className="px-4 py-2">Regola</th><th className="px-4 py-2">Scheda</th><th className="px-4 py-2">Ordine</th><th className="px-4 py-2">Esito</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {r.controllo.map(x => (
                    <tr key={`${x.regola.id}-${x.componente}`}>
                      <td className="px-4 py-2.5 font-semibold">{x.componente}</td>
                      <td className="px-4 py-2.5 text-xs text-muted">{x.regola.nome}</td>
                      <td className="px-4 py-2.5"><Valori v={x.atteso} /></td>
                      <td className="px-4 py-2.5"><Valori v={x.dichiarato} /></td>
                      <td className="px-4 py-2.5" title={x.nota ?? ESITO[x.esito].aiuto}>
                        <StatusBadge tone={ESITO[x.esito].tono}>{ESITO[x.esito].testo}</StatusBadge>
                        {x.nota && <p className="mt-1 max-w-xs text-xs text-muted">{x.nota}</p>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
