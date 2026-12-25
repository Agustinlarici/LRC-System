'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { commesseApi, type TabellaCommesse } from '@/lib/ordini-produzione';
import { DECIDIBILI, ETICHETTA_ORIGINE, regoleApi, type ComponentiCommessa, type Origine, type VoceComponente } from '@/lib/ordini-regole';
import { Errore } from '@/components/ferrari/Comuni';
import { SigleIaIgnorate } from '@/components/ordini-produzione/SigleIaIgnorate';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusBadge, type Tone } from '@/components/ui/StatusBadge';
import { FilterBar } from '@/components/ui/FilterBar';

const TONO: Record<Origine, Tone> = { 'scheda+nota': 'success', 'piu info scheda': 'brand', 'solo scheda': 'neutral', 'manca in nota': 'warning', 'solo nota': 'warning', 'non coincide': 'danger', default: 'info' };

// «Ordini produzione» → Componenti: per commessa, i pezzi (Spoiler, Paraurti…) con cio' che hanno. Ogni voce dice da dove viene:
// scheda + nota (coincidono), più info in scheda (stessa sigla, la scheda dice di più, es. il colore), solo scheda (la nota non si può confrontare), manca nella nota (la scheda lo dice e la nota no), solo nota (la scheda non lo dice), non coincide (da controllare).

/** Filtro per stato: «controllare» = non coincide + solo nota + manca nella nota (il vecchio «Solo con attenzione»). Le voci su cui una persona ha deciso si vedono solo in «Decise» (e in «Tutti»). */
const FILTRI: { v: string; l: string; ok: (x: VoceComponente) => boolean }[] = [
  { v: 'tutti', l: 'Tutti gli stati', ok: () => true },
  { v: 'controllare', l: 'Da controllare', ok: x => !x.decisione && (x.origine === 'non coincide' || x.origine === 'solo nota' || x.origine === 'manca in nota') },
  { v: 'non coincide', l: ETICHETTA_ORIGINE['non coincide'], ok: x => !x.decisione && x.origine === 'non coincide' },
  { v: 'solo nota', l: ETICHETTA_ORIGINE['solo nota'], ok: x => !x.decisione && x.origine === 'solo nota' },
  { v: 'manca in nota', l: ETICHETTA_ORIGINE['manca in nota'], ok: x => !x.decisione && x.origine === 'manca in nota' },
  { v: 'piu info scheda', l: ETICHETTA_ORIGINE['piu info scheda'], ok: x => !x.decisione && x.origine === 'piu info scheda' },
  { v: 'solo scheda', l: ETICHETTA_ORIGINE['solo scheda'], ok: x => x.origine === 'solo scheda' },
  { v: 'scheda+nota', l: ETICHETTA_ORIGINE['scheda+nota'], ok: x => x.origine === 'scheda+nota' },
  { v: 'default', l: ETICHETTA_ORIGINE.default, ok: x => x.origine === 'default' },
  { v: 'deciso', l: 'Decise da una persona', ok: x => !!x.decisione },
];
function Contenuto() {
  const puoGestire = useAuth().canManage('ferrari_schede');
  const cerca = useSearchParams();
  const [q, setQ] = useState(cerca.get('commessa') ?? '');
  const [filtro, setFiltro] = useState('tutti');
  const [modello, setModello] = useState('');
  const [modelli, setModelli] = useState<TabellaCommesse['modelli']>([]);
  const [dati, setDati] = useState<ComponentiCommessa[] | null>(null);
  const [errore, setErrore] = useState<string | null>(null);

  const carica = useCallback(async (mod: string, testo: string) => {
    try {
      const t = await commesseApi.tabella(mod, testo);
      setModelli(t.modelli); setModello(t.modello);
      setDati(await regoleApi.componenti(t.righe.slice(0, 100).map(r => r.commessa)));
      setErrore(null);
    } catch (e) { setErrore((e as Error).message); }
  }, []);
  useEffect(() => {
    const id = setTimeout(() => { void carica(modello, q.trim()); }, 250);
    return () => clearTimeout(id);
  }, [modello, q, carica]);

  const [occupato, setOccupato] = useState(false);
  async function esegui(azione: () => Promise<unknown>) {
    setOccupato(true);
    try { await azione(); setErrore(null); await carica(modello, q.trim()); } catch (e) { setErrore((e as Error).message); }
    setOccupato(false);
  }
  const decidi = (commessa: string, componente: string, v: VoceComponente, scelta: 'scheda' | 'nota') =>
    esegui(() => regoleApi.decidi({ commessa, componente, etichetta: v.etichetta, scheda: v.scheda, nota: v.nota, scelta }));

  const righe = (dati ?? []).flatMap(c => c.componenti.map(k => ({ c, k })))
    .filter(({ k }) => k.voci.some(v => (FILTRI.find(f => f.v === filtro) ?? FILTRI[0]!).ok(v)));
  const th = 'bg-stone-50 px-3 py-2 text-left text-xs font-semibold text-muted';

  return (
    <div>
      <PageHeader title="Componenti" description="Cosa ha ogni commessa, da scheda e nota ordine" />
      <Errore messaggio={errore} />
      <OrdiniNav />
      <SigleIaIgnorate puoGestire={puoGestire} onCambia={() => void carica(modello, q.trim())} />
      <div className="card !p-0">
      <FilterBar className="border-b border-line">
        {modelli.length > 0 && (
          <select className="input" aria-label="Modello" value={modello} onChange={e => setModello(e.target.value)}>
            {modelli.map(x => <option key={x.modello} value={x.modello}>{x.modello} ({x.schede})</option>)}
          </select>
        )}
        <input className="input" placeholder="Commessa…" value={q} onChange={e => setQ(e.target.value)} />
        <select className="input" value={filtro} onChange={e => setFiltro(e.target.value)} aria-label="Filtra per stato">
          {FILTRI.map(f => <option key={f.v} value={f.v}>{f.l}</option>)}
        </select>
        <span className="self-center text-sm text-muted">{righe.length} componenti</span>
      </FilterBar>
      {!dati || righe.length === 0 ? (
        <div><EmptyState title={dati ? 'Nessun componente' : 'Carico…'} hint={dati ? 'Servono schede caricate, componenti approvati nel Catalogo e regole assegnate ai componenti (pagina Regole).' : undefined} /></div>
      ) : (
        <div className="overflow-x-auto rounded-b-card">
          <table className="w-full text-sm">
            <thead><tr><th className={th}>Commessa</th><th className={th}>Componente</th><th className={th}>Codice</th><th className={th}>Cosa ha</th></tr></thead>
            <tbody>
              {righe.map(({ c, k }) => (
                <tr key={`${c.commessa}|${k.componente}`} className="border-t border-line align-top">
                  <td className="whitespace-nowrap px-3 py-2 font-bold">{c.commessa}</td>
                  <td className="px-3 py-2 font-medium">{k.componente}</td>
                  <td className="px-3 py-2 text-muted">{k.codici.join(', ') || '—'}</td>
                  <td className="px-3 py-2">
                    <ul className="space-y-1">
                      {k.voci.map((v, i) => (
                        <li key={i} className="flex flex-wrap items-center gap-2">
                          <span className="text-muted">{v.etichetta}:</span>
                          {v.decisione ? (
                            <>
                              <span className="font-medium">{(v.decisione.scelta === 'scheda' ? v.scheda : v.nota).join(' + ') || '—'}</span>
                              <span title={`Deciso da ${v.decisione.da} il ${new Date(v.decisione.at).toLocaleString('it-IT')}`}><StatusBadge tone="success">deciso: {v.decisione.scelta}</StatusBadge></span>
                              <span className="text-xs text-muted">(letto: scheda {v.scheda.join(' + ') || '—'} · nota {v.nota.join(' + ') || '—'})</span>
                              {puoGestire && <button className="text-xs text-muted hover:text-danger" disabled={occupato} onClick={() => void esegui(() => regoleApi.annullaDecisione(v.decisione!.id))}>Annulla</button>}
                            </>
                          ) : (
                            <>
                              <span className="font-medium">{(v.origine === 'solo nota' || v.origine === 'default' ? v.nota : v.scheda).join(' + ')}</span>
                              {(v.origine === 'non coincide' || v.origine === 'piu info scheda') && <span className="text-xs text-muted">(nota: {v.nota.join(' + ') || '—'})</span>}
                              <StatusBadge tone={TONO[v.origine]}>{ETICHETTA_ORIGINE[v.origine]}</StatusBadge>
                              {puoGestire && DECIDIBILI.includes(v.origine) && (
                                <span className="text-xs">
                                  <button className="text-accent hover:underline" disabled={occupato} title="Vale quello che dice la scheda" onClick={() => void decidi(c.commessa, k.componente, v, 'scheda')}>Vale la scheda</button>
                                  {v.origine !== 'manca in nota' && (
                                    <>
                                      <span className="px-1 text-muted">·</span>
                                      <button className="text-accent hover:underline" disabled={occupato} title="Vale quello che dice la nota ordine" onClick={() => void decidi(c.commessa, k.componente, v, 'nota')}>Vale la nota</button>
                                    </>
                                  )}
                                </span>
                              )}
                            </>
                          )}
                          {v.ia && v.ia.length > 0 && <span title={v.ia.join(' · ')}><StatusBadge tone="warning">IA ≠ lettura</StatusBadge></span>}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </div>
    </div>
  );
}

export default function ComponentiPage() {
  return <Suspense fallback={null}><Contenuto /></Suspense>;
}
