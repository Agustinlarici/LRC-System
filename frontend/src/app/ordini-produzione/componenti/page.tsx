'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { commesseApi, type TabellaCommesse } from '@/lib/ordini-produzione';
import { ETICHETTA_ORIGINE, regoleApi, type ComponentiCommessa, type Origine } from '@/lib/ordini-regole';
import { Errore } from '@/components/ferrari/Comuni';
import { SigleIaIgnorate } from '@/components/ordini-produzione/SigleIaIgnorate';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusBadge, type Tone } from '@/components/ui/StatusBadge';

const TONO: Record<Origine, Tone> = { 'scheda+nota': 'success', 'piu info scheda': 'brand', 'solo scheda': 'neutral', 'solo nota': 'warning', 'non coincide': 'danger', default: 'info' };

// «Ordini produzione» → Componenti: per commessa, i pezzi (Spoiler, Paraurti…) con cio' che hanno. Ogni voce dice da dove viene:
// scheda + nota (coincidono), più info in scheda (stessa sigla, la scheda dice di più, es. il colore), solo scheda, solo nota (la scheda non lo dice), non coincide (da controllare).

/** Filtro per stato: «controllare» = non coincide + solo nota (il vecchio «Solo con attenzione»). */
const FILTRI: { v: string; l: string; ok: (o: Origine) => boolean }[] = [
  { v: 'tutti', l: 'Tutti gli stati', ok: () => true },
  { v: 'controllare', l: 'Da controllare (non coincide + solo nota)', ok: o => o === 'non coincide' || o === 'solo nota' },
  { v: 'non coincide', l: ETICHETTA_ORIGINE['non coincide'], ok: o => o === 'non coincide' },
  { v: 'solo nota', l: ETICHETTA_ORIGINE['solo nota'], ok: o => o === 'solo nota' },
  { v: 'piu info scheda', l: ETICHETTA_ORIGINE['piu info scheda'], ok: o => o === 'piu info scheda' },
  { v: 'solo scheda', l: ETICHETTA_ORIGINE['solo scheda'], ok: o => o === 'solo scheda' },
  { v: 'scheda+nota', l: ETICHETTA_ORIGINE['scheda+nota'], ok: o => o === 'scheda+nota' },
  { v: 'default', l: ETICHETTA_ORIGINE.default, ok: o => o === 'default' },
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

  const righe = (dati ?? []).flatMap(c => c.componenti.map(k => ({ c, k })))
    .filter(({ k }) => k.voci.some(v => (FILTRI.find(f => f.v === filtro) ?? FILTRI[0]!).ok(v.origine)));
  const th = 'bg-stone-50 px-3 py-2 text-left text-xs font-semibold text-muted';

  return (
    <div>
      <PageHeader title="Ordini produzione" description="Componenti di ogni commessa, da scheda e nota ordine" />
      <Errore messaggio={errore} />
      <OrdiniNav />
      <div className="d-print-none mb-4 flex flex-wrap items-center gap-3">
        {modelli.length > 0 && (
          <select className="input !w-auto" value={modello} onChange={e => setModello(e.target.value)}>
            {modelli.map(x => <option key={x.modello} value={x.modello}>{x.modello} ({x.schede})</option>)}
          </select>
        )}
        <input className="input !w-48" placeholder="Commessa…" value={q} onChange={e => setQ(e.target.value)} />
        <select className="input !w-auto" value={filtro} onChange={e => setFiltro(e.target.value)} aria-label="Filtra per stato">
          {FILTRI.map(f => <option key={f.v} value={f.v}>{f.l}</option>)}
        </select>
        <span className="text-sm text-muted">{righe.length} componenti</span>
      </div>
      <SigleIaIgnorate puoGestire={puoGestire} onCambia={() => void carica(modello, q.trim())} />
      {!dati || righe.length === 0 ? (
        <div className="card"><EmptyState title={dati ? 'Nessun componente' : 'Carico…'} hint={dati ? 'Servono schede caricate, componenti approvati nel Catalogo e regole assegnate ai componenti (pagina Regole).' : undefined} /></div>
      ) : (
        <div className="card overflow-x-auto !p-0">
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
                          <span className="font-medium">{(v.origine === 'solo nota' || v.origine === 'default' ? v.nota : v.scheda).join(' + ')}</span>
                          {(v.origine === 'non coincide' || v.origine === 'piu info scheda') && <span className="text-xs text-muted">(nota: {v.nota.join(' + ') || '—'})</span>}
                          <StatusBadge tone={TONO[v.origine]}>{ETICHETTA_ORIGINE[v.origine]}</StatusBadge>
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
  );
}

export default function ComponentiPage() {
  return <Suspense fallback={null}><Contenuto /></Suspense>;
}
