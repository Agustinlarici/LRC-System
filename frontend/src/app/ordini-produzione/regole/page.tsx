'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { catalogoApi } from '@/lib/ferrari-catalogo';
import { scaricaFile } from '@/lib/ferrari';
import { regoleApi, type Regola, type RegolaInput } from '@/lib/ordini-regole';
import { associazioniApi, type Associazione } from '@/lib/ordini-associazioni';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Errore } from '@/components/ferrari/Comuni';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { Valori } from '@/components/ordini-produzione/Valori';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import { ExcelImportButton } from '@/app/produzione/_components/ExcelImportButton';
import { EmptyState } from '@/components/ui/EmptyState';
import { ComeFunziona } from '@/components/ordini-produzione/ComeFunziona';
import { FilterBar } from '@/components/ui/FilterBar';
import { useConfirmDialog } from '@/components/ui/PromptDialog';

// «Ordini produzione» → Regole: una riga = una regola con i due motori di oggi.
//  · Scheda (come «Programma produzione schede»): sigle + cosa leggo (valore / descrizione / solo se c'è / colori e, se non ce ne sono, il testo).
//  · Nota (come la fatturazione): fino a 3 parole in ordine, ognuna con la sua distanza in caratteri; virgola = alternative; @GRUPPO = colori e varianti.
// Una riga puo' usare solo la scheda, solo la nota o tutte e due. Il prezzo non e' qui: sta in «Prezzi (prova)».

type Leggi = NonNullable<Regola['scheda']>['leggi'];
const LEGGI: Record<Leggi, string> = { valore: 'Valore', descrizione: 'Descrizione', presenza: 'Solo se c’è', colori: 'Colori, altrimenti il testo' };
interface Bozza {
  modello: string; componenti: string; etichetta: string; sigle: string; leggi: Leggi; dsc: string; cda: string; gru: string;
  c1: string; d1: string; c2: string; d2: string; c3: string; d3: string; tutti: boolean; seNo: string; nome: string; attiva: boolean;
}
const RIGHE_MAX = 500;
const VUOTA: Bozza = { modello: '*', componenti: '', etichetta: '', sigle: '', leggi: 'colori', dsc: '', cda: '', gru: '', c1: '', d1: '', c2: '', d2: '', c3: '', d3: '', tutti: false, seNo: '', nome: '', attiva: true };
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const lista = (t: string): string[] => t.split(/\s*(?:,|;|\|)\s*/).map(x => x.trim()).filter(Boolean);
const num = (t: string): number | null => { const n = parseInt(t, 10); return Number.isInteger(n) && n > 0 ? n : null; };

function bozzaDa(r: Regola): Bozza {
  const c = (i: number) => r.nota?.passi[i]?.cerca.join(', ') ?? '';
  const d = (i: number) => { const f = r.nota?.passi[i]?.finestra; return f != null ? String(f) : ''; };
  return { modello: r.modello, componenti: r.componenti.join(', '), etichetta: r.etichetta, sigle: r.scheda?.sigle.join(', ') ?? '', leggi: r.scheda?.leggi ?? 'colori',
    dsc: r.scheda?.finestra != null ? String(r.scheda.finestra) : '', cda: r.scheda?.colore_da?.join(', ') ?? '', gru: r.scheda?.gruppo ?? '', c1: c(0), d1: d(0), c2: c(1), d2: d(1), c3: c(2), d3: d(2),
    tutti: r.nota?.tutti ?? false, seNo: r.se_no ?? '', nome: r.nome === r.etichetta ? '' : r.nome, attiva: r.attiva };
}

/** Corpo da inviare, o un messaggio d'errore. Le colonne vuote in mezzo si compattano (ogni parola porta la sua distanza). */
function corpoDa(b: Bozza): { body: RegolaInput } | { errore: string } {
  const etichetta = b.etichetta.trim();
  if (!etichetta) return { errore: 'Indica l’etichetta (es. Colore)' };
  const sigle = lista(b.sigle).map(x => x.toUpperCase());
  const passi = ([[b.c1, b.d1], [b.c2, b.d2], [b.c3, b.d3]] as const).map(([c, d]) => ({ cerca: lista(c), finestra: num(d) })).filter(p => p.cerca.length > 0);
  if (sigle.length === 0 && passi.length === 0) return { errore: 'Serve almeno una sigla (scheda) o una parola da cercare (nota)' };
  if (b.tutti && passi.length !== 1) return { errore: '«Tutti i valori» funziona solo con una parola da cercare' };
  const ds = num(b.dsc);
  const coloreDa = lista(b.cda).map(x => x.toUpperCase());
  const gruppo = b.gru.trim().toUpperCase();
  return { body: {
    nome: b.nome.trim() || etichetta, attiva: b.attiva, modello: b.modello.trim() || '*', etichetta, componenti: lista(b.componenti),
    scheda: sigle.length > 0 ? { sigle, leggi: b.leggi, ...(b.leggi === 'colori' && ds ? { finestra: ds } : {}), ...(b.leggi === 'colori' && gruppo ? { gruppo } : {}), ...(b.leggi === 'colori' && coloreDa.length > 0 ? { colore_da: coloreDa } : {}) } : null,
    nota: passi.length > 0 ? { passi, tutti: b.tutti } : null, se_no: b.seNo.trim() || null,
  } };
}

export default function RegolePage() {
  const { canManage } = useAuth();
  const toast = useToast();
  const puoModificare = canManage('ferrari_schede');
  const [regole, setRegole] = useState<Regola[] | null>(null);
  const [nomi, setNomi] = useState<string[]>([]);
  const [errore, setErrore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nuova, setNuova] = useState<Bozza>(VUOTA);
  const [edit, setEdit] = useState<{ id: number; b: Bozza } | null>(null);
  const [fComp, setFComp] = useState('');
  const [fSigla, setFSigla] = useState('');
  const [fParola, setFParola] = useState('');
  const [fEtich, setFEtich] = useState('');
  const [fSenza, setFSenza] = useState(false);                // solo le regole che non arrivano a nessun componente
  const [fUnLato, setFUnLato] = useState(false);              // solo le regole che leggono solo la scheda o solo la nota
  const [assoc, setAssoc] = useState<Associazione[]>([]);
  const [prova, setProva] = useState<{ commessa: string; esito: string | null }>({ commessa: '', esito: null });

  const carica = useCallback(async () => {
    try {
      const [r, c, a] = await Promise.all([regoleApi.elenco(), catalogoApi.elenco(), associazioniApi.elenco().catch(() => [] as Associazione[])]);
      setRegole(r);
      setAssoc(a.filter(x => x.stato === 'approvata'));
      setNomi([...new Set(c.voci.filter(v => v.stato === 'approvata').map(v => v.nome))].sort((a, b) => a.localeCompare(b)));
      setErrore(null);
    } catch (e) { setErrore(errMsg(e)); }
  }, []);
  useEffect(() => { void carica(); }, [carica]);

  async function esegui(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); await carica(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  }
  function aggiungi() {
    const c = corpoDa(nuova);
    if ('errore' in c) { toast.error(c.errore); return; }
    void esegui(async () => { await regoleApi.crea(c.body); setNuova(b => ({ ...VUOTA, modello: b.modello, componenti: b.componenti })); }, 'Regola aggiunta');
  }
  function salvaRiga() {
    if (!edit) return;
    const c = corpoDa(edit.b);
    if ('errore' in c) { toast.error(c.errore); return; }
    void esegui(async () => { await regoleApi.salva(edit.id, c.body); setEdit(null); }, 'Regola salvata');
  }
  /** Prova la riga in compilazione (nuova o in modifica) su una commessa: non salva niente. */
  async function provaSu(b: Bozza) {
    const c = corpoDa(b);
    if ('errore' in c) { toast.error(c.errore); return; }
    if (!prova.commessa.trim()) { toast.error('Scrivi la commessa su cui provare'); return; }
    try {
      const r = await regoleApi.prova(c.body, prova.commessa.trim());
      const voci = r.componenti.flatMap(x => x.voci.map(v => `${x.componente}: ${(v.origine === 'solo nota' || v.origine === 'default' ? v.nota : v.scheda).join(' + ') || '—'} (${v.origine})`));
      setProva(p => ({ ...p, esito: voci.length > 0 ? voci.join(' · ') : 'Nessun valore: la regola non trova niente su questa commessa' }));
    } catch (e) { toast.error(errMsg(e)); }
  }

  /** A quali componenti arriva una regola: quelli scritti, oppure (se vuoti) quelli associati alle sue sigle (approvati, stesso modello). */
  const destinazioni = useCallback((r: Regola): { scritti: string[]; associati: string[] } => {
    if (r.componenti.length > 0) return { scritti: r.componenti, associati: [] };
    const sigle = new Set((r.scheda?.sigle ?? []).map(x => x.toUpperCase()));
    const rm = r.modello.toUpperCase();
    const ass = assoc.filter(a => sigle.has(a.sigla.toUpperCase()) && (rm === '*' || a.modello.startsWith(rm) || rm.startsWith(a.modello)));
    return { scritti: [], associati: [...new Set(ass.map(a => a.componente))] };
  }, [assoc]);
  const senzaComponente = useCallback((r: Regola) => { const d = destinazioni(r); return d.scritti.length === 0 && d.associati.length === 0; }, [destinazioni]);
  const unLato = (r: Regola) => !r.scheda || !r.nota;
  const nUnLato = useMemo(() => (regole ?? []).filter(r => r.attiva && unLato(r)).length, [regole]);
  const nSenza = useMemo(() => (regole ?? []).filter(r => r.attiva && senzaComponente(r)).length, [regole, senzaComponente]);

  const filtrate = useMemo(() => {
    const k = fComp.trim().toLowerCase(), s = fSigla.trim().toUpperCase(), p = fParola.trim().toUpperCase(), e = fEtich.trim().toLowerCase();
    return (regole ?? []).filter(r =>
      (!fSenza || senzaComponente(r)) && (!fUnLato || unLato(r)) && (!k || r.componenti.some(c => c.toLowerCase().includes(k))) && (!s || (r.scheda?.sigle ?? []).some(x => x.toUpperCase().includes(s)))
      && (!p || (r.nota?.passi ?? []).some(x => x.cerca.some(w => w.toUpperCase().includes(p)))) && (!e || r.etichetta.toLowerCase().includes(e)));
  }, [regole, fComp, fSigla, fParola, fEtich, fSenza, fUnLato, senzaComponente]);

  const { confirm, dialog } = useConfirmDialog();
  const cell = 'input !px-1.5 !py-1 !text-xs';
  const filtro = 'input !px-2.5 !py-1.5 !text-xs font-normal min-w-[6.5rem]';
  const set = (p: Partial<Bozza>) => setNuova(b => ({ ...b, ...p }));
  const setE = (p: Partial<Bozza>) => setEdit(e => (e ? { ...e, b: { ...e.b, ...p } } : e));
  const nd = <span className="text-stone-300">–</span>;
  const campiPassi = (b: Bozza, on: (p: Partial<Bozza>) => void, classe: string) => (
    ([['c1', 'd1'], ['c2', 'd2'], ['c3', 'd3']] as const).map(([c, d]) => (
      <React.Fragment key={c}>
        <td className="px-2 py-2"><input className={classe} value={b[c]} onChange={e => on({ [c]: e.target.value })} placeholder={c === 'c1' ? 'es. GPE1' : c === 'c2' ? 'es. @COLORI' : ''} /></td>
        <td className="px-2 py-2"><input className={`${classe} !w-14`} type="number" min={1} value={b[d]} onChange={e => on({ [d]: e.target.value })} /></td>
      </React.Fragment>
    ))
  );

  return (
    <div>
      <PageHeader title="Regole" description="Una riga = una regola, per la scheda e per la nota"
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-secondary" onClick={() => void scaricaFile('/api/ferrari/regole-ordini/excel', { nome: 'regole-ordini.xlsx' }).catch(e => toast.error(errMsg(e)))}>Scarica Excel</button>
            {puoModificare && <ExcelImportButton endpoint="/api/ferrari/regole-ordini/import-excel" onDone={() => void carica()} label="Carica Excel" />}
          </div>
        )} />
      <Errore messaggio={errore} />
      <OrdiniNav />
      {!regole ? <div className="card space-y-3"><Skeleton className="h-5 w-1/3" /><Skeleton className="h-24 w-full" /></div> : (
        <div className="space-y-4">
          {puoModificare && (
            <div className="space-y-3 rounded-card border border-line bg-white p-4">
              <ComeFunziona riga="Compila la parte «Scheda», la parte «Nota», o tutte e due.">
                <p>
                  <b>Scheda:</b> scrivi la sigla (es. DRM1) e cosa leggo. Con «Colori, altrimenti il testo» cerca i colori della tabella «Colori e varianti» in tutta la riga della sigla
                  (descrizione, valore, nota e testo libero); se non ne trova, mette quello che c&apos;è. La distanza limita la ricerca ai primi N caratteri dopo la sigla.
                  <br /><b>Nota:</b> fino a 3 parole in ordine, ognuna con la sua distanza in caratteri; virgola = alternative; @COLORI = gruppo di valori; PAROL* = prefisso. Sono parole intere, senza distinguere maiuscole e accenti.
                  <br />Una riga può usare solo la scheda, solo la nota o tutte e due. Componenti: più d&apos;uno separati da virgola; se lo lasci vuoto, la regola va ai componenti a cui le sue sigle sono associate (pagina Associazioni).
                </p>
              </ComeFunziona>
              <div className="grid gap-2 md:grid-cols-[6rem_2fr_1fr_1.5fr_2fr_6rem]">
                <input className="input" value={nuova.modello} onChange={e => set({ modello: e.target.value })} placeholder="Modello (* = tutti)" />
                <input className="input" list="comp-nomi" value={nuova.componenti} onChange={e => set({ componenti: e.target.value })} placeholder="Componenti (es. Spoiler, Paraurti ant.)" />
                <input className="input" value={nuova.etichetta} onChange={e => set({ etichetta: e.target.value })} placeholder="Etichetta (es. Colore)" />
                <input className="input" value={nuova.sigle} onChange={e => set({ sigle: e.target.value })} placeholder="Sigle scheda (es. DRM1)" />
                <select className="input" value={nuova.leggi} onChange={e => set({ leggi: e.target.value as Leggi })} aria-label="Cosa leggo nella scheda">
                  {(Object.keys(LEGGI) as Leggi[]).map(k => <option key={k} value={k}>{LEGGI[k]}</option>)}
                </select>
                <input className="input" type="number" min={1} value={nuova.dsc} onChange={e => set({ dsc: e.target.value })} placeholder="Dist. scheda" title="Solo con «Colori»: entro quanti caratteri dopo la sigla (vuoto = tutta la riga)" />
                <input className="input" value={nuova.gru} onChange={e => set({ gru: e.target.value })} placeholder="Gruppo colori (vuoto = COLORI)" title="Solo con «Colori»: il gruppo di «Colori e varianti» in cui cercare il colore nella scheda (es. CECM)" />
                <input className="input" value={nuova.cda} onChange={e => set({ cda: e.target.value })} placeholder="Colore da (es. CECM)" title="Solo con «Colori»: se la sigla vale solo «SI», il colore si prende da queste sigle (es. CECM vale per tutti i carboni speciali). Se la sigla ha un colore suo, vale quello." />
              </div>
              <div className="grid gap-2 md:grid-cols-3">
                {([['c1', 'd1', 'Nota: cerca (es. GPE1)'], ['c2', 'd2', 'Poi cerca (es. @COLORI)'], ['c3', 'd3', 'Poi cerca']] as const).map(([c, d, ph]) => (
                  <div key={c} className="flex gap-2">
                    <input className="input min-w-0 flex-1" value={nuova[c]} onChange={e => set({ [c]: e.target.value })} placeholder={ph} />
                    <input className="input !w-24 shrink-0" type="number" min={1} value={nuova[d]} onChange={e => set({ [d]: e.target.value })} placeholder="Distanza" title="Entro quanti caratteri (vuoto = ovunque)" aria-label={`Distanza di: ${ph}`} />
                  </div>
                ))}
              </div>
              <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto]">
                <input className="input" value={nuova.seNo} onChange={e => set({ seNo: e.target.value })} placeholder="Se non lo trova (valore predefinito, es. Standard)" />
                <input className="input" value={nuova.nome} onChange={e => set({ nome: e.target.value })} placeholder="Nome (facoltativo: se vuoto = etichetta)" />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={nuova.tutti} onChange={e => set({ tutti: e.target.checked })} />Tutti i valori trovati</label>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button className="btn-primary" onClick={aggiungi} disabled={busy}>Aggiungi regola</button>
                <input className="input !w-40" value={prova.commessa} onChange={e => setProva({ commessa: e.target.value, esito: null })} placeholder="Commessa per provare" />
                <button className="btn-secondary" onClick={() => void provaSu(edit ? edit.b : nuova)}>Prova su commessa</button>
                {prova.esito && <span className="text-sm text-muted">{prova.esito}</span>}
              </div>
              <datalist id="comp-nomi">{nomi.map(n => <option key={n} value={n} />)}</datalist>
            </div>
          )}

          <div className="rounded-card bg-white shadow-card">
          <FilterBar className="border-b border-line text-sm text-muted" active={[fComp, fEtich, fSigla, fParola, fSenza, fUnLato].filter(Boolean).length}
            onReset={() => { setFComp(''); setFEtich(''); setFSigla(''); setFParola(''); setFSenza(false); setFUnLato(false); }}>
            <span className="self-center">{filtrate.length === regole.length ? regole.length : `${filtrate.length} di ${regole.length}`} regole</span>
            <label className="col-span-2 flex items-center gap-2 text-ink"><input type="checkbox" checked={fSenza} onChange={e => setFSenza(e.target.checked)} />Solo senza componente</label>
            {nSenza > 0 && <StatusBadge tone="danger">{nSenza} attive senza componente</StatusBadge>}
            <label className="col-span-2 flex items-center gap-2 text-ink"><input type="checkbox" checked={fUnLato} onChange={e => setFUnLato(e.target.checked)} />Solo con un lato solo (scheda o nota)</label>
            {nUnLato > 0 && <StatusBadge tone="warning">{nUnLato} attive con un lato solo</StatusBadge>}
          </FilterBar>
          {filtrate.length > RIGHE_MAX && <p className="px-4 py-2 text-sm text-muted">Mostrate le prime {RIGHE_MAX} di {filtrate.length}: usa i filtri per trovare le altre.</p>}

          <div className="overflow-x-auto rounded-b-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
                  <th className="px-3 py-2.5 text-left font-medium">Modello</th>
                  <th className="px-3 py-2.5 text-left font-medium">Componenti</th>
                  <th className="px-3 py-2.5 text-left font-medium">Etichetta</th>
                  <th className="px-3 py-2.5 text-left font-medium">Sigle scheda</th>
                  <th className="px-3 py-2.5 text-left font-medium">Cosa leggo</th>
                  <th className="px-2 py-2.5 text-left font-medium">Cerca 1</th><th className="px-2 py-2.5 text-left font-medium">Dist.</th>
                  <th className="px-2 py-2.5 text-left font-medium">Cerca 2</th><th className="px-2 py-2.5 text-left font-medium">Dist.</th>
                  <th className="px-2 py-2.5 text-left font-medium">Cerca 3</th><th className="px-2 py-2.5 text-left font-medium">Dist.</th>
                  <th className="px-3 py-2.5 text-left font-medium">Se non lo trova</th>
                  <th className="px-3 py-2.5 text-center font-medium">Attiva</th>
                  <th className="px-3 py-2.5" />
                </tr>
                <tr className="border-b border-line">
                  <th className="px-3 pb-2" />
                  <th className="px-3 pb-2"><input className={filtro} value={fComp} onChange={e => setFComp(e.target.value)} placeholder="Filtra componente" aria-label="Filtra per componente" /></th>
                  <th className="px-3 pb-2"><input className={filtro} value={fEtich} onChange={e => setFEtich(e.target.value)} placeholder="Filtra etichetta" aria-label="Filtra per etichetta" /></th>
                  <th className="px-3 pb-2"><input className={filtro} value={fSigla} onChange={e => setFSigla(e.target.value)} placeholder="Filtra sigla" aria-label="Filtra per sigla" /></th>
                  <th className="px-3 pb-2" />
                  <th className="px-3 pb-2" colSpan={6}><input className={filtro} value={fParola} onChange={e => setFParola(e.target.value)} placeholder="Filtra per parola cercata" aria-label="Filtra per parola cercata" /></th>
                  <th className="px-3 pb-2" /><th className="px-3 pb-2" /><th className="px-3 pb-2" />
                </tr>
              </thead>
              <tbody>
                {filtrate.length === 0 && <tr><td colSpan={14}><EmptyState title="Nessuna regola" hint={puoModificare ? 'Aggiungi la prima qui sopra o carica un Excel.' : undefined} /></td></tr>}
                {filtrate.slice(0, RIGHE_MAX).map(r => {
                  if (edit && edit.id === r.id) {
                    return (
                      <tr key={r.id} className="border-b border-stone-100 bg-accent-soft">
                        <td className="px-2 py-2"><input className={cell} value={edit.b.modello} onChange={e => setE({ modello: e.target.value })} /></td>
                        <td className="px-2 py-2"><input className={cell} list="comp-nomi" value={edit.b.componenti} onChange={e => setE({ componenti: e.target.value })} /></td>
                        <td className="px-2 py-2"><input className={cell} value={edit.b.etichetta} onChange={e => setE({ etichetta: e.target.value })} /></td>
                        <td className="px-2 py-2"><input className={cell} value={edit.b.sigle} onChange={e => setE({ sigle: e.target.value })} /></td>
                        <td className="px-2 py-2">
                          <select className={cell} value={edit.b.leggi} onChange={e => setE({ leggi: e.target.value as Leggi })}>{(Object.keys(LEGGI) as Leggi[]).map(k => <option key={k} value={k}>{LEGGI[k]}</option>)}</select>
                          {edit.b.leggi === 'colori' && (
                            <div className="mt-1 space-y-1">
                              <input className={cell} type="number" min={1} value={edit.b.dsc} onChange={e => setE({ dsc: e.target.value })} placeholder="Dist. scheda" title="Entro quanti caratteri dopo la sigla (vuoto = tutta la riga)" />
                              <input className={cell} value={edit.b.gru} onChange={e => setE({ gru: e.target.value })} placeholder="Gruppo colori" title="Gruppo di «Colori e varianti» in cui cercare il colore (vuoto = COLORI)" />
                              <input className={cell} value={edit.b.cda} onChange={e => setE({ cda: e.target.value })} placeholder="Colore da (es. CECM)" title="Se la sigla vale solo «SI», il colore si prende da queste sigle (es. CECM vale per tutti i carboni speciali)" />
                            </div>
                          )}
                        </td>
                        {campiPassi(edit.b, setE, cell)}
                        <td className="px-2 py-2"><input className={cell} value={edit.b.seNo} onChange={e => setE({ seNo: e.target.value })} /></td>
                        <td className="px-3 py-2 text-center"><input type="checkbox" checked={edit.b.attiva} onChange={e => setE({ attiva: e.target.checked })} /></td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">
                          <button onClick={salvaRiga} disabled={busy} className="btn-primary mr-2 !px-3 !py-1 !text-xs">Salva</button>
                          <button onClick={() => setEdit(null)} className="text-xs text-muted hover:text-ink-700">Annulla</button>
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={r.id} className={`border-b border-stone-100 hover:bg-accent-soft/50 ${r.attiva ? '' : 'opacity-60'}`}>
                      <td className="px-3 py-2 font-mono">{r.modello === '*' ? <span className="italic text-muted">tutti</span> : r.modello}</td>
                      <td className="max-w-[220px] px-3 py-2">{(() => {
                          const d = destinazioni(r);
                          if (d.scritti.length > 0) return d.scritti.join(', ');
                          if (d.associati.length > 0) return <span className="italic text-muted" title="Componenti a cui sono associate le sue sigle (pagina Associazioni)">da Associazioni: {d.associati.join(', ')}</span>;
                          return <span title="Nessun componente scritto e nessuna sigla associata (approvata): la regola non si applica a niente"><StatusBadge tone={r.attiva ? 'danger' : 'neutral'}>senza componente</StatusBadge></span>;
                        })()}</td>
                      <td className="px-3 py-2 font-medium">{r.etichetta}{unLato(r) && <span className="ml-2" title={r.scheda ? 'Legge solo la scheda: non c’è un confronto con la nota ordine' : 'Legge solo la nota: non c’è un confronto con la scheda'}><StatusBadge tone="neutral">{r.scheda ? 'solo scheda' : 'solo nota'}</StatusBadge></span>}</td>
                      <td className="px-3 py-2 font-mono">{r.scheda ? r.scheda.sigle.join(', ') : nd}</td>
                      <td className="px-3 py-2 text-muted">{r.scheda ? `${LEGGI[r.scheda.leggi]}${r.scheda.finestra ? ` (${r.scheda.finestra} car.)` : ''}${r.scheda.colore_da?.length ? ` · se SI, colore da ${r.scheda.colore_da.join(', ')}` : ''}` : nd}</td>
                      {[0, 1, 2].map(i => {
                        const p = r.nota?.passi[i];
                        return (
                          <React.Fragment key={i}>
                            <td className="px-2 py-2 text-muted">{p ? p.cerca.join(', ') : nd}</td>
                            <td className="px-2 py-2 text-muted">{p?.finestra ?? nd}</td>
                          </React.Fragment>
                        );
                      })}
                      <td className="px-3 py-2 text-muted">{r.se_no ?? nd}</td>
                      <td className="px-3 py-2 text-center">
                        <input type="checkbox" checked={r.attiva} disabled={!puoModificare || busy} aria-label="Regola attiva"
                          onChange={() => void esegui(() => regoleApi.salva(r.id, { ...r, attiva: !r.attiva }))} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        {puoModificare && (
                          <>
                            <button onClick={() => setEdit({ id: r.id, b: bozzaDa(r) })} className="mr-3 text-xs text-accent-ink">Modifica</button>
                            <button onClick={async () => { if (await confirm({ title: 'Eliminare questa regola?', confirmLabel: 'Elimina', danger: true })) void esegui(() => regoleApi.elimina(r.id)); }} className="text-xs text-danger">Elimina</button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </div>
          <Valori puoModificare={puoModificare} />
        </div>
      )}
      {dialog}
    </div>
  );
}
