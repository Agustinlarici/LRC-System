'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { iaApi, leggiRiprova, STATI_IN_CORSO, type SchedaIa, type StatoIa } from '@/lib/ferrari-ia';
import type { StatoCartella } from '@/components/ferrari/InfoCartella';
import { inviaFile } from '@/lib/ferrari';
import Link from 'next/link';
import { commesseApi, type TabellaCommesse } from '@/lib/ordini-produzione';
import { regoleApi, type ComponentiCommessa } from '@/lib/ordini-regole';
import { Cella, Errore } from '@/components/ferrari/Comuni';
import { usePromptDialog } from '@/components/ui/PromptDialog';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { BadgeConfrontoIa, ConfrontoIaDialog, corrispondeFiltroIa, FILTRI_IA, type FiltroIa } from '@/components/ordini-produzione/ConfrontoIa';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { SigleDaConfermare } from '@/components/ordini-produzione/SigleDaConfermare';

// «Ordini produzione» → Commesse: una riga per scheda gia' letta, una colonna per sigla. Le schede si caricano qui (stesso caricamento
// di «Programma produzione (schede)», che le legge anche dalla cartella). «Stato»: senza ordini «Solo scheda»; con gli ordini, il confronto
// scheda ↔ nota fatto dalle regole (OK / attenzione).
export default function CommessePage() {
  const { canManage } = useAuth();
  const puoCaricare = canManage('ferrari_schede');
  const [modello, setModello] = useState('');
  const [q, setQ] = useState('');
  const [filtroIa, setFiltroIa] = useState<FiltroIa>('');
  const [filtroNota, setFiltroNota] = useState('');   // stato nota ordine: '' = tutti
  const [t, setT] = useState<TabellaCommesse | null>(null);
  const [stati, setStati] = useState<Record<string, ComponentiCommessa>>({});
  const { ask, dialog } = usePromptDialog();
  const [errore, setErrore] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [occupato, setOccupato] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [ia, setIa] = useState<StatoIa | null>(null);
  const [schedeIa, setSchedeIa] = useState<Record<string, SchedaIa>>({});   // ultima lettura IA per commessa
  const [confronto, setConfronto] = useState<{ commessa: string; jobId: string } | null>(null);
  const [cartella, setCartella] = useState<StatoCartella | null>(null);
  const [riprova, setRiprova] = useState(false);              // modalita' prova (Impostazioni, Avanzate): un file gia' caricato si rimanda alla IA
  const [trascina, setTrascina] = useState(false);
  const trascinando = useRef(0);

  const carica = useCallback(async (mod: string, testo: string) => {
    try {
      const r = await commesseApi.tabella(mod, testo);
      setT(r); setModello(r.modello); setErrore(null);
      const c = await regoleApi.componenti(r.righe.map(x => x.commessa));
      setStati(Object.fromEntries(c.map(x => [x.commessa, x])));
    } catch (e) { setErrore((e as Error).message); }
  }, []);

  async function elimina(id: number, commessa: string) {
    const conferma = await ask({ title: 'Elimina la scheda', message: `Elimini per sempre la scheda della commessa ${commessa}? Sparisce anche da «Programma produzione (schede)» e non si può annullare. Per confermare scrivi il numero della commessa.`, label: 'Numero commessa', confirmLabel: 'Elimina' });
    if (typeof conferma !== 'string') return;
    if (conferma.trim() !== commessa) { setErrore('Il numero scritto non coincide con la commessa: scheda non eliminata'); return; }
    try { await commesseApi.elimina(id); setErrore(null); await carica(modello, q.trim()); } catch (e) { setErrore((e as Error).message); }
  }

  useEffect(() => {
    const id = setTimeout(() => { void carica(modello, q.trim()); }, 200);
    return () => clearTimeout(id);
  }, [modello, q, carica]);

  useEffect(() => { setRiprova(leggiRiprova()); }, []);
  const caricaCartella = useCallback(async () => {
    try { setCartella(await api.get<StatoCartella>('/api/ferrari/cartella')); } catch { /* la cartella e' un di piu' */ }
  }, []);
  useEffect(() => { void caricaCartella(); }, [caricaCartella]);
  // stato dell'analisi IA (pallino e contatore): si aggiorna ogni 10 secondi
  useEffect(() => {
    const leggi = () => {
      iaApi.stato().then(setIa).catch(() => {});
      // elenco ordinato dalla piu' recente: per ogni commessa vale la prima scheda. Senza permesso sul modulo schede resta vuoto (colonna con trattini).
      iaApi.schede(200).then(l => {
        const m: Record<string, SchedaIa> = {};
        for (const s of l) if (s.commessa && !m[s.commessa]) m[s.commessa] = s;
        setSchedeIa(m);
      }).catch(() => {});
    };
    leggi();
    const t = setInterval(leggi, 10_000);
    return () => clearInterval(t);
  }, []);
  // mentre la cartella viene letta si controlla lo stato; a fine lettura la tabella si aggiorna da sola
  const inCorso = !!cartella?.in_corso;
  useEffect(() => {
    if (!inCorso) return;
    const t = setInterval(() => { void caricaCartella(); }, 2000);
    return () => clearInterval(t);
  }, [inCorso, caricaCartella]);
  const ultimaLettura = cartella?.letture[0]?.id;
  useEffect(() => { if (ultimaLettura) void carica(modello, q.trim()); }, [ultimaLettura]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stesso caricamento di «Programma produzione (schede)»: stessa rotta, quindi stessa analisi con IA, stesse sigle ereditate, stessi controlli.
  async function carico(files: File[]) {
    if (!files.length) return;
    setOccupato(true); setMsg(''); setErrore(null);
    try {
      const prova = leggiRiprova();                          // si rilegge al momento: la casella e' in un'altra pagina
      const r = await inviaFile<{ risultati: { filename: string; stato?: string; duplicato?: boolean; motivo?: string; errore?: string; riprova?: string }[] }>(
        `/api/ferrari/files${prova ? '?riprova=1' : ''}`, 'files', files);
      const giaCaricata = (x: { riprova?: string }) => x.riprova === 'accodata' ? 'già caricata, rimandata alla IA'
        : x.riprova === 'gia_in_corso' ? 'già caricata, analisi IA già in corso'
        : x.riprova === 'ia_spenta' ? 'già caricata (IA spenta: niente da rimandare)'
        : x.riprova === 'non_analizzabile' ? 'già caricata (versione sostituita: non si analizza)'
        : 'già caricata';
      setMsg(r.risultati.map(x => x.errore ? `${x.filename}: ${x.errore}` : x.stato === 'QUARANTENA' ? `${x.filename}: non è una scheda (${x.motivo})`
        : x.duplicato ? `${x.filename}: ${giaCaricata(x)}` : `${x.filename}: caricata`).join(' · '));
      await carica(modello, q.trim());
    } catch (e) { setErrore((e as Error).message); } finally { setOccupato(false); if (file.current) file.current.value = ''; }
  }

  async function leggiCartella() {
    try { await api.post('/api/ferrari/cartella/leggi', {}); setErrore(null); await caricaCartella(); } catch (e) { setErrore((e as Error).message); }
  }

  // Un file lasciato per sbaglio fuori dall'area della pagina non deve farsi aprire dal browser
  useEffect(() => {
    if (!puoCaricare) return;
    const blocca = (e: DragEvent) => { if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault(); };
    window.addEventListener('dragover', blocca);
    window.addEventListener('drop', blocca);
    return () => { window.removeEventListener('dragover', blocca); window.removeEventListener('drop', blocca); };
  }, [puoCaricare]);
  const haFile = (e: React.DragEvent) => puoCaricare && Array.from(e.dataTransfer?.types ?? []).includes('Files');
  function rilascia(e: React.DragEvent) {
    if (!haFile(e)) return;
    e.preventDefault();
    trascinando.current = 0;
    setTrascina(false);
    if (occupato) return;
    const tutti = Array.from(e.dataTransfer.files);
    const excel = tutti.filter(f => /\.(xls|xlsx)$/i.test(f.name));
    if (excel.length === 0) { setErrore('Trascina file Excel (.xls o .xlsx)'); return; }
    setErrore(null);
    if (excel.length < tutti.length) setMsg(`${tutti.length - excel.length} file ignorati: non sono Excel`);
    void carico(excel);
  }
  const inElaborazione = ia ? Object.entries(ia.contatori).filter(([k]) => STATI_IN_CORSO.includes(k)).reduce((a, [, n]) => a + n, 0) : 0;

  const tutte = t?.righe ?? [];
  // il confronto VM/IA conta solo le sigle che hanno una regola (gli avvisi della IA sono informazione e non contano)
  const iaDi = (r: { commessa: string; ia_diff?: number }): SchedaIa | undefined => {
    const x = schedeIa[r.commessa];
    return x?.stato === 'fatto' && x.esito ? { ...x, esito: r.ia_diff ? 'discrepanze' : 'uguale', n_avvisi: 0 } : x;
  };
  const righe = tutte.filter(r => corrispondeFiltroIa(iaDi(r), filtroIa) && (!filtroNota || (stati[r.commessa]?.stato ?? 'solo_scheda') === filtroNota));
  const termini = t?.termini ?? [];
  const th = 'whitespace-nowrap bg-stone-50 px-3 py-2 text-left text-xs font-semibold text-muted';
  const td = 'whitespace-nowrap px-3 py-2 align-top';

  return (
    <div
      onDragEnter={e => { if (haFile(e)) { e.preventDefault(); trascinando.current++; setTrascina(true); } }}
      onDragOver={e => { if (haFile(e)) e.preventDefault(); }}
      onDragLeave={e => { if (haFile(e) && --trascinando.current <= 0) { trascinando.current = 0; setTrascina(false); } }}
      onDrop={rilascia}
    >
      {trascina && (
        <div className="d-print-none pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-white/80 p-6" role="status" aria-live="polite">
          <div className="rounded-card border-2 border-dashed border-accent bg-white px-10 py-8 text-center shadow-float">
            <p className="text-base font-semibold text-ink">Rilascia i file Excel per caricarli</p>
            <p className="mt-1 text-sm text-muted">.xls o .xlsx{riprova ? ' · i file già caricati vengono rimandati alla IA' : ''}</p>
          </div>
        </div>
      )}
      <PageHeader
        title="Commesse"
        description="Schede lette e stato degli ordini"
        actions={(
          <>
            <Link href="/ferrari/elaborazione" className="btn-secondary" title={ia ? (ia.config.attiva ? (ia.connessione.stato === 'non_raggiungibile' ? 'PC IA non raggiungibile' : 'Analisi con IA accesa') : 'Analisi con IA spenta') : undefined}>
              <span className={`mr-2 inline-block h-2 w-2 rounded-full ${!ia || !ia.config.attiva ? 'bg-stone-300' : ia.connessione.stato === 'non_raggiungibile' ? 'bg-amber-500' : 'bg-green-600'}`} aria-hidden />
              Elaborazione
              {inElaborazione > 0 && <span className="ml-2 rounded-full bg-accent px-1.5 text-[11px] font-bold leading-4 text-white">{inElaborazione}</span>}
            </Link>
            {puoCaricare && <Link href="/ferrari/impostazioni" className="btn-secondary" title="Sigle da decidere, revisione e modifiche dalla PC IA (finché i due sistemi convivono)">Revisione e impostazioni</Link>}
            {puoCaricare && cartella?.config.percorso && (
              <button className="btn-secondary" disabled={inCorso} title={`Legge ${cartella.config.percorso}`} onClick={() => void leggiCartella()}>{inCorso ? 'Lettura cartella…' : 'Leggi cartella'}</button>
            )}
            {puoCaricare && (
              <>
                <input ref={file} type="file" multiple accept=".xls,.xlsx" className="hidden" onChange={e => void carico(Array.from(e.target.files ?? []))} />
                <button className="btn-primary" disabled={occupato} onClick={() => file.current?.click()}>{occupato ? 'Carico…' : 'Carica schede Excel'}</button>
              </>
            )}
          </>
        )}
      />
      <Errore messaggio={errore} />
      <OrdiniNav />
      {msg && <div className="mb-4 rounded-ctl border border-line bg-white px-4 py-2 text-sm">{msg}</div>}

      {t && <SigleDaConfermare voci={t.daConfermare ?? []} puoGestire={puoCaricare} onCambia={() => void carica(modello, q.trim())} />}

      {t && t.modelli.length > 0 && (
        <div className="card d-print-none mb-4 flex flex-wrap items-center gap-2 !py-3">
          <select className="input !w-auto" value={modello} onChange={e => setModello(e.target.value)}>
            {t.modelli.map(x => <option key={x.modello} value={x.modello}>{x.modello} ({x.schede})</option>)}
          </select>
          <input className="input !w-48" placeholder="Commessa…" value={q} onChange={e => setQ(e.target.value)} />
          <select className="input !w-auto" value={filtroIa} onChange={e => setFiltroIa(e.target.value as FiltroIa)} aria-label="Filtro IA vs VM">
            {FILTRI_IA.map(f => <option key={f.v} value={f.v}>{f.l}</option>)}
          </select>
          <select className="input !w-auto" value={filtroNota} onChange={e => setFiltroNota(e.target.value)} aria-label="Filtro nota ordine">
            <option value="">Nota ordine: tutte</option><option value="attenzione">Attenzione</option><option value="ok">OK</option>
            <option value="ordini_arrivati">Ordini arrivati</option><option value="solo_scheda">Solo scheda</option>
          </select>
          <span className="text-sm text-muted">{righe.length === tutte.length ? `${righe.length} commesse` : `${righe.length} di ${tutte.length} commesse`}</span>
        </div>
      )}

      {!t || tutte.length === 0 ? (
        <div className="card">
          <EmptyState
            title={t ? 'Nessuna scheda' : 'Carico…'}
            hint={t ? (puoCaricare ? 'Carica una o più schede Excel con il pulsante in alto: il programma le legge da solo (le stesse di «Programma produzione (schede)»).' : 'Non ci sono ancora schede.') : undefined}
          />
        </div>
      ) : (
        <div className="card overflow-x-auto !p-0">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={`${th} sticky left-0 z-10`}>Commessa</th>
                <th className={th}>Stato</th>
                <th className={th} title="Differenze tra la lettura della VM e quella della IA">IA vs VM</th>
                {termini.map(c => <th key={c} className={th}>{c}</th>)}
                {puoCaricare && <th className={th} />}
              </tr>
            </thead>
            <tbody>
              {righe.length === 0 && <tr><td colSpan={termini.length + (puoCaricare ? 4 : 3)} className={`${td} text-center text-muted`}>Nessuna commessa con questi filtri</td></tr>}
              {righe.map(r => {
                const st = stati[r.commessa];
                return (
                  <tr key={r.id} className="border-t border-line">
                    <td className={`${td} sticky left-0 z-10 bg-white font-bold`}>{r.commessa}</td>
                    <td className={td}>
                      {!st || st.stato === 'solo_scheda' ? <StatusBadge tone="neutral">Solo scheda</StatusBadge>
                        : st.stato === 'ordini_arrivati' ? <StatusBadge tone="info">Ordini arrivati ({st.n_ordini})</StatusBadge>
                        : st.stato === 'ok' ? <StatusBadge tone="success">Nota ordine OK</StatusBadge>
                          : (
                            <Link href={`/ordini-produzione/componenti?commessa=${encodeURIComponent(r.commessa)}`}>
                              <StatusBadge tone="warning">Nota ordine: attenzione ({st.problemi})</StatusBadge>
                            </Link>
                          )}
                    </td>
                    <td className={td}><BadgeConfrontoIa s={iaDi(r)} onApri={() => { const j = schedeIa[r.commessa]?.job_id; if (j) setConfronto({ commessa: r.commessa, jobId: j }); }} /></td>
                    {termini.map(c => <td key={c} className={td}><Cella testo={r.celle[c]} compatta /></td>)}
                    {puoCaricare && <td className={`${td} text-right`}><button className="text-xs text-muted hover:text-danger" title="Elimina questa scheda per sempre" onClick={() => void elimina(r.id, r.commessa)}>Elimina</button></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {dialog}
      {confronto && <ConfrontoIaDialog commessa={confronto.commessa} jobId={confronto.jobId} sigle={termini} onChiudi={() => setConfronto(null)} />}
      {tutte.length > 0 && termini.length === 0 && <p className="mt-3 text-sm text-muted">Le colonne sono le sigle che leggono le regole (pagina Regole, «Nella scheda»): finché non ci sono regole attive per questo modello si vedono solo commessa e stato.</p>}
      <p className="mt-3 text-xs text-muted">«Solo scheda»: gli ordini non sono ancora arrivati. «Ordini arrivati»: nessuna regola ha ancora confrontato niente. «Attenzione»: la scheda e la nota ordine non coincidono, o la nota dice qualcosa che la scheda non dice. Clic sullo stato per vedere dove.</p>
    </div>
  );
}
