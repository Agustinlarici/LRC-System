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
import { ConfrontoIaDialog } from '@/components/ordini-produzione/ConfrontoIa';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { SigleDaConfermare } from '@/components/ordini-produzione/SigleDaConfermare';
import { FilterBar } from '@/components/ui/FilterBar';

type Filtro = 'tutte' | 'da_controllare' | 'solo_scheda';
const FILTRI: { v: Filtro; l: string }[] = [{ v: 'tutte', l: 'Tutte' }, { v: 'da_controllare', l: 'Da controllare' }, { v: 'solo_scheda', l: 'Solo scheda' }];
type Stato = 'ok' | 'da_controllare' | 'solo_scheda' | 'deciso';

// «Ordini produzione» → Commesse: una riga per scheda gia' letta, una colonna per sigla. Le schede si caricano qui (stesso caricamento
// di «Programma produzione (schede)», che le legge anche dalla cartella). «Stato»: Da controllare (scheda e nota non coincidono,
// o VM e IA leggono diverso), Deciso (l'ha deciso una persona), OK, Solo scheda (niente da confrontare).
export default function CommessePage() {
  const { canManage } = useAuth();
  const puoCaricare = canManage('ferrari_schede');
  const [modello, setModello] = useState('');
  const [q, setQ] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('tutte');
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
  const iaDiversa = (r: { commessa: string; ia_diff?: number }) => !!r.ia_diff && schedeIa[r.commessa]?.stato === 'fatto';
  const statoDi = (r: { commessa: string; ia_diff?: number }): Stato => {
    const st = stati[r.commessa];
    if ((st?.problemi ?? 0) > 0 || iaDiversa(r)) return 'da_controllare';
    if (st?.componenti.some(c => c.voci.some(v => v.decisione))) return 'deciso';
    return st?.stato === 'ok' ? 'ok' : 'solo_scheda';
  };
  const conta = (f: Filtro) => f === 'tutte' ? tutte.length : tutte.filter(r => statoDi(r) === f).length;
  const righe = filtro === 'tutte' ? tutte : tutte.filter(r => statoDi(r) === filtro);
  const apriIa = (commessa: string) => { const j = schedeIa[commessa]?.job_id; if (j) setConfronto({ commessa, jobId: j }); };

  const puntoIa = !ia || !ia.config.attiva ? 'bg-stone-300' : ia.connessione.stato === 'non_raggiungibile' ? 'bg-warning' : 'bg-success';
  const altro: ActionMenuItem[] = [
    { label: 'Elaborazione IA', href: '/ferrari/elaborazione', adornment: inElaborazione > 0 ? <span className="rounded-full bg-accent px-1.5 text-xs font-bold leading-4 text-white">{inElaborazione}</span> : undefined },
    ...(puoCaricare ? [{ label: 'Revisione e impostazioni', href: '/ferrari/impostazioni', title: 'Sigle da decidere, revisione e modifiche dalla PC IA (finché i due sistemi convivono)' }] : []),
    ...(puoCaricare && cartella?.config.percorso ? [{ label: inCorso ? 'Lettura cartella…' : 'Leggi cartella', disabled: inCorso, title: `Legge ${cartella.config.percorso}`, onClick: () => void leggiCartella() }] : []),
  ];
  const termini = t?.termini ?? [];
  // con le categorie le colonne seguono l'ordine dei gruppi e la prima di ogni gruppo ha un filo di separazione
  const gruppi = t?.gruppi ?? [];
  const raggruppata = gruppi.length > 0;
  const colonne = raggruppata ? gruppi.flatMap(g => g.termini) : termini;
  const inizioGruppo = new Set(gruppi.map(g => g.termini[0]));
  const filo = (c: string) => inizioGruppo.has(c) ? ' border-l border-line' : '';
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
            <ActionMenu
              label="Altro"
              adornment={<span className={`ml-1 inline-block h-2 w-2 rounded-full ${puntoIa}`} title={!ia || !ia.config.attiva ? 'Analisi con IA spenta' : ia.connessione.stato === 'non_raggiungibile' ? 'PC IA non raggiungibile' : 'Analisi con IA accesa'} />}
              items={altro}
            />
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

      <div className="card !p-0">
      {t && t.modelli.length > 0 && (
        <FilterBar className="border-b border-line" active={[q, filtro !== 'tutte'].filter(Boolean).length} onReset={() => { setFiltro('tutte'); setQ(''); }}>
          <select className="input" aria-label="Modello" value={modello} onChange={e => setModello(e.target.value)}>
            {t.modelli.map(x => <option key={x.modello} value={x.modello}>{x.modello} ({x.schede})</option>)}
          </select>
          <input className="input" placeholder="Commessa…" value={q} onChange={e => setQ(e.target.value)} />
          <div className="col-span-full flex flex-wrap gap-1 xl:col-span-4" role="group" aria-label="Filtra per stato">
            {FILTRI.map(f => (
              <button key={f.v} type="button" aria-pressed={filtro === f.v} onClick={() => setFiltro(f.v)}
                className={`rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${filtro === f.v ? 'bg-ink-800 text-white' : 'bg-stone-100 text-muted hover:text-ink-900'}`}>
                {f.l} <span className="tabular-nums opacity-70">{conta(f.v)}</span>
              </button>
            ))}
          </div>
          <details className="relative self-center justify-self-end">
            <summary className="flex h-7 w-7 cursor-pointer list-none items-center justify-center rounded-full border border-line text-sm font-semibold text-muted hover:text-ink-900" aria-label="Cosa vogliono dire gli stati">?</summary>
            <div className="absolute right-0 z-30 mt-2 w-80 max-w-[85vw] space-y-1 rounded-card border border-line bg-white p-4 text-xs text-ink-700 shadow-float">
              <p><b>Da controllare:</b> scheda e nota ordine non coincidono, una delle due dice qualcosa che l’altra non dice, oppure VM e IA leggono diverso. Clic sullo stato per vedere dove.</p>
              <p><b>Deciso:</b> una persona ha scelto quale valore vale.</p>
              <p><b>OK:</b> la sigla è in scheda e in nota e coincidono.</p>
              <p><b>Solo scheda:</b> niente da confrontare (ordini non arrivati o nessuna regola).</p>
            </div>
          </details>
        </FilterBar>
      )}

      {!t || tutte.length === 0 ? (
        <div>
          <EmptyState
            title={t ? 'Nessuna scheda' : 'Carico…'}
            hint={t ? (puoCaricare ? 'Carica una o più schede Excel: il programma le legge da solo (le stesse di «Programma produzione (schede)»).' : 'Non ci sono ancora schede.') : undefined}
            action={t && puoCaricare && <button type="button" className="btn-primary" disabled={occupato} onClick={() => file.current?.click()}>Carica schede Excel</button>}
          />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-b-card">
          <table className="w-full text-sm">
            <thead>
              {raggruppata && (
                <tr>
                  <th rowSpan={2} className={`${th} sticky left-0 z-10`}>Commessa</th>
                  <th rowSpan={2} className={th}>Stato</th>
                  {gruppi.map(g => <th key={g.categoria ?? '_altre'} colSpan={g.termini.length} className={`${th} border-l border-line uppercase tracking-wide !text-ink-700`}>{g.categoria ?? 'Altre'}</th>)}
                  {puoCaricare && <th rowSpan={2} className={th} />}
                </tr>
              )}
              <tr>
                {!raggruppata && <th className={`${th} sticky left-0 z-10`}>Commessa</th>}
                {!raggruppata && <th className={th}>Stato</th>}
                {colonne.map(c => <th key={c} className={th + filo(c)}>{c}</th>)}
                {!raggruppata && puoCaricare && <th className={th} />}
              </tr>
            </thead>
            <tbody>
              {righe.length === 0 && <tr><td colSpan={termini.length + (puoCaricare ? 3 : 2)} ><EmptyState title="Nessuna commessa con questi filtri"
                action={(filtro !== 'tutte' || q) && <button type="button" className="btn-secondary" onClick={() => { setFiltro('tutte'); setQ(''); }}>Azzera i filtri</button>} /></td></tr>}
              {righe.map(r => {
                const st = stati[r.commessa];
                const stato = statoDi(r);
                const problemi = st?.problemi ?? 0;
                const inIa = STATI_IN_CORSO.includes(schedeIa[r.commessa]?.stato ?? '');
                const dove = `/ordini-produzione/componenti?commessa=${encodeURIComponent(r.commessa)}`;
                return (
                  <tr key={r.id} className="border-t border-line">
                    <td className={`${td} sticky left-0 z-10 bg-white font-bold`}>{r.commessa}</td>
                    <td className={td}>
                      <span className="inline-flex items-center gap-2">
                        {stato === 'ok' ? <StatusBadge tone="success">OK</StatusBadge>
                          : stato === 'deciso' ? <Link href={dove}><StatusBadge tone="info">Deciso</StatusBadge></Link>
                          : stato === 'solo_scheda' ? <span title={st?.n_ordini ? `Ordini arrivati (${st.n_ordini}), niente da confrontare` : 'Ordini non ancora arrivati'}><StatusBadge tone="neutral">Solo scheda</StatusBadge></span>
                          : problemi > 0 ? <Link href={dove}><StatusBadge tone="warning">Da controllare ({problemi})</StatusBadge></Link>
                          : <button type="button" onClick={() => apriIa(r.commessa)}><StatusBadge tone="warning">Da controllare</StatusBadge></button>}
                        {iaDiversa(r) && <button type="button" className="rounded-full border border-line px-1.5 text-xs font-semibold text-warning hover:bg-stone-50" title="VM e IA leggono diverso: vedi il confronto" onClick={() => apriIa(r.commessa)}>IA ≠</button>}
                        {inIa && <span className="text-xs text-muted" title="Analisi con IA in corso o in attesa">IA…</span>}
                      </span>
                    </td>
                    {colonne.map(c => <td key={c} className={td + filo(c)}><Cella testo={r.celle[c]} compatta /></td>)}
                    {puoCaricare && <td className={`${td} text-right`}><button className="text-xs text-muted hover:text-danger" title="Elimina questa scheda per sempre" onClick={() => void elimina(r.id, r.commessa)}>Elimina</button></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      </div>
      {dialog}
      {confronto && <ConfrontoIaDialog commessa={confronto.commessa} jobId={confronto.jobId} sigle={termini} onChiudi={() => setConfronto(null)} />}
      {tutte.length > 0 && termini.length === 0 && <p className="mt-3 text-sm text-muted">Le colonne sono le sigle che leggono le regole (pagina Regole, «Nella scheda»): finché non ci sono regole attive per questo modello si vedono solo commessa e stato.</p>}
    </div>
  );
}
