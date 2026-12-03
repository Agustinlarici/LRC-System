'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { valoriApi, type VoceValore } from '@/lib/ferrari-regole';
import { Errore } from '@/components/ferrari/Comuni';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';

// «Valori»: per ogni valore unico (es. NERO OPACO) i modi in cui si scrive («NERO DS 1250, BLACK MATT»).
// Una regola con la sequenza «@COLORI» li cerca tutti e aggiunge il valore unico: scheda e ordine, scritti in modo diverso, danno lo stesso risultato.

interface Riga { k: number; gruppo: string; valore: string; alias: string }       // alias: separati da virgola
let contatore = 0;
const maiuscolo = (s: string) => s.toUpperCase();
const pulisci = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase();

/** Dall'elenco del server a una riga per valore (il valore stesso e' sempre un modo di scriverlo: non si ripete). */
function inRighe(voci: VoceValore[]): Riga[] {
  const per = new Map<string, Riga>();
  for (const v of voci) {
    const k = `${v.gruppo}\u0000${v.valore}`;
    const r = per.get(k) ?? { k: ++contatore, gruppo: v.gruppo, valore: v.valore, alias: '' };
    if (v.alias !== v.valore) r.alias = r.alias ? `${r.alias}, ${v.alias}` : v.alias;
    per.set(k, r);
  }
  return [...per.values()];
}

/** Dalle righe all'elenco per il server: una voce per ogni modo di scrivere, piu' il valore stesso. */
function inVoci(righe: Riga[]): VoceValore[] {
  const out: VoceValore[] = [];
  for (const r of righe) {
    const gruppo = pulisci(r.gruppo), valore = pulisci(r.valore);
    if (!gruppo || !valore) continue;
    const alias = new Set([valore, ...r.alias.split(',').map(pulisci).filter(Boolean)]);
    for (const a of alias) out.push({ gruppo, alias: a, valore });
  }
  return out;
}
const impronta = (righe: Riga[]) => JSON.stringify(inVoci(righe));

export default function ValoriPage() {
  const { canManage } = useAuth();
  const puoModificare = canManage('ferrari_schede');
  const [righe, setRighe] = useState<Riga[] | null>(null);
  const [salvate, setSalvate] = useState('');
  const [gruppo, setGruppo] = useState('');
  const [nuovoGruppo, setNuovoGruppo] = useState('');
  const [cerca, setCerca] = useState('');
  const [errore, setErrore] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [occupato, setOccupato] = useState(false);

  const imposta = useCallback((voci: VoceValore[]) => {
    const r = inRighe(voci);
    setRighe(r); setSalvate(impronta(r));
    setGruppo(g => (g && r.some(x => x.gruppo === g) ? g : r[0]?.gruppo ?? ''));
  }, []);
  useEffect(() => { valoriApi.elenco().then(r => imposta(r.valori)).catch(e => setErrore((e as Error).message)); }, [imposta]);

  const gruppi = useMemo(() => [...new Set((righe ?? []).map(r => pulisci(r.gruppo)).filter(Boolean))].sort(), [righe]);
  const sporca = righe !== null && impronta(righe) !== salvate;
  const visibili = useMemo(() => {
    const t = cerca.trim().toLowerCase();
    return (righe ?? []).filter(r => pulisci(r.gruppo) === gruppo && (!t || `${r.valore} ${r.alias}`.toLowerCase().includes(t)));
  }, [righe, gruppo, cerca]);

  const modifica = (k: number, f: Partial<Riga>) => { setRighe(rs => rs && rs.map(r => (r.k === k ? { ...r, ...f } : r))); setMsg(''); };
  const nuova = (g: string) => { setRighe(rs => [...(rs ?? []), { k: ++contatore, gruppo: g, valore: '', alias: '' }]); setMsg(''); };

  function creaGruppo(ev: React.FormEvent) {
    ev.preventDefault();
    const g = pulisci(nuovoGruppo);
    if (!g) return;
    if (!gruppi.includes(g)) nuova(g);
    setGruppo(g); setNuovoGruppo(''); setCerca('');
  }

  async function salva() {
    if (!righe) return;
    setOccupato(true); setErrore(null);
    try { imposta((await valoriApi.salva(inVoci(righe))).valori); setMsg('Salvati'); } catch (e) { setErrore((e as Error).message); } finally { setOccupato(false); }
  }

  return (
    <div>
      <PageHeader back={{ label: 'Regole', href: '/ferrari/regole' }} title="Valori"
        description={msg && !sporca ? msg : 'Ogni valore unico e i modi in cui si scrive. Nelle regole si cerca con «@GRUPPO».'}
        actions={puoModificare && (
          <>
            {sporca && <button className="btn-secondary" onClick={() => { imposta(JSON.parse(salvate) as VoceValore[]); }}>Annulla</button>}
            <button className="btn-primary" disabled={!sporca || occupato} onClick={salva}>{occupato ? 'Salvataggio…' : 'Salva'}</button>
          </>
        )} />
      <Errore messaggio={errore} />

      {righe === null ? <p className="py-10 text-center text-sm text-muted">Caricamento…</p> : (
        <div className="rounded-card border border-line bg-white">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
            {gruppi.length > 0 && (
              <select className="input !w-auto !py-1.5" value={gruppo} onChange={e => { setGruppo(e.target.value); setCerca(''); }} aria-label="Gruppo">
                {gruppi.map(g => <option key={g} value={g}>@{g}</option>)}
              </select>
            )}
            <input className="input !w-56 !py-1.5" placeholder="Cerca…" value={cerca} onChange={e => setCerca(e.target.value)} aria-label="Cerca" />
            {puoModificare && (
              <form className="ml-auto flex items-center gap-2" onSubmit={creaGruppo}>
                <input className="input !w-40 !py-1.5 font-mono" placeholder="Nuovo gruppo…" value={nuovoGruppo} onChange={e => setNuovoGruppo(maiuscolo(e.target.value))} aria-label="Nuovo gruppo" />
                <button className="btn-secondary" type="submit" disabled={!pulisci(nuovoGruppo)}>Crea</button>
              </form>
            )}
          </div>

          {gruppi.length === 0 ? (
            <EmptyState title="Nessun valore" hint="Crea un gruppo (es. COLORI) e scrivi, per ogni valore, i modi in cui compare nelle schede e negli ordini." />
          ) : (
            <>
              <div className="hidden grid-cols-[14rem_minmax(0,1fr)_2rem] gap-x-3 border-b border-line bg-stone-50 px-4 py-2 text-xs font-medium text-muted md:grid">
                <span>Valore unico</span><span>Come si scrive (separati da virgola)</span><span />
              </div>
              <ul className="divide-y divide-line">
                {visibili.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted">Nessun valore corrisponde.</li>}
                {visibili.map(r => (
                  <li key={r.k} className="grid items-center gap-x-3 gap-y-1 px-4 py-2.5 md:grid-cols-[14rem_minmax(0,1fr)_2rem]">
                    <input className="input !py-1 font-semibold" placeholder="es. NERO OPACO" aria-label="Valore unico" disabled={!puoModificare}
                      value={r.valore} onChange={e => modifica(r.k, { valore: maiuscolo(e.target.value) })} />
                    <input className="input !py-1" placeholder="es. NERO DS 1250, BLACK MATT" aria-label="Come si scrive" disabled={!puoModificare}
                      value={r.alias} onChange={e => modifica(r.k, { alias: maiuscolo(e.target.value) })} />
                    {puoModificare && <button type="button" className="px-1 text-muted hover:text-danger" aria-label="Togli il valore" onClick={() => { setRighe(rs => rs && rs.filter(x => x.k !== r.k)); setMsg(''); }}>×</button>}
                  </li>
                ))}
              </ul>
              {puoModificare && (
                <div className="border-t border-line px-4 py-3">
                  <button type="button" className="text-xs font-semibold text-accent-ink hover:underline" onClick={() => { setCerca(''); nuova(gruppo); }}>+ valore</button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
