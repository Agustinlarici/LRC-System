'use client';

import { usePercorso } from '@/lib/ordini-percorso';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { inviaFile, scaricaFile } from '@/lib/ferrari';
import { Errore, } from '@/components/ferrari/Comuni';
import { ImpostazioniCartella } from '@/components/ferrari/ImpostazioniCartella';
import { ImpostazioniSigle, type ConfigSigle } from '@/components/ferrari/ImpostazioniSigle';
import { ImpostazioniIa } from '@/components/ferrari/ImpostazioniIa';
import { ImpostazioniModelli } from '@/components/ferrari/ImpostazioniModelli';
import { ComponentiGestione } from '@/components/ferrari/ComponentiGestione';
import { CategorieGestione } from '@/components/ferrari/CategorieGestione';
import { PageHeader } from '@/components/ui/PageHeader';
import { Tabs } from '@/components/ui/Tabs';
import { useConfirmDialog } from '@/components/ui/PromptDialog';

type Scheda = 'sigle' | 'modelli' | 'componenti' | 'categorie' | 'cartella' | 'avanzate';
const SCHEDE: { id: Scheda; label: string }[] = [
  { id: 'sigle', label: 'Sigle' }, { id: 'modelli', label: 'Modelli' }, { id: 'componenti', label: 'Componenti' }, { id: 'categorie', label: 'Categorie' }, { id: 'cartella', label: 'Cartella Excel' }, { id: 'avanzate', label: 'Avanzate' },
];
interface Proposta { modello: string; codice: string; va: boolean; sub: boolean; alias: string | null; nome: string | null; conflitto: boolean; da: string | null }
interface Contatori { da_decidere: Record<string, number>; proposte_sigle: Proposta[]; gestione_modelli: { nuovi: unknown[] }; descrizioni_da_confermare?: number }

const scheda = (h: string): Scheda => (SCHEDE.find(s => s.id === h.replace('#', ''))?.id ?? 'sigle');

export default function ImpostazioniPage() {
  const perc = usePercorso();
  const { canManage } = useAuth();
  const puoGestire = canManage('ferrari_schede');
  const [tab, setTab] = useState<Scheda>('sigle');
  const [cont, setCont] = useState<Contatori | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const zipRef = useRef<HTMLInputElement>(null);
  const { confirm, dialog } = useConfirmDialog();

  const contatori = useCallback(async () => {
    try { setCont(await api.get<Contatori>('/api/ferrari/impostazioni/sigle')); } catch { /* i badge sono un di piu' */ }
  }, []);

  useEffect(() => {
    setTab(scheda(location.hash));
    const h = () => setTab(scheda(location.hash));
    window.addEventListener('hashchange', h);
    contatori();
    return () => window.removeEventListener('hashchange', h);
  }, [contatori]);

  const apri = (t: Scheda) => { setTab(t); history.replaceState(null, '', `#${t}`); };
  const daDecidere = Object.values(cont?.da_decidere ?? {}).reduce((a, b) => a + b, 0);
  const proposte = cont?.proposte_sigle ?? [];
  const modelliNuovi = cont?.gestione_modelli.nuovi.length ?? 0;

  async function risolvi(azione: string, p?: Proposta) {
    if (azione.endsWith('-tutte') && !(await confirm({ title: `${azione.startsWith('accetta') ? 'Accettare' : 'Rifiutare'} tutte le modifiche della PC IA?`, danger: !azione.startsWith('accetta') }))) return;
    try {
      await api.post('/api/ferrari/proposte', { azione, modello: p?.modello, codice: p?.codice });
      await contatori();
    } catch (e) {
      setErrore((e as Error).message);
    }
  }

  async function importa(f: File | undefined) {
    if (!f) return;
    try {
      const r = await inviaFile<{ nuove: number; conflitti: number; uguali: number; dettagli: number }>('/api/ferrari/sigle/importa', 'file', [f]);
      setMsg(`Dalla PC IA: ${r.nuove} sigle nuove, ${r.conflitti} in conflitto, ${r.uguali} già uguali · ${r.dettagli} riassunti`);
      await contatori();
    } catch (e) {
      setErrore((e as Error).message);
    } finally {
      if (zipRef.current) zipRef.current.value = '';
    }
  }

  return (
    <div>
      <PageHeader
        back={{ label: perc.casa, href: perc.a('/ferrari') }}
        title="Impostazioni schede"
        description="Cartella degli Excel, sigle, modelli, componenti e categorie."
      />
      <Errore messaggio={errore} />

      <Tabs
        tabs={SCHEDE.map(x => x.id)}
        value={tab}
        onChange={apri}
        labels={Object.fromEntries(SCHEDE.map(x => [x.id, x.label]))}
        badges={{ sigle: daDecidere + (cont?.descrizioni_da_confermare ?? 0), modelli: modelliNuovi, avanzate: proposte.length }}
      />

      {!puoGestire ? (
        <p className="rounded-card border border-line bg-white px-4 py-6 text-sm text-muted">Non hai il permesso di modificare le impostazioni delle schede.</p>
      ) : (
        <>
          {tab === 'sigle' && <ImpostazioniSigle onCambia={(c: ConfigSigle) => setCont(c as unknown as Contatori)} />}
          {tab === 'modelli' && <ImpostazioniModelli onCambia={contatori} />}
          {tab === 'componenti' && <ComponentiGestione />}
          {tab === 'categorie' && <CategorieGestione />}
          {tab === 'cartella' && <ImpostazioniCartella />}
          {tab === 'avanzate' && (
            <div className="space-y-4">
              <ImpostazioniIa />

              <div className="rounded-card border border-line bg-white p-5">
                <h2 className="mb-1 text-sm font-semibold text-ink-700">Altre pagine</h2>
                <p className="mb-3 text-xs text-muted">Non servono nell&apos;uso di ogni giorno.</p>
                <div className="flex flex-wrap gap-2">
                  {[['/ferrari/schede', 'Revisione'], ['/ferrari/consulta', 'Consulta'], ['/ferrari/conoscenza', 'Conoscenza'], ['/ferrari/scambio', 'Scambio con la IA']].map(([h, l]) => (
                    <Link key={h} href={perc.a(h!)} className="btn-secondary">{l}</Link>
                  ))}
                </div>
              </div>

              <div className="rounded-card border border-line bg-white p-5">
                <h2 className="mb-1 text-sm font-semibold text-ink-700">Scambio manuale con la PC IA (pacchetti zip)</h2>
                <p className="mb-3 text-xs text-muted">Il vecchio scambio a file, senza collegamento diretto. Non serve se usi l'analisi con la PC IA qui sopra.</p>
                <input ref={zipRef} type="file" accept=".zip" className="hidden" onChange={e => importa(e.target.files?.[0])} />
                <div className="flex flex-wrap items-center gap-2">
                  <button className="btn-secondary" onClick={() => scaricaFile('/api/ferrari/sigle/esporta', { nome: 'FERRARI_sigle_vm.zip' }).catch(e => setErrore((e as Error).message))}>Invia sigle alla PC IA</button>
                  <button className="btn-secondary" onClick={() => zipRef.current?.click()}>Carica file dalla PC IA</button>
                  {msg && <span className="text-xs text-muted">{msg}</span>}
                </div>
                {proposte.length > 0 && (
                  <div className="mt-4 rounded-card border border-accent/40 bg-accent-soft px-4 py-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <b>Dalla PC IA: {proposte.length} modifiche</b>
                      <button className="btn-primary !py-0.5 text-xs" onClick={() => risolvi('accetta-tutte')}>Accetta tutte</button>
                      <button className="btn-secondary !py-0.5 text-xs" onClick={() => risolvi('rifiuta-tutte')}>Rifiuta tutte</button>
                    </div>
                    <table className="mt-2 w-full"><tbody>
                      {proposte.map(p => (
                        <tr key={`${p.modello}/${p.codice}`} className="border-t border-accent/40">
                          <td className="py-1 pr-3 font-semibold">{p.modello === '*' ? 'tutti i modelli' : p.modello}</td>
                          <td className="py-1 pr-3"><b>{p.codice}</b> <span className="text-muted">{p.nome}</span>{p.sub && <span className="ml-2 rounded bg-stone-100 px-1.5 text-xs">sotto-sigla</span>}{p.alias && <span className="ml-2 rounded bg-stone-100 px-1.5 text-xs">= {p.alias}</span>}</td>
                          <td className="py-1 pr-3">{p.va ? (p.sub ? 'va dentro la voce' : 'va in tabella') : 'non va'}{p.conflitto && <span className="ml-2 rounded bg-warning-soft px-1.5 text-xs text-warning">tu: il contrario</span>}</td>
                          <td className="py-1 text-right whitespace-nowrap">
                            <button className="btn-primary !py-0.5 text-xs mr-1" onClick={() => risolvi('accetta', p)}>Accetta</button>
                            <button className="btn-secondary !py-0.5 text-xs" onClick={() => risolvi('rifiuta', p)}>Rifiuta</button>
                          </td>
                        </tr>
                      ))}
                    </tbody></table>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
      {dialog}
    </div>
  );
}
