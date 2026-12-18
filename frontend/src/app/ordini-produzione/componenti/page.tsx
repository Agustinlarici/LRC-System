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

const TONO: Record<Origine, Tone> = { 'scheda+nota': 'success', 'solo scheda': 'neutral', 'solo nota': 'warning', 'non coincide': 'danger', default: 'info' };

// «Ordini produzione» → Componenti: per commessa, i pezzi (Spoiler, Paraurti…) con cio' che hanno. Ogni voce dice da dove viene:
// scheda + nota (coincidono), solo scheda, solo nota (la scheda non lo dice), non coincide (da controllare).
function Contenuto() {
  const puoGestire = useAuth().canManage('ferrari_schede');
  const cerca = useSearchParams();
  const [q, setQ] = useState(cerca.get('commessa') ?? '');
  const [solo, setSolo] = useState(false);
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
    .filter(({ k }) => !solo || k.voci.some(v => v.origine === 'non coincide' || v.origine === 'solo nota'));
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
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={solo} onChange={e => setSolo(e.target.checked)} /> Solo con attenzione</label>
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
                          {v.origine === 'non coincide' && <span className="text-xs text-muted">(nota: {v.nota.join(' + ') || '—'})</span>}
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
