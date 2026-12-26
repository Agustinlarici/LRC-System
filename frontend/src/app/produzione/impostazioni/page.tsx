'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import type {
  ProdArea, ProdKeywordRule, ProdKeywordMode, ProdColorKeyword, ProdColorSettings,
  ProdItemAttributeLabel, ProdArticleInfo, ProdArticleAssignment, ProdCategoryOrder,
} from '@/types';
import { ExcelImportButton } from '../_components/ExcelImportButton';
import { PageHeader } from '@/components/ui/PageHeader';
import { Tabs } from '@/components/ui/Tabs';
import { EmptyState } from '@/components/ui/EmptyState';
import { useConfirmDialog } from '@/components/ui/PromptDialog';
import { useToast } from '@/components/ui/Toast';

type Tab = 'Aree' | 'Categoria - Area' | 'Regole Parole Chiave' | 'Colori' | 'Attributi BC' | 'Caratteristiche Manuali' | 'Ordine Categorie';
const TABS: Tab[] = ['Aree', 'Categoria - Area', 'Regole Parole Chiave', 'Colori', 'Attributi BC', 'Caratteristiche Manuali', 'Ordine Categorie'];

// Deve coincidere con EMPTY_FILTER_VALUE in backend/routes.ts — valore
// riservato per l'opzione "(vuoto)" nei filtri Categoria/Area.
const EMPTY_FILTER_VALUE = '__EMPTY__';

// ─── Aree di montaggio ─────────────────────────────────────────────────────────

function TabAree() {
  const [aree,    setAree]    = useState<ProdArea[]>([]);
  const [descr,   setDescr]   = useState('');
  const [loading, setLoading] = useState(true);
  const [busy,    setBusy]    = useState(false);
  const { confirm, dialog } = useConfirmDialog();

  const load = useCallback(() => {
    api.get<ProdArea[]>('/api/prod/aree').then(setAree).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function addArea() {
    if (!descr.trim()) return;
    setBusy(true);
    try {
      await api.post<ProdArea>('/api/prod/aree', { description: descr.trim() });
      setDescr(''); load();
    } finally { setBusy(false); }
  }

  async function delArea(id: number) {
    if (!(await confirm({ title: 'Eliminare quest’area?', message: 'I codici assegnati restano con la loro categoria, ma perdono l’area.', confirmLabel: 'Elimina', danger: true }))) return;
    await api.delete(`/api/prod/aree/${id}`);
    load();
  }

  if (loading) return <p className="text-muted">Caricamento...</p>;

  return (
    <div>
      <div className="bg-accent-soft rounded-ctl p-3 mb-4 text-xs text-accent-ink space-y-1">
        <p>Scrivi solo il nome dell&apos;area: è quello che vedi in grande, sia nella card sia nell&apos;intestazione del foglio (es. &quot;F171 Paraurto Posteriore&quot;).</p>
        <p>Per assegnare codici articolo a un&apos;area, vai alla tab &quot;Categoria - Area&quot; — puoi usare lì lo stesso nome, non serve un codice a parte.</p>
      </div>

      <div className="flex gap-2 mb-4">
        <input value={descr} onChange={e => setDescr(e.target.value)} placeholder="Nome area (es. F171 Paraurto Posteriore)"
          className="input flex-1"
          onKeyDown={e => e.key === 'Enter' && addArea()} />
        <button onClick={addArea} disabled={busy || !descr.trim()}
          className="btn-primary">
          Aggiungi
        </button>
      </div>

      <div className="mb-4">
        <ExcelImportButton endpoint="/api/prod/aree/import-excel" onDone={load} label="Carica aree da Excel (Codice, Descrizione)" />
      </div>

      <div className="bg-white rounded-card shadow-card divide-y divide-stone-100">
        {aree.length === 0 && <EmptyState title="Nessuna area" />}
        {aree.map(a => (
          <div key={a.id} className="px-4 py-3 flex items-center justify-between">
            <p className="font-medium text-ink-900">{a.description}</p>
            <button onClick={() => delArea(a.id)} className="text-xs text-danger hover:text-danger">Elimina</button>
          </div>
        ))}
      </div>
      {dialog}
    </div>
  );
}

// ─── Categoria - Area per articolo (rimpiazzo "vince l'ultimo" + assegnazione) ─

function TabCategoriaArea() {
  const [rows,       setRows]       = useState<ProdArticleAssignment[]>([]);
  const [areas,      setAreas]      = useState<ProdArea[]>([]);
  const [categorie,  setCategorie]  = useState<string[]>([]);
  const [codice,     setCodice]     = useState('');
  const [categoria,  setCategoria]  = useState('');
  const [areaId,     setAreaId]     = useState('');
  const [loading,    setLoading]    = useState(true);
  const [busy,       setBusy]       = useState(false);
  const [bulkBusy,   setBulkBusy]   = useState(false);

  // Filtri per colonna (uno per Codice Articolo, Categoria, Area) — combinati
  // in AND lato server, non un'unica ricerca su tutti i campi. Categoria e
  // Area sono un menu a tendina con i valori esistenti (vedi `categorie`
  // sotto e `areas` sopra) — Codice resta testo libero: i codici articolo
  // sono troppi (potenzialmente migliaia) per un menu a tendina utilizzabile.
  const [fCodice,    setFCodice]    = useState('');
  const [fCategoria, setFCategoria] = useState('');
  const [fArea,      setFArea]      = useState('');

  const buildQs = useCallback((c: string, cat: string, a: string) => {
    const params = new URLSearchParams();
    if (c.trim())   params.set('codice', c.trim());
    if (cat.trim()) params.set('categoria', cat.trim());
    if (a.trim())   params.set('area', a.trim());
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  }, []);

  const { confirm, dialog } = useConfirmDialog();
  const toast = useToast();
  const load = useCallback((c: string, cat: string, a: string) => {
    Promise.all([
      api.get<ProdArticleAssignment[]>(`/api/prod/article-assignments${buildQs(c, cat, a)}`),
      api.get<ProdArea[]>('/api/prod/aree'),
      api.get<string[]>('/api/prod/article-assignments/categories'),
    ]).then(([r, a2, cats]) => { setRows(r); setAreas(a2); setCategorie(cats); }).finally(() => setLoading(false));
  }, [buildQs]);
  useEffect(() => { load('', '', ''); }, [load]);

  function onFilterChange(next: { codice?: string; categoria?: string; area?: string }) {
    const c   = next.codice    ?? fCodice;
    const cat = next.categoria ?? fCategoria;
    const a   = next.area      ?? fArea;
    if (next.codice    !== undefined) setFCodice(next.codice);
    if (next.categoria !== undefined) setFCategoria(next.categoria);
    if (next.area      !== undefined) setFArea(next.area);
    load(c, cat, a);
  }

  async function addRow() {
    if (!codice.trim()) return;
    setBusy(true);
    try {
      await api.post('/api/prod/article-assignments', {
        codiceArticolo: codice.trim(),
        categoria:      categoria.trim() || null,
        areaId:         areaId ? parseInt(areaId, 10) : null,
      });
      setCodice(''); setCategoria(''); setAreaId('');
      load(fCodice, fCategoria, fArea);
    } finally { setBusy(false); }
  }

  async function delRow(codiceArticolo: string) {
    await api.delete(`/api/prod/article-assignments/${encodeURIComponent(codiceArticolo)}`);
    load(fCodice, fCategoria, fArea);
  }

  const hasFilter = !!(fCodice.trim() || fCategoria.trim() || fArea.trim());

  // Cancella TUTTI i codici che rispettano i filtri (non solo i 500
  // mostrati) — richiede almeno un filtro, il backend rifiuta altrimenti.
  async function delAllFiltered() {
    if (!hasFilter) return;
    if (!(await confirm({ title: 'Eliminare TUTTI i codici che corrispondono ai filtri impostati?', message: 'L’azione non è reversibile.', confirmLabel: 'Elimina', danger: true }))) return;
    setBulkBusy(true);
    try {
      const res = await api.delete<{ status: string; count: number }>(
        `/api/prod/article-assignments${buildQs(fCodice, fCategoria, fArea)}`
      );
      toast.success(`Eliminati ${res.count} codici.`);
      load(fCodice, fCategoria, fArea);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBulkBusy(false);
    }
  }

  if (loading) return <p className="text-muted">Caricamento...</p>;

  return (
    <div>
      <p className="text-xs text-muted mb-3">
        Ogni codice articolo ha una <strong>categoria</strong> (per il motore di rimpiazzo &quot;vince
        l&apos;ultimo&quot; — se due articoli della stessa categoria arrivano per la stessa commessa, il
        foglio ne mostra uno solo: un ordine Confermato batte sempre un Forecast, a parità di fonte
        vince il più recente; gli scartati compaiono nella
        sezione <Link href="/produzione/conflitti" className="underline">Duplicati</Link>) e
        un&apos;<strong>area</strong> (dove compare nel foglio) — completamente indipendenti tra loro.
      </p>

      <div className="bg-accent-soft rounded-ctl p-3 mb-4">
        <p className="text-xs text-accent-ink mb-2">
          <strong>Carica veloce:</strong> un solo file con Codice Articolo, Categoria e Area
          (entrambe opzionali) — assegna tutto in un colpo solo. Le aree devono già esistere (tab &quot;Aree&quot;).
        </p>
        <ExcelImportButton
          endpoint="/api/prod/article-category-area/import-excel"
          onDone={() => load(fCodice, fCategoria, fArea)}
          label="Carica Excel (Codice Articolo, Categoria, Area)"
        />
      </div>

      <div className="bg-white border border-line rounded-card p-4 mb-4">
        <p className="text-sm font-medium text-ink-700 mb-2">Aggiungi / modifica un codice</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input value={codice} onChange={e => setCodice(e.target.value)} placeholder="Codice Articolo"
            className="input" />
          <input value={categoria} onChange={e => setCategoria(e.target.value)} placeholder="Categoria (es. PARAURTI)"
            className="input" />
          <select value={areaId} onChange={e => setAreaId(e.target.value)}
            className="input">
            <option value="">— Nessuna area —</option>
            {areas.map(a => <option key={a.id} value={a.id}>{a.description}</option>)}
          </select>
        </div>
        <button onClick={addRow} disabled={busy || !codice.trim()}
          className="mt-2 btn-primary">
          Salva
        </button>
      </div>

      <div className="flex justify-end mb-2">
        <button onClick={delAllFiltered} disabled={!hasFilter || bulkBusy}
          title={hasFilter ? '' : 'Imposta almeno un filtro per abilitare la cancellazione in blocco'}
          className="btn-secondary !text-danger whitespace-nowrap">
          {bulkBusy ? 'Eliminazione...' : 'Elimina tutti i filtrati'}
        </button>
      </div>

      <div className="bg-white rounded-card shadow-card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
              <th className="py-2.5 px-4 text-left font-medium">Codice Articolo</th>
              <th className="py-2.5 px-4 text-left font-medium">Categoria</th>
              <th className="py-2.5 px-4 text-left font-medium">Area</th>
              <th className="py-2.5 px-4" />
            </tr>
            <tr className="border-b border-line">
              <th className="px-4 pb-2">
                <input value={fCodice} onChange={e => onFilterChange({ codice: e.target.value })} placeholder="Filtra..."
                  className="input !px-2.5 !py-1.5 !text-xs font-normal min-w-[6.5rem]" />
              </th>
              <th className="px-4 pb-2">
                <select value={fCategoria} onChange={e => onFilterChange({ categoria: e.target.value })}
                  className="input !px-2.5 !py-1.5 !text-xs font-normal min-w-[6.5rem]">
                  <option value="">— Tutte —</option>
                  <option value={EMPTY_FILTER_VALUE}>(vuoto)</option>
                  {categorie.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                </select>
              </th>
              <th className="px-4 pb-2">
                <select value={fArea} onChange={e => onFilterChange({ area: e.target.value })}
                  className="input !px-2.5 !py-1.5 !text-xs font-normal min-w-[6.5rem]">
                  <option value="">— Tutte —</option>
                  <option value={EMPTY_FILTER_VALUE}>(vuoto)</option>
                  {areas.map(a => <option key={a.id} value={a.description}>{a.description}</option>)}
                </select>
              </th>
              <th className="px-4 pb-2" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={4}><EmptyState title="Nessun codice trovato" /></td></tr>
            )}
            {rows.map(r => (
              <tr key={r.codice_articolo} className="border-b border-stone-100 hover:bg-accent-soft/50">
                <td className="py-2 px-4 font-mono">{r.codice_articolo}</td>
                <td className="py-2 px-4">{r.categoria ?? <span className="text-stone-300">–</span>}</td>
                <td className="py-2 px-4">{r.area_description ?? <span className="text-stone-300">–</span>}</td>
                <td className="py-2 px-4 text-right">
                  <button onClick={() => delRow(r.codice_articolo)} className="text-xs text-danger hover:text-danger">Elimina</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 500 && (
          <p className="text-xs text-muted px-4 py-2 border-t border-stone-100">
            Mostrando i primi 500 risultati — usa la ricerca per affinare.
          </p>
        )}
      </div>
      {dialog}
    </div>
  );
}

// ─── Regole parole chiave ──────────────────────────────────────────────────────

function TabRegole() {
  const [rules,    setRules]    = useState<ProdKeywordRule[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [busy,     setBusy]     = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Filtri per colonna (Prefisso, Categoria, Caratteristica, Modo, Note) —
  // combinati in AND, non un'unica ricerca su tutti i campi. Client-side:
  // questa tabella si carica sempre per intero, senza cap lato server.
  const [fPrefisso,  setFPrefisso]  = useState('');
  const [fCategoria, setFCategoria] = useState('');
  const [fCaratt,    setFCaratt]    = useState('');
  const [fModo,      setFModo]      = useState('');
  const [fNote,      setFNote]      = useState('');

  const [modo,        setModo]        = useState<ProdKeywordMode>('simple');
  const [prefisso,    setPrefisso]    = useState('');
  const [categoria,   setCategoria]   = useState('');
  const [caratt,      setCaratt]      = useState('');
  const [parolaCh,    setParolaCh]    = useState('');
  const [ancora,      setAncora]      = useState('');
  const [obiettivo,   setObiettivo]   = useState('');
  const [cercaColore, setCercaColore] = useState(false);
  const [distanza,    setDistanza]    = useState('20');
  const [note,        setNote]        = useState('');

  const { confirm, dialog } = useConfirmDialog();
  const load = useCallback(() => {
    api.get<ProdKeywordRule[]>('/api/prod/keyword-rules').then(setRules).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function add() {
    if (!categoria.trim() || !caratt.trim()) return;
    setBusy(true);
    try {
      const noteVal = note.trim() || undefined;
      const body = modo === 'simple'
        ? { modo, prefissoCommessa: prefisso.trim(), categoria: categoria.trim(), caratteristicaDerivata: caratt.trim(), parolaChiave: parolaCh.trim(), note: noteVal }
        : {
            modo, prefissoCommessa: prefisso.trim(), categoria: categoria.trim(), caratteristicaDerivata: caratt.trim(),
            parolaAncora: ancora.trim(), obiettivoDaColori: cercaColore,
            ...(cercaColore ? {} : { parolaObiettivo: obiettivo.trim() }),
            distanzaMaxCaratteri: parseInt(distanza) || 1, note: noteVal,
          };
      await api.post<ProdKeywordRule>('/api/prod/keyword-rules', body);
      setPrefisso(''); setCategoria(''); setCaratt(''); setParolaCh(''); setAncora(''); setObiettivo(''); setCercaColore(false); setNote('');
      load();
    } finally { setBusy(false); }
  }

  async function toggleActive(r: ProdKeywordRule) {
    await api.put(`/api/prod/keyword-rules/${r.id}/active`, { active: !r.active });
    load();
  }

  // ─── Modifica in linea, direttamente nella riga della tabella ──────────────
  // (invece di ricaricare i valori nel form grande sopra, che è pensato solo
  // per aggiungere regole nuove).
  interface EditRowState {
    id: number; modo: ProdKeywordMode; prefisso: string; categoria: string; caratt: string;
    parolaCh: string; ancora: string; obiettivo: string; cercaColore: boolean; distanza: string; note: string;
  }
  const [editRow,  setEditRow]  = useState<EditRowState | null>(null);
  const [editBusy, setEditBusy] = useState(false);

  function startEditRow(r: ProdKeywordRule) {
    setEditRow({
      id: r.id, modo: r.modo,
      prefisso: r.prefisso_commessa ?? '', categoria: r.categoria, caratt: r.caratteristica_derivata,
      parolaCh: r.parola_chiave ?? '', ancora: r.parola_ancora ?? '', obiettivo: r.parola_obiettivo ?? '',
      cercaColore: r.obiettivo_da_colori,
      distanza: r.distanza_max_caratteri != null ? String(r.distanza_max_caratteri) : '20',
      note: r.note ?? '',
    });
  }

  function updateEditRow(patch: Partial<EditRowState>) {
    setEditRow(prev => prev ? { ...prev, ...patch } : prev);
  }

  async function saveEditRow() {
    if (!editRow || !editRow.categoria.trim() || !editRow.caratt.trim()) return;
    setEditBusy(true);
    try {
      const noteVal = editRow.note.trim() || undefined;
      const body = editRow.modo === 'simple'
        ? { modo: editRow.modo, prefissoCommessa: editRow.prefisso.trim(), categoria: editRow.categoria.trim(), caratteristicaDerivata: editRow.caratt.trim(), parolaChiave: editRow.parolaCh.trim(), note: noteVal }
        : {
            modo: editRow.modo, prefissoCommessa: editRow.prefisso.trim(), categoria: editRow.categoria.trim(), caratteristicaDerivata: editRow.caratt.trim(),
            parolaAncora: editRow.ancora.trim(), obiettivoDaColori: editRow.cercaColore,
            ...(editRow.cercaColore ? {} : { parolaObiettivo: editRow.obiettivo.trim() }),
            distanzaMaxCaratteri: parseInt(editRow.distanza) || 1, note: noteVal,
          };
      await api.put<ProdKeywordRule>(`/api/prod/keyword-rules/${editRow.id}`, body);
      setEditRow(null);
      load();
    } finally { setEditBusy(false); }
  }

  async function del(id: number) {
    await api.delete(`/api/prod/keyword-rules/${id}`);
    load();
  }

  const modoLabel = (m: ProdKeywordMode) => m === 'simple' ? 'Una parola' : 'Due parole vicine';

  // Opzioni dei menu a tendina: i valori distinti effettivamente presenti
  // nella tabella (caricata per intero, senza cap lato server).
  const prefissoOptions  = useMemo(() => [...new Set(rules.map(r => r.prefisso_commessa).filter((v): v is string => !!v))].sort(), [rules]);
  const categoriaOptions = useMemo(() => [...new Set(rules.map(r => r.categoria))].sort(), [rules]);
  const carattOptions    = useMemo(() => [...new Set(rules.map(r => r.caratteristica_derivata))].sort(), [rules]);
  const noteOptions      = useMemo(() => [...new Set(rules.map(r => r.note).filter((v): v is string => !!v))].sort(), [rules]);

  const hasFilter = !!(fPrefisso || fCategoria || fCaratt || fModo || fNote);

  const filteredRules = useMemo(() => rules.filter(r => {
    if (fPrefisso  && (r.prefisso_commessa ?? '') !== fPrefisso)  return false;
    if (fCategoria && r.categoria !== fCategoria)                 return false;
    if (fCaratt    && r.caratteristica_derivata !== fCaratt)      return false;
    if (fNote      && (r.note ?? '') !== fNote)                   return false;
    if (fModo      && r.modo !== fModo)                           return false;
    return true;
  }), [rules, fPrefisso, fCategoria, fCaratt, fModo, fNote]);

  // Elimina in blocco tutte le regole visibili con i filtri correnti — solo
  // quelle caricate in memoria, ma qui non c'è un cap lato server (a
  // differenza di Categoria - Area) quindi coincide sempre con "tutte quelle
  // che matchano". Richiede almeno un filtro per evitare di svuotare
  // l'intera tabella per errore.
  async function delAllFiltered() {
    if (!hasFilter || filteredRules.length === 0) return;
    if (!(await confirm({ title: `Eliminare TUTTE le ${filteredRules.length} regole che corrispondono ai filtri impostati?`, message: 'L’azione non è reversibile.', confirmLabel: 'Elimina', danger: true }))) return;
    setBulkBusy(true);
    try {
      await Promise.all(filteredRules.map(r => api.delete(`/api/prod/keyword-rules/${r.id}`)));
      load();
    } finally {
      setBulkBusy(false);
    }
  }

  if (loading) return <p className="text-muted">Caricamento...</p>;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-line rounded-card p-4 space-y-3">
        <div>
          <p className="text-xs text-muted mb-1.5">Come vuoi cercare nella descrizione dell&apos;articolo?</p>
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="radio" checked={modo === 'simple'} onChange={() => setModo('simple')} /> Una sola parola
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="radio" checked={modo === 'proximity'} onChange={() => setModo('proximity')} /> Due parole vicine tra loro
            </label>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <input value={prefisso} onChange={e => setPrefisso(e.target.value)} placeholder="Per quali commesse (vuoto = tutte)"
            title="Es. FL per applicare la regola solo alle commesse che iniziano con FL. Vuoto = si applica a tutte."
            className="input" />
          <input value={categoria} onChange={e => setCategoria(e.target.value)} placeholder="Categoria (es. PARAURTI)"
            title="Il gruppo/componente a cui appartiene questa regola"
            className="input" />
          <input value={caratt} onChange={e => setCaratt(e.target.value)} placeholder="Cosa scrivere se trova la parola"
            title="Il testo che compare nel foglio quando la regola trova un riscontro (es. Pelle nera)"
            className="input" />
        </div>

        {modo === 'simple' ? (
          <input value={parolaCh} onChange={e => setParolaCh(e.target.value)} placeholder="Parola da cercare nella descrizione"
            className="input" />
        ) : (
          <div className="space-y-2">
            <label className="flex items-center gap-1.5 text-sm cursor-pointer">
              <input type="checkbox" checked={cercaColore} onChange={e => setCercaColore(e.target.checked)} />
              Invece della seconda parola, cerca un colore qualsiasi (quelli della tab &quot;Colori&quot;)
            </label>
            <div className="grid grid-cols-3 gap-2">
              <input value={ancora} onChange={e => setAncora(e.target.value)} placeholder="Prima parola da cercare"
                className="input" />
              {cercaColore ? (
                <div className="border border-dashed border-line rounded-ctl px-3 py-2 text-sm text-muted flex items-center">
                  un colore qualsiasi
                </div>
              ) : (
                <input value={obiettivo} onChange={e => setObiettivo(e.target.value)} placeholder="Seconda parola da cercare"
                  className="input" />
              )}
              <input value={distanza} onChange={e => setDistanza(e.target.value)} type="number" min={1} placeholder="Distanza massima (caratteri)"
                title="Quanto lontano può essere la seconda parola dalla prima, in numero di caratteri"
                className="input" />
            </div>
          </div>
        )}

        <input value={note} onChange={e => setNote(e.target.value)} placeholder="Note (es. LIVREA A SCELTA - VEDERE FIGURINO)"
          className="input" />

        <div className="flex items-center gap-2">
          <button onClick={add} disabled={busy}
            className="btn-primary">
            Aggiungi regola
          </button>
          <ExcelImportButton
            endpoint="/api/prod/keyword-rules/import-excel"
            onDone={load}
            label="Carica da Excel (Prefisso, Categoria, Significato, Note, Parola Chiave [simple] · Parola Ancora, Distanza Max Caratteri + Parola Obiettivo oppure Cerca Colore [prossimità])"
          />
        </div>
      </div>

      <div className="flex justify-end">
        <button onClick={delAllFiltered} disabled={!hasFilter || bulkBusy || filteredRules.length === 0}
          title={hasFilter ? '' : 'Imposta almeno un filtro per abilitare la cancellazione in blocco'}
          className="btn-secondary !text-danger whitespace-nowrap">
          {bulkBusy ? 'Eliminazione...' : 'Elimina tutti i filtrati'}
        </button>
      </div>

      <div className="bg-white rounded-card shadow-card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
              <th className="py-2.5 px-4 text-left font-medium">Per commesse</th>
              <th className="py-2.5 px-4 text-left font-medium">Categoria</th>
              <th className="py-2.5 px-4 text-left font-medium">Cosa scrive</th>
              <th className="py-2.5 px-4 text-left font-medium">Tipo ricerca</th>
              <th className="py-2.5 px-4 text-left font-medium">Parola da cercare</th>
              <th className="py-2.5 px-4 text-left font-medium">Prima parola</th>
              <th className="py-2.5 px-4 text-left font-medium">Seconda parola</th>
              <th className="py-2.5 px-4 text-left font-medium">Distanza massima</th>
              <th className="py-2.5 px-4 text-center font-medium">Cerca un colore</th>
              <th className="py-2.5 px-4 text-left font-medium">Note</th>
              <th className="py-2.5 px-4 text-center font-medium">Attiva</th>
              <th className="py-2.5 px-4" />
            </tr>
            <tr className="border-b border-line">
              <th className="px-4 pb-2">
                <select value={fPrefisso} onChange={e => setFPrefisso(e.target.value)}
                  className="input !px-2.5 !py-1.5 !text-xs font-normal min-w-[6.5rem]">
                  <option value="">— Tutti —</option>
                  {prefissoOptions.map(v => <option key={v} value={v}>{v}</option>)}
                </select>
              </th>
              <th className="px-4 pb-2">
                <select value={fCategoria} onChange={e => setFCategoria(e.target.value)}
                  className="input !px-2.5 !py-1.5 !text-xs font-normal min-w-[6.5rem]">
                  <option value="">— Tutte —</option>
                  {categoriaOptions.map(v => <option key={v} value={v}>{v}</option>)}
                </select>
              </th>
              <th className="px-4 pb-2">
                <select value={fCaratt} onChange={e => setFCaratt(e.target.value)}
                  className="input !px-2.5 !py-1.5 !text-xs font-normal min-w-[6.5rem]">
                  <option value="">— Tutte —</option>
                  {carattOptions.map(v => <option key={v} value={v}>{v}</option>)}
                </select>
              </th>
              <th className="px-4 pb-2">
                <select value={fModo} onChange={e => setFModo(e.target.value)}
                  className="input !px-2.5 !py-1.5 !text-xs font-normal min-w-[6.5rem]">
                  <option value="">— Tutti —</option>
                  <option value="simple">Una parola</option>
                  <option value="proximity">Due parole vicine</option>
                </select>
              </th>
              <th className="px-4 pb-2" />
              <th className="px-4 pb-2" />
              <th className="px-4 pb-2" />
              <th className="px-4 pb-2" />
              <th className="px-4 pb-2" />
              <th className="px-4 pb-2">
                <select value={fNote} onChange={e => setFNote(e.target.value)}
                  className="input !px-2.5 !py-1.5 !text-xs font-normal min-w-[6.5rem]">
                  <option value="">— Tutte —</option>
                  {noteOptions.map(v => <option key={v} value={v}>{v}</option>)}
                </select>
              </th>
              <th className="px-4 pb-2" />
              <th className="px-4 pb-2" />
            </tr>
          </thead>
          <tbody>
            {filteredRules.length === 0 && (
              <tr><td colSpan={12}><EmptyState title="Nessuna regola" /></td></tr>
            )}
            {filteredRules.map(r => {
              if (editRow && editRow.id === r.id) {
                const cell = 'input !px-1.5 !py-1 !text-xs';
                return (
                  <tr key={r.id} className="border-b border-stone-100 bg-accent-soft">
                    <td className="py-2 px-2">
                      <input value={editRow.prefisso} onChange={e => updateEditRow({ prefisso: e.target.value })}
                        placeholder="tutte" className={cell} />
                    </td>
                    <td className="py-2 px-2">
                      <input value={editRow.categoria} onChange={e => updateEditRow({ categoria: e.target.value })} className={cell} />
                    </td>
                    <td className="py-2 px-2">
                      <input value={editRow.caratt} onChange={e => updateEditRow({ caratt: e.target.value })} className={cell} />
                    </td>
                    <td className="py-2 px-2">
                      <select value={editRow.modo} onChange={e => updateEditRow({ modo: e.target.value as ProdKeywordMode })} className={cell}>
                        <option value="simple">Una parola</option>
                        <option value="proximity">Due parole vicine</option>
                      </select>
                    </td>
                    <td className="py-2 px-2">
                      {editRow.modo === 'simple' ? (
                        <input value={editRow.parolaCh} onChange={e => updateEditRow({ parolaCh: e.target.value })} className={cell} />
                      ) : <span className="text-stone-300">–</span>}
                    </td>
                    <td className="py-2 px-2">
                      {editRow.modo === 'proximity' ? (
                        <input value={editRow.ancora} onChange={e => updateEditRow({ ancora: e.target.value })} className={cell} />
                      ) : <span className="text-stone-300">–</span>}
                    </td>
                    <td className="py-2 px-2">
                      {editRow.modo === 'proximity' && !editRow.cercaColore ? (
                        <input value={editRow.obiettivo} onChange={e => updateEditRow({ obiettivo: e.target.value })} className={cell} />
                      ) : editRow.modo === 'proximity' ? (
                        <span className="italic text-muted text-xs">colore</span>
                      ) : <span className="text-stone-300">–</span>}
                    </td>
                    <td className="py-2 px-2">
                      {editRow.modo === 'proximity' ? (
                        <input value={editRow.distanza} onChange={e => updateEditRow({ distanza: e.target.value })}
                          type="number" min={1} className={cell} />
                      ) : <span className="text-stone-300">–</span>}
                    </td>
                    <td className="py-2 px-2 text-center">
                      {editRow.modo === 'proximity' ? (
                        <input type="checkbox" checked={editRow.cercaColore} onChange={e => updateEditRow({ cercaColore: e.target.checked })} />
                      ) : <span className="text-stone-300">–</span>}
                    </td>
                    <td className="py-2 px-2">
                      <input value={editRow.note} onChange={e => updateEditRow({ note: e.target.value })} className={cell} />
                    </td>
                    <td className="py-2 px-4 text-center">
                      <input type="checkbox" checked={r.active} onChange={() => toggleActive(r)} />
                    </td>
                    <td className="py-2 px-4 text-right whitespace-nowrap">
                      <button onClick={saveEditRow} disabled={editBusy} className="btn-primary !px-3 !py-1 !text-xs mr-2">
                        Salva
                      </button>
                      <button onClick={() => setEditRow(null)} className="text-xs text-muted hover:text-ink-700">Annulla</button>
                    </td>
                  </tr>
                );
              }
              return (
                <tr key={r.id} className="border-b border-stone-100 hover:bg-accent-soft/50">
                  <td className="py-2 px-4 font-mono">{r.prefisso_commessa || <span className="italic text-muted">tutte</span>}</td>
                  <td className="py-2 px-4">{r.categoria}</td>
                  <td className="py-2 px-4">{r.caratteristica_derivata}</td>
                  <td className="py-2 px-4 text-muted">{modoLabel(r.modo)}</td>
                  <td className="py-2 px-4 text-muted">{r.parola_chiave ?? <span className="text-stone-300">–</span>}</td>
                  <td className="py-2 px-4 text-muted">{r.parola_ancora ?? <span className="text-stone-300">–</span>}</td>
                  <td className="py-2 px-4 text-muted">
                    {r.modo === 'proximity' && r.obiettivo_da_colori
                      ? <span className="italic">qualsiasi colore attivo</span>
                      : r.parola_obiettivo ?? <span className="text-stone-300">–</span>}
                  </td>
                  <td className="py-2 px-4 text-muted">{r.distanza_max_caratteri ?? <span className="text-stone-300">–</span>}</td>
                  <td className="py-2 px-4 text-center text-muted">
                    {r.modo === 'proximity' ? (r.obiettivo_da_colori ? 'Sì' : 'No') : <span className="text-stone-300">–</span>}
                  </td>
                  <td className="py-2 px-4 text-muted max-w-[200px] truncate" title={r.note ?? ''}>{r.note ?? '–'}</td>
                  <td className="py-2 px-4 text-center">
                    <input type="checkbox" checked={r.active} onChange={() => toggleActive(r)} />
                  </td>
                  <td className="py-2 px-4 text-right whitespace-nowrap">
                    <button onClick={() => startEditRow(r)} className="text-xs text-accent-ink hover:text-accent-ink mr-3">Modifica</button>
                    <button onClick={() => del(r.id)} className="text-xs text-danger hover:text-danger">Elimina</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {dialog}
    </div>
  );
}

// ─── Parole chiave colore ──────────────────────────────────────────────────────

function TabColori() {
  const [rows,     setRows]     = useState<ProdColorKeyword[]>([]);
  const [keyword,  setKeyword]  = useState('');
  const [color,    setColor]    = useState('');
  const [priority, setPriority] = useState('50');
  const [loading,  setLoading]  = useState(true);
  const [busy,     setBusy]     = useState(false);

  const [settings,     setSettings]     = useState<ProdColorSettings | null>(null);
  const [rangeStart,   setRangeStart]   = useState('');
  const [rangeEnd,     setRangeEnd]     = useState('');
  const [rangeBusy,    setRangeBusy]    = useState(false);

  const load = useCallback(() => {
    Promise.all([
      api.get<ProdColorKeyword[]>('/api/prod/color-keywords'),
      api.get<ProdColorSettings>('/api/prod/color-settings'),
    ]).then(([r, s]) => {
      setRows(r);
      setSettings(s);
      setRangeStart(String(s.searchStart));
      setRangeEnd(String(s.searchEnd));
    }).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function add() {
    if (!keyword.trim() || !color.trim()) return;
    setBusy(true);
    try {
      await api.post('/api/prod/color-keywords', {
        keyword: keyword.trim(), color: color.trim(),
        priority: priority.trim() ? parseInt(priority, 10) : undefined,
      });
      setKeyword(''); setColor(''); setPriority('50'); load();
    } finally { setBusy(false); }
  }

  async function toggleActive(r: ProdColorKeyword) {
    await api.put(`/api/prod/color-keywords/${r.id}/active`, { active: !r.active });
    load();
  }

  async function savePriority(r: ProdColorKeyword, value: string) {
    const n = parseInt(value, 10);
    if (!Number.isInteger(n) || n === r.priority) return;
    await api.put(`/api/prod/color-keywords/${r.id}/priority`, { priority: n });
    load();
  }

  async function del(id: number) {
    await api.delete(`/api/prod/color-keywords/${id}`);
    load();
  }

  async function saveRange() {
    const start = parseInt(rangeStart, 10);
    const end   = parseInt(rangeEnd, 10);
    if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) return;
    setRangeBusy(true);
    try {
      await api.put('/api/prod/color-settings', { searchStart: start, searchEnd: end });
      load();
    } finally { setRangeBusy(false); }
  }

  if (loading) return <p className="text-muted">Caricamento...</p>;

  return (
    <div className="space-y-4">
      <div className="bg-accent-soft rounded-ctl p-3">
        <p className="text-xs text-accent-ink mb-2">
          Range di caratteri della descrizione in cui cercare le parole chiave colore — <strong>uguale per tutte</strong>.
          Se trova più colori nella stessa descrizione, vince quello con priorità più bassa (vedi tabella sotto).
        </p>
        <div className="flex items-center gap-2">
          <span className="text-sm text-ink-700">Dal carattere</span>
          <input value={rangeStart} onChange={e => setRangeStart(e.target.value)} type="number" min={0}
            className="input !w-20 !px-2.5 !py-1.5" />
          <span className="text-sm text-ink-700">al carattere</span>
          <input value={rangeEnd} onChange={e => setRangeEnd(e.target.value)} type="number" min={1}
            className="input !w-20 !px-2.5 !py-1.5" />
          <button onClick={saveRange} disabled={rangeBusy}
            className="bg-ink-800 text-white px-3 py-1.5 text-sm rounded-ctl hover:bg-ink-950 disabled:opacity-50 transition-colors">
            Salva
          </button>
          {settings && (
            <span className="text-xs text-muted">
              (attuale: {settings.searchStart}–{settings.searchEnd})
            </span>
          )}
        </div>
      </div>

      <div className="flex gap-2">
        <input value={keyword} onChange={e => setKeyword(e.target.value)} placeholder="Parola chiave"
          className="input flex-1" />
        <input value={color} onChange={e => setColor(e.target.value)} placeholder="Colore"
          className="input flex-1"
          onKeyDown={e => e.key === 'Enter' && add()} />
        <input value={priority} onChange={e => setPriority(e.target.value)} type="number" placeholder="Priorità" title="Priorità (0 = massima, vince sulle altre)"
          className="border border-line rounded-ctl px-3 py-2 text-sm w-24 focus:outline-none focus:ring-2 focus:ring-accent/30"
          onKeyDown={e => e.key === 'Enter' && add()} />
        <button onClick={add} disabled={busy}
          className="btn-primary">
          Aggiungi
        </button>
      </div>

      <ExcelImportButton endpoint="/api/prod/color-keywords/import-excel" onDone={load} label="Carica da Excel (Parola Chiave, Colore, Priorità opzionale)" />

      <div className="bg-white rounded-card shadow-card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
              <th className="py-2.5 px-4 text-left font-medium">Parola chiave</th>
              <th className="py-2.5 px-4 text-left font-medium">Colore</th>
              <th className="py-2.5 px-4 text-left font-medium">Priorità</th>
              <th className="py-2.5 px-4 text-center font-medium">Attiva</th>
              <th className="py-2.5 px-4" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={5}><EmptyState title="Nessuna parola chiave" /></td></tr>
            )}
            {rows.map(r => (
              <tr key={r.id} className="border-b border-stone-100 hover:bg-accent-soft/50">
                <td className="py-2 px-4">{r.keyword}</td>
                <td className="py-2 px-4">{r.color}</td>
                <td className="py-2 px-4">
                  <input type="number" defaultValue={r.priority} onBlur={e => savePriority(r, e.target.value)}
                    className="border border-line rounded-ctl px-2 py-1 text-sm w-20 focus:outline-none focus:ring-2 focus:ring-accent/30" />
                </td>
                <td className="py-2 px-4 text-center">
                  <input type="checkbox" checked={r.active} onChange={() => toggleActive(r)} />
                </td>
                <td className="py-2 px-4 text-right">
                  <button onClick={() => del(r.id)} className="text-xs text-danger hover:text-danger">Elimina</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─── Attributi BC ──────────────────────────────────────────────────────────────

function TabAttributi() {
  const [rows,    setRows]    = useState<ProdItemAttributeLabel[]>([]);
  const [edits,   setEdits]   = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    api.get<ProdItemAttributeLabel[]>('/api/prod/item-attribute-labels').then(setRows).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function save(id: number) {
    const label = edits[id];
    if (!label || !label.trim()) return;
    await api.put(`/api/prod/item-attribute-labels/${id}`, { categoriaLabel: label.trim(), active: true });
    load();
  }

  async function toggleActive(r: ProdItemAttributeLabel) {
    await api.put(`/api/prod/item-attribute-labels/${r.item_attribute_id}`, { categoriaLabel: r.categoria_label, active: !r.active });
    load();
  }

  if (loading) return <p className="text-muted">Caricamento...</p>;

  return (
    <div>
      <p className="text-sm text-muted mb-4">
        Tutti gli Item Attribute ID trovati in Business Central vengono importati automaticamente
        (sincronizzazione &quot;Attributi BC&quot;). Qui assegni il nome di categoria da mostrare nel foglio di lavoro.
      </p>
      <div className="mb-4">
        <ExcelImportButton endpoint="/api/prod/item-attribute-labels/import-excel" onDone={load} label="Carica da Excel (Item Attribute ID, Nome Categoria)" />
      </div>
      <div className="bg-white rounded-card shadow-card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
              <th className="py-2.5 px-4 text-left font-medium">Item Attribute ID</th>
              <th className="py-2.5 px-4 text-left font-medium">Nome categoria</th>
              <th className="py-2.5 px-4 text-center font-medium">Attivo</th>
              <th className="py-2.5 px-4" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={4}><EmptyState title="Nessun attributo sincronizzato ancora" /></td></tr>
            )}
            {rows.map(r => (
              <tr key={r.item_attribute_id} className="border-b border-stone-100 hover:bg-accent-soft/50">
                <td className="py-2 px-4 font-mono">{r.item_attribute_id}</td>
                <td className="py-2 px-4">
                  <input
                    value={edits[r.item_attribute_id] ?? r.categoria_label}
                    onChange={e => setEdits(prev => ({ ...prev, [r.item_attribute_id]: e.target.value }))}
                    className="border border-line rounded-ctl px-2 py-1 text-sm w-64 focus:outline-none focus:ring-2 focus:ring-accent/30"
                  />
                </td>
                <td className="py-2 px-4 text-center">
                  <input type="checkbox" checked={r.active} onChange={() => toggleActive(r)} />
                </td>
                <td className="py-2 px-4 text-right">
                  <button onClick={() => save(r.item_attribute_id)} className="text-xs text-accent-ink hover:text-accent-ink">Salva</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─── Caratteristiche manuali ────────────────────────────────────────────────────

function TabManuali() {
  const [rows,      setRows]      = useState<ProdArticleInfo[]>([]);
  const [codice,     setCodice]     = useState('');
  const [modello,    setModello]    = useState('');
  const [categoria,  setCategoria]  = useState('');
  const [caratt,     setCaratt]     = useState('');
  const [loading,    setLoading]    = useState(true);
  const [busy,       setBusy]       = useState(false);

  const load = useCallback(() => {
    api.get<ProdArticleInfo[]>('/api/prod/article-info').then(setRows).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function add() {
    if (!codice.trim() || !categoria.trim() || !caratt.trim()) return;
    setBusy(true);
    try {
      await api.post('/api/prod/article-info', {
        codiceArticolo: codice.trim(), modello: modello.trim() || undefined,
        categoria: categoria.trim(), caratteristicheManuali: caratt.trim(),
      });
      setCodice(''); setModello(''); setCategoria(''); setCaratt(''); load();
    } finally { setBusy(false); }
  }

  async function del(id: number) {
    await api.delete(`/api/prod/article-info/${id}`);
    load();
  }

  if (loading) return <p className="text-muted">Caricamento...</p>;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-line rounded-card p-4 space-y-2">
        <p className="text-xs text-muted">
          Categoria e caratteristiche possono contenere più valori separati da virgola —
          si applicano a tutte le commesse dell&apos;articolo.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <input value={codice} onChange={e => setCodice(e.target.value)} placeholder="Codice articolo"
            className="input" />
          <input value={modello} onChange={e => setModello(e.target.value)} placeholder="Modello (opzionale)"
            className="input" />
        </div>
        <input value={categoria} onChange={e => setCategoria(e.target.value)} placeholder="Categoria/e (separate da virgola)"
          className="input" />
        <input value={caratt} onChange={e => setCaratt(e.target.value)} placeholder="Caratteristica/che (separate da virgola)"
          className="input" />
        <div className="flex items-center gap-2">
          <button onClick={add} disabled={busy}
            className="btn-primary">
            Aggiungi
          </button>
          <ExcelImportButton
            endpoint="/api/prod/article-info/import-excel"
            onDone={load}
            label="Carica da Excel (Codice Articolo, Modello, Categoria, Caratteristiche Manuali)"
          />
        </div>
      </div>

      <div className="bg-white rounded-card shadow-card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
              <th className="py-2.5 px-4 text-left font-medium">Codice</th>
              <th className="py-2.5 px-4 text-left font-medium">Modello</th>
              <th className="py-2.5 px-4 text-left font-medium">Categoria</th>
              <th className="py-2.5 px-4 text-left font-medium">Caratteristiche</th>
              <th className="py-2.5 px-4" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={5}><EmptyState title="Nessuna caratteristica manuale" /></td></tr>
            )}
            {rows.map(r => (
              <tr key={r.id} className="border-b border-stone-100 hover:bg-accent-soft/50">
                <td className="py-2 px-4 font-mono">{r.codice_articolo}</td>
                <td className="py-2 px-4">{r.modello ?? '–'}</td>
                <td className="py-2 px-4">{r.categoria ?? '–'}</td>
                <td className="py-2 px-4">{r.caratteristiche_manuali ?? '–'}</td>
                <td className="py-2 px-4 text-right">
                  <button onClick={() => del(r.id)} className="text-xs text-danger hover:text-danger">Elimina</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─── Ordine categorie nel foglio ───────────────────────────────────────────────
// Le colonne del foglio (una per categoria: PARAURTI, COLORE, ecc.) sono in
// ordine alfabetico di default — qui si può impostare un ordine a piacere
// con le freccette. Salva l'intera lista come ordine (0, 1, 2...); chi non
// tocca questa tab non cambia nulla (nessun ordine salvato = alfabetico).

function TabOrdineCategorie() {
  const [categorie, setCategorie] = useState<ProdCategoryOrder[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [busy,      setBusy]      = useState(false);
  const [saved,     setSaved]     = useState(false);

  const load = useCallback(() => {
    api.get<ProdCategoryOrder[]>('/api/prod/category-order').then(setCategorie).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  function move(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= categorie.length) return;
    setSaved(false);
    setCategorie(prev => {
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function salva() {
    setBusy(true);
    try {
      await api.put('/api/prod/category-order', { categorie: categorie.map(c => c.categoria) });
      setSaved(true);
      load();
    } finally { setBusy(false); }
  }

  if (loading) return <p className="text-muted">Caricamento...</p>;

  return (
    <div>
      <p className="text-xs text-muted mb-3">
        Usa le freccette per metterle nell&apos;ordine in cui vuoi vederle come colonne nel foglio, poi salva.
        Le categorie senza un ordine impostato restano in fondo, in ordine alfabetico.
      </p>

      <div className="bg-white rounded-card shadow-card divide-y divide-stone-100 mb-4">
        {categorie.length === 0 && <EmptyState title="Nessuna categoria trovata ancora" />}
        {categorie.map((c, i) => (
          <div key={c.categoria} className="px-4 py-2.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted w-6 text-right">{i + 1}</span>
              <span className={`font-medium ${c.categoria === 'X.EXTRA' ? 'text-muted' : 'text-ink-900'}`}>{c.categoria}</span>
            </div>
            <div className="flex gap-1">
              <button onClick={() => move(i, -1)} disabled={i === 0}
                className="btn-secondary !px-2.5 !py-1 disabled:opacity-30">
                ↑
              </button>
              <button onClick={() => move(i, 1)} disabled={i === categorie.length - 1}
                className="btn-secondary !px-2.5 !py-1 disabled:opacity-30">
                ↓
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-3">
        <button onClick={salva} disabled={busy || categorie.length === 0}
          className="btn-primary">
          {busy ? 'Salvataggio...' : 'Salva ordine'}
        </button>
        {saved && <span className="text-sm text-success">Ordine salvato</span>}
      </div>
    </div>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export default function ProduzioneImpostazioniPage() {
  const [tab, setTab] = useState<Tab>('Aree');

  return (
    <div>
      <PageHeader
        back={{ label: 'Programma Produzione', href: '/produzione' }}
        title="Impostazioni"
        description="Aree, categorie, parole chiave e colori del foglio di produzione."
      />

      <Tabs tabs={TABS} value={tab} onChange={setTab} />

      {tab === 'Aree' && <TabAree />}
      {tab === 'Categoria - Area' && <TabCategoriaArea />}
      {tab === 'Regole Parole Chiave' && <TabRegole />}
      {tab === 'Colori' && <TabColori />}
      {tab === 'Attributi BC' && <TabAttributi />}
      {tab === 'Caratteristiche Manuali' && <TabManuali />}
      {tab === 'Ordine Categorie' && <TabOrdineCategorie />}
    </div>
  );
}
