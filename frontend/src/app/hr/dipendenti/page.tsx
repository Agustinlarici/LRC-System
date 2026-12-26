'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import * as XLSX from 'xlsx';
import { useAuth } from '@/lib/auth';
import { fmtMatricola } from '@/lib/utils';
import type { HrEmployee, HrDepartment, HrPlant, HrContractCompany, HrEmployeeTag } from '@/types';
import { ImportExcelButton, type ImportExcelHandle, type ImportResult, type ImportIssue } from '@/components/ui/ImportExcelButton';
import { runCessazioniImport } from './cessazioniImport';
import { CessazioniAnteprimaModal } from './CessazioniAnteprimaModal';
import { runOstiImport } from './ostiImport';
import { NewEmployeeModal } from './NewEmployeeModal';
import { TagsSettingsModal } from './TagsSettingsModal';
import { PlantsSettingsModal } from './PlantsSettingsModal';
import { DiscrepanzeContrattiModal } from './DiscrepanzeContrattiModal';
import { ContrattiMancantiModal } from './ContrattiMancantiModal';
import { usePromptDialog, useChoiceDialog, useConfirmDialog, SKIP_ALL } from '@/components/ui/PromptDialog';
import { tagDotStyle } from '@/lib/tagColors';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge, type Tone } from '@/components/ui/StatusBadge';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { MultiSelectDropdown } from '@/components/ui/MultiSelectDropdown';
import { Modal } from '@/components/ui/Modal';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

// Etichette complete (anche legacy) per il badge di stato — usate ovunque uno stato
// vada mostrato. Il set selezionabile per nuovi stati è più ristretto: vedi STATO_FILTER_OPTIONS.
const STATO_LABEL: Record<string, string> = {
  attivo: 'Attivo', aspettativa: 'Aspettativa', malattia: 'Malattia',
  maternita_paternita: 'Maternità/Paternità', cessato: 'Cessato',
};
const STATO_TONE: Record<string, Tone> = {
  attivo: 'success', aspettativa: 'warning', malattia: 'danger', maternita_paternita: 'info', cessato: 'neutral',
};
// Stati selezionabili nel filtro: "aspettativa"/"malattia" restano nel database solo
// per chi li aveva già (nessuna migrazione automatica), non sono più impostabili.
const STATO_FILTER_OPTIONS: { value: string; label: string }[] = [
  { value: 'attivo', label: 'Attivo' },
  { value: 'maternita_paternita', label: 'Maternità/Paternità' },
  { value: 'cessato', label: 'Cessato' },
];

// Colonna ⚠ (avvisi dell'import) in testa, solo se almeno una riga in elenco ne ha uno
// ITALIANO / UE / EXTRA UE (come salvato) → testo per l'elenco
const tipoNazLabel = (v: string | null | undefined) => (v === 'ITALIANO' ? 'ITALIA' : (v ?? '').toUpperCase());
const gridCols = (warn: boolean) => (warn ? '24px ' : '') + GRID_COLS;
// Larghezza minima della tabella: somma delle colonne, così righe e intestazione hanno lo stesso sfondo
const TABLE_MIN_WIDTH = 4030;
// Righe tutte della stessa altezza: nel DOM stanno solo quelle visibili (+ un margine), le altre sono
// uno spazio vuoto alto uguale. Con centinaia di schede la pagina era lenta a caricare.
const ROW_H = 50;
const ROW_OVERSCAN = 20;
const ROW_STEP = 10;   // la finestra si sposta a blocchi di 10 righe: meno rendering durante lo scroll
const GRID_COLS = '28px minmax(130px,1fr) minmax(110px,1fr) 90px 56px minmax(100px,1fr) minmax(120px,1fr) '
  + 'minmax(100px,1fr) minmax(100px,1fr) 92px minmax(170px,1.2fr) minmax(170px,1.2fr) minmax(110px,1fr) 60px 64px '
  + 'minmax(120px,1fr) minmax(110px,1fr) minmax(110px,1fr) minmax(120px,1fr) 80px '
  + 'minmax(120px,1fr) minmax(120px,1fr) minmax(110px,1fr) minmax(150px,1.2fr) minmax(150px,1.2fr) 100px 100px 110px 130px 100px 100px 68px 118px';

// Intestazioni esattamente come nell'Excel STR — il parser CSV le trasforma in
// minuscolo con underscore al posto degli spazi (mantiene apostrofi).
const IMPORT_COLUMNS = [
  'COGNOME E NOME', 'MATRICOLA', 'CODICE FISCALE', 'SESSO', 'CATEGORIA', "SOCIETA' CONTRATTO", "NAZIONALITA'",
  'MANSIONE (MICRO)', 'LIVELLO', 'REPARTO', 'PLANT', 'RESPONSABILE', 'MANAGER', 'FUNZIONE AZIENDALE',
  'DATA ASSUNZIONE', 'DATA CESSAZIONE', 'TIPOLOGIA CONTRATTO', "MATERNITA'", 'IN PROVA',
  // facoltative: se mancano o sono vuote non cancellano quanto già inserito nella scheda
  'DATA NASCITA', 'EMAIL', 'INDIRIZZO', 'CITTA', 'PROVINCIA', 'CAP', 'GRUPPO ORARIO',
];

interface MissingPerson { key: string; name: string; contracts: number; suggestions: { id: number; label: string }[]; best: number | null }
// Scelta per ogni persona non trovata: 'new' crea la scheda, 'skip' non importa, numero = collega a quella scheda
type MissingDecision = 'new' | 'skip' | 'later' | number;

// CSV del gestionale paghe: una riga = un contratto interinale
const CONTRACT_COLUMNS = ['MATRICOLA', 'COGNOME', 'NOME', 'QUALIFICA', 'DATA ASSUNZIONE', 'DATA LICENZIAMENTO'];

// Valori riconosciuti come "sì" nella colonna IN PROVA (case-insensitive)
const IN_PROVA_TRUE = new Set(['si', 'sì', 'x', '1', 'true', 'yes']);

// Fasce di matricola per plant, nell'ordine in cui vanno mostrate
const MATRICOLA_BANDS = [
  { label: 'STR1', from: 1,    to: 999 },
  { label: 'STR2', from: 1000, to: 1999 },
  { label: 'STR3', from: 3000, to: 3999 },
  { label: 'STR5', from: 2000, to: 2999 },
];

// gg/mm/aa o gg/mm/aaaa → YYYY-MM-DD (formato date usato nell'Excel STR)
function parseItalianDate(s: string | undefined): string | null {
  if (!s) return null;
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const [, d, mo, yRaw] = m;
  const y = yRaw.length === 2 ? `20${yRaw}` : yRaw;
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

// aaaa-mm-gg (anche con l'ora in coda) → gg-mm-aaaa per la tabella; vuoto → «—»
const dmy = (d: string | null | undefined) => d ? d.slice(0, 10).split('-').reverse().join('-') : '—';

// Evidenzia il menu a scelta multipla quando ha un filtro attivo (come i campi singoli)
const FILTRI_KEY = 'lrc_hr_dipendenti_filtri';

const hl = (sel: string[]) => (sel.length ? '[&>button]:!border-accent [&>button]:ring-2 [&>button]:ring-accent/40' : '');

export default function DipendentiPage() {
  const router = useRouter();
  const { canManage } = useAuth();
  const manage = canManage('hr');

  const [employees,   setEmployees]   = useState<HrEmployee[]>([]);
  const [departments, setDepartments] = useState<HrDepartment[]>([]);
  const [plants,       setPlants]       = useState<HrPlant[]>([]);
  const [companies,    setCompanies]    = useState<HrContractCompany[]>([]);
  const [tags,         setTags]         = useState<HrEmployeeTag[]>([]);
  const [loading,      setLoading]      = useState(true);
  const [fNominativo, setFNominativo] = useState('');
  const [fMatricola, setFMatricola] = useState('');
  const [fMansione, setFMansione] = useState<string[]>([]);
  const [fResp, setFResp] = useState<string[]>([]);
  const [fManager, setFManager] = useState<string[]>([]);
  const [fSesso, setFSesso] = useState<string[]>([]);
  const [fCategoria, setFCategoria] = useState<string[]>([]);
  const [fNazionalita, setFNazionalita] = useState<string[]>([]);
  const [fTipoNaz, setFTipoNaz] = useState<string[]>([]);
  const [fLivello, setFLivello] = useState<string[]>([]);
  const [fTipoContratto, setFTipoContratto] = useState<string[]>([]);
  const [funzioneFilter, setFunzioneFilter] = useState<string[]>([]);
  const [repartoFilter, setRepartoFilter] = useState<string[]>([]);
  const [plantFilter, setPlantFilter] = useState<string[]>([]);
  const [societaFilter, setSocietaFilter] = useState<string[]>([]);
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [inProvaFilter, setInProvaFilter] = useState<'' | 'si' | 'no'>('');
  const [avvisoFilter, setAvvisoFilter] = useState<'' | 'si' | 'no'>('');
  // Filtri delle altre colonne: testo (contiene), elenco (valore esatto) e intervalli di date (dal / al)
  const [showExtraFilters, setShowExtraFilters] = useState(false);
  const [fMese, setFMese] = useState('');
  const [fGiorno, setFGiorno] = useState('');
  const [fEmail, setFEmail] = useState('');
  const [fIndirizzo, setFIndirizzo] = useState('');
  const [fCitta, setFCitta] = useState('');
  const [fCap, setFCap] = useState('');
  const [fNomeOsti, setFNomeOsti] = useState('');
  const [fOstiSync, setFOstiSync] = useState<'' | 'si' | 'no'>('');   // abbinato a Osti (ha il Nome Osti) o no
  const [fProv, setFProv] = useState<string[]>([]);
  const [fGruppo, setFGruppo] = useState<string[]>([]);
  const [fNascitaDa, setFNascitaDa] = useState('');
  const [fNascitaA, setFNascitaA] = useState('');
  const [fAssunzioneDa, setFAssunzioneDa] = useState('');
  const [fAssunzioneA, setFAssunzioneA] = useState('');
  const [fCessazioneDa, setFCessazioneDa] = useState('');
  const [fCessazioneA, setFCessazioneA] = useState('');
  const [statoFilter,   setStatoFilter]   = useState<string[]>(['attivo']);
  const [showFilters,   setShowFilters]   = useState(true);
  const [showNew,       setShowNew]       = useState(false);
  const [showTags,      setShowTags]      = useState(false);
  const [showPlants,    setShowPlants]    = useState(false);
  const [anteprimaCess, setAnteprimaCess] = useState<{ voci: ImportIssue[]; done: (scelte: Set<number> | null) => void } | null>(null);
  const [showDiscrepanze, setShowDiscrepanze] = useState(false);
  const [showMancanti, setShowMancanti] = useState(false);
  const [tagMenuFor,    setTagMenuFor]    = useState<number | null>(null);
  const [showMore,      setShowMore]      = useState(false);
  const [showAvanzate,  setShowAvanzate]  = useState(false);   // sottosezione «Avanzate» del menu Altro
  const importRef = useRef<ImportExcelHandle>(null);
  const contractsRef = useRef<ImportExcelHandle>(null);
  const [tagMenuPos,    setTagMenuPos]    = useState<{ top: number; left: number } | null>(null);
  const [showMatricole, setShowMatricole] = useState(false);
  const [matricoleBands, setMatricoleBands] = useState<{ label: string; from: number; to: number; last: number | null; next: number | null; count: number }[] | null>(null);

  // Prossima matricola per ogni fascia di plant (MATRICOLA_BANDS): ultima usata + 1.
  // Considera tutti i dipendenti, anche cessati, perché una matricola non va riassegnata.
  async function openMatricole() {
    setShowMatricole(true);
    setMatricoleBands(null);
    const res = await fetch(`${BACKEND}/api/hr/employees`, { credentials: 'include' });
    const all: HrEmployee[] = res.ok ? await res.json() : [];
    const bands = MATRICOLA_BANDS.map(b => {
      let last: number | null = null;
      let count = 0;
      for (const e of all) {
        const m = e.matricola?.trim();
        if (!m || !/^\d+$/.test(m)) continue;
        const n = parseInt(m, 10);
        if (n < b.from || n > b.to) continue;
        count++;
        if (last === null || n > last) last = n;
      }
      const candidate = last === null ? b.from : last + 1;
      return { ...b, last, next: candidate <= b.to ? candidate : null, count };
    });
    setMatricoleBands(bands);
  }

  const { ask, dialog: promptDialog } = usePromptDialog();
  const { choose, dialog: choiceDialog } = useChoiceDialog();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  // Finestra con la tabella delle persone del CSV che non sono in anagrafica (import contratti)
  const [missingAsk, setMissingAsk] = useState<MissingPerson[] | null>(null);
  const [missingIgnored, setMissingIgnored] = useState(0);
  const [missingEmployees, setMissingEmployees] = useState<{ id: number; label: string }[]>([]);
  const [missingChoice, setMissingChoice] = useState<Record<string, MissingDecision>>({});
  const missingResolver = useRef<((c: Record<string, MissingDecision> | null) => void) | null>(null);
  const askMissing = (list: MissingPerson[], all: { id: number; label: string }[], ignored: number) => new Promise<Record<string, MissingDecision> | null>(resolve => {
    missingResolver.current = resolve;
    // Preselezione: la scheda suggerita se è una sola e coincide bene, altrimenti in sospeso (creare è una scelta esplicita)
    setMissingChoice(Object.fromEntries(list.map(m => [m.key, m.best ?? 'later' as MissingDecision])));
    setMissingEmployees(all);
    setMissingIgnored(ignored);
    setMissingAsk(list);
  });
  const answerMissing = (c: Record<string, MissingDecision> | null) => { setMissingAsk(null); missingResolver.current?.(c); missingResolver.current = null; };

  // Intestazione "congelata" fuori dall'area che scorre in verticale (invece di
  // position:sticky, che su Chrome dentro un contenitore overflow con bordi arrotondati
  // ha un bug di rendering visibile: righe che sembrano passare sopra l'intestazione).
  // Lo scroll orizzontale dei due blocchi resta sincronizzato via JS.
  const tableRef = useRef<HTMLDivElement>(null);
  const headerScrollRef = useRef<HTMLDivElement>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const [bodyMaxHeight, setBodyMaxHeight] = useState(440);
  useEffect(() => {
    function recompute() {
      if (!tableRef.current || !headerScrollRef.current) return;
      const top = tableRef.current.getBoundingClientRect().top;
      const headerHeight = headerScrollRef.current.getBoundingClientRect().height;
      setBodyMaxHeight(Math.max(200, window.innerHeight - top - headerHeight - 40));
    }
    recompute();
    window.addEventListener('resize', recompute);
    return () => window.removeEventListener('resize', recompute);
  }, [showFilters]);
  const [firstRow, setFirstRow] = useState(0);
  function syncHeaderScroll() {
    if (headerScrollRef.current && bodyScrollRef.current) {
      headerScrollRef.current.scrollLeft = bodyScrollRef.current.scrollLeft;
      const blocco = Math.floor(bodyScrollRef.current.scrollTop / ROW_H / ROW_STEP) * ROW_STEP;
      setFirstRow(prev => (prev === blocco ? prev : blocco));
    }
    if (tagMenuFor !== null) setTagMenuFor(null);
  }

  // Ricarica leggera: solo l'elenco dipendenti, senza far sparire la tabella dietro
  // "Caricamento…" — usata dopo azioni rapide (etichetta, avviso) che non toccano i cataloghi.
  const refreshEmployees = useCallback(async () => {
    const res = await fetch(`${BACKEND}/api/hr/employees`, { credentials: 'include' });
    if (res.ok) setEmployees(await res.json());
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const [empRes, depRes, plantRes, coRes, tagRes] = await Promise.all([
      fetch(`${BACKEND}/api/hr/employees`, { credentials: 'include' }),
      fetch(`${BACKEND}/api/hr/departments`, { credentials: 'include' }),
      fetch(`${BACKEND}/api/hr/plants`, { credentials: 'include' }),
      fetch(`${BACKEND}/api/hr/contract-companies`, { credentials: 'include' }),
      fetch(`${BACKEND}/api/hr/tags`, { credentials: 'include' }),
    ]);
    if (empRes.ok) setEmployees(await empRes.json());
    if (depRes.ok) setDepartments(await depRes.json());
    if (plantRes.ok) setPlants(await plantRes.json());
    if (coRes.ok) setCompanies(await coRes.json());
    if (tagRes.ok) setTags(await tagRes.json());
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  // Filtri ricordati per scheda del browser: aprendo un dipendente e tornando indietro
  // si ritrovano i filtri di prima. Si ripristinano al montaggio e si salvano a ogni cambio.
  const filtriSalvati = {
    fNominativo, fMatricola, fMansione, fResp, fManager, fSesso, fCategoria, fNazionalita, fTipoNaz, fLivello,
    fTipoContratto, funzioneFilter, repartoFilter, plantFilter, societaFilter, tagFilter, inProvaFilter, avvisoFilter,
    fMese, fGiorno, fEmail, fIndirizzo, fCitta, fCap, fNomeOsti, fOstiSync, fProv, fGruppo,
    fNascitaDa, fNascitaA, fAssunzioneDa, fAssunzioneA, fCessazioneDa, fCessazioneA, statoFilter, showExtraFilters,
  };
  const filtriPronti = useRef(false);
  const filtriIniziali = useRef<string | null | undefined>(undefined);   // letti una volta sola (anche con il doppio effetto di React in sviluppo)
  useEffect(() => {
    try {
      if (filtriIniziali.current === undefined) filtriIniziali.current = sessionStorage.getItem(FILTRI_KEY);
      const raw = filtriIniziali.current;
      if (raw) {
        const s = JSON.parse(raw) as Record<string, unknown>;
        const str = (k: string) => (typeof s[k] === 'string' ? (s[k] as string) : undefined);
        const arr = (k: string) => (Array.isArray(s[k]) && (s[k] as unknown[]).every(x => typeof x === 'string') ? (s[k] as string[]) : undefined);
        const sn = (k: string) => (s[k] === 'si' || s[k] === 'no' || s[k] === '' ? (s[k] as '' | 'si' | 'no') : undefined);
        const set = <T,>(v: T | undefined, fn: (x: T) => void) => { if (v !== undefined) fn(v); };
        set(str('fNominativo'), setFNominativo); set(str('fMatricola'), setFMatricola);
        set(arr('fMansione'), setFMansione); set(arr('fResp'), setFResp); set(arr('fManager'), setFManager);
        set(arr('fSesso'), setFSesso); set(arr('fCategoria'), setFCategoria); set(arr('fNazionalita'), setFNazionalita);
        set(arr('fTipoNaz'), setFTipoNaz); set(arr('fLivello'), setFLivello); set(arr('fTipoContratto'), setFTipoContratto);
        set(arr('funzioneFilter'), setFunzioneFilter); set(arr('repartoFilter'), setRepartoFilter);
        set(arr('plantFilter'), setPlantFilter); set(arr('societaFilter'), setSocietaFilter); set(arr('tagFilter'), setTagFilter);
        set(sn('inProvaFilter'), setInProvaFilter); set(sn('avvisoFilter'), setAvvisoFilter); set(sn('fOstiSync'), setFOstiSync);
        set(str('fMese'), setFMese); set(str('fGiorno'), setFGiorno); set(str('fEmail'), setFEmail);
        set(str('fIndirizzo'), setFIndirizzo); set(str('fCitta'), setFCitta); set(str('fCap'), setFCap);
        set(str('fNomeOsti'), setFNomeOsti); set(arr('fProv'), setFProv); set(arr('fGruppo'), setFGruppo);
        set(str('fNascitaDa'), setFNascitaDa); set(str('fNascitaA'), setFNascitaA);
        set(str('fAssunzioneDa'), setFAssunzioneDa); set(str('fAssunzioneA'), setFAssunzioneA);
        set(str('fCessazioneDa'), setFCessazioneDa); set(str('fCessazioneA'), setFCessazioneA);
        set(arr('statoFilter'), setStatoFilter);
        if (typeof s.showExtraFilters === 'boolean') setShowExtraFilters(s.showExtraFilters);
      }
    } catch { /* sessionStorage non disponibile o dato non valido: si parte dai filtri di default */ }
    filtriPronti.current = true;
  }, []);
  useEffect(() => {
    // il primo giro (valori di default) non deve cancellare quelli salvati prima del ripristino
    if (!filtriPronti.current) return;
    try { sessionStorage.setItem(FILTRI_KEY, JSON.stringify(filtriSalvati)); } catch { /* opzionale */ }
  });

  // filtri aggiuntivi attivi: si vedono sul pulsante anche quando il pannello è chiuso
  const extraCount = [fSesso.length, fNazionalita.length, fTipoNaz.length, fMansione.length, fLivello.length, fEmail, fIndirizzo, fCitta, fCap, fNomeOsti, fOstiSync, fProv.length, avvisoFilter, fMese, fGiorno,
    fNascitaDa || fNascitaA, fAssunzioneDa || fAssunzioneA, fCessazioneDa || fCessazioneA].filter(Boolean).length;
  // Quanti filtri sono attivi (ogni campo/menu conta uno). Il «normale» è solo Stato = attivo: non conta.
  const nFiltri = [fNominativo, fMatricola, fResp.length, fManager.length, fCategoria.length,
    fTipoContratto.length, funzioneFilter.length, repartoFilter.length, plantFilter.length,
    societaFilter.length, tagFilter.length, inProvaFilter, fGruppo.length, !(statoFilter.length === 1 && statoFilter[0] === 'attivo')]
    .filter(Boolean).length + extraCount;
  const hasFilters = nFiltri > 0;
  function resetFilters() {
    setFNominativo(''); setFMatricola(''); setFMansione([]); setFResp([]); setFManager([]);
    setFSesso([]); setFCategoria([]); setFNazionalita([]); setFTipoNaz([]); setFLivello([]); setFTipoContratto([]);
    setFunzioneFilter([]); setRepartoFilter([]); setPlantFilter([]); setSocietaFilter([]);
    setTagFilter([]); setInProvaFilter(''); setAvvisoFilter(''); setStatoFilter(['attivo']);
    setFMese(''); setFGiorno(''); setFEmail(''); setFIndirizzo(''); setFCitta(''); setFCap(''); setFNomeOsti(''); setFOstiSync(''); setFProv([]); setFGruppo([]);
    setFNascitaDa(''); setFNascitaA(''); setFAssunzioneDa(''); setFAssunzioneA(''); setFCessazioneDa(''); setFCessazioneA('');
  }
  // `skip` esclude un filtro dal confronto: serve a calcolare le opzioni di quel menu
  // in base a tutti gli ALTRI filtri attivi.
  type FilterKey = 'sesso' | 'categoria' | 'societa' | 'nazionalita' | 'tipoNaz' | 'funzione' | 'reparto' | 'plant'
    | 'mansione' | 'livello' | 'resp' | 'manager' | 'tipoContratto' | 'tag' | 'inProva' | 'avviso' | 'stato' | 'prov' | 'gruppo';
  const matches = (e: HrEmployee, skip?: FilterKey) => {
    const has = (v: string | null | undefined, q: string) => !q.trim() || (v ?? '').toLowerCase().includes(q.trim().toLowerCase());
    // Filtro a scelta multipla: lista vuota = nessun filtro, altrimenti il valore deve essere tra quelli scelti
    const sel = (list: string[], v: string | number | null | undefined) => list.length === 0 || list.includes(v == null ? '' : String(v));
    const inRange = (v: string | null | undefined, da: string, a: string) =>
      (!da && !a) || (!!v && (!da || v.slice(0, 10) >= da) && (!a || v.slice(0, 10) <= a));
    // Nome e cognome in un solo filtro: ogni parola digitata deve comparire, in qualunque ordine
    const fullName = `${e.cognome} ${e.nome}`.toLowerCase();
    return fNominativo.trim().toLowerCase().split(/\s+/).filter(Boolean).every(w => fullName.includes(w))
      && has(e.matricola, fMatricola)
      && has(e.email, fEmail) && has(e.indirizzo, fIndirizzo) && has(e.citta, fCitta) && has(e.cap, fCap) && has(e.nome_osti, fNomeOsti)
      && (!fOstiSync || (fOstiSync === 'si') === !!e.nome_osti)
      && (skip === 'prov' || sel(fProv, e.provincia))
      && (skip === 'gruppo' || sel(fGruppo, e.gruppo_orario))
      && inRange(e.data_nascita, fNascitaDa, fNascitaA)
      && ((!fMese && !fGiorno) || (!!e.data_nascita
        && (!fMese || Number(e.data_nascita.slice(5, 7)) === Number(fMese))
        && (!fGiorno || Number(e.data_nascita.slice(8, 10)) === Number(fGiorno))))
      && inRange(e.data_assunzione, fAssunzioneDa, fAssunzioneA)
      && inRange(e.data_cessazione, fCessazioneDa, fCessazioneA)
      && (skip === 'mansione' || sel(fMansione, e.mansione))
      && (skip === 'resp' || sel(fResp, e.capo_nome))
      && (skip === 'manager' || sel(fManager, e.manager_nome))
      && (skip === 'nazionalita' || sel(fNazionalita, e.nazionalita))
      && (skip === 'tipoNaz' || sel(fTipoNaz, e.tipo_nazionalita))
      && (skip === 'livello' || sel(fLivello, e.livello))
      && (skip === 'sesso' || sel(fSesso, e.sesso))
      && (skip === 'categoria' || sel(fCategoria, e.categoria))
      && (skip === 'tipoContratto' || sel(fTipoContratto, e.tipo_contratto))
      && (skip === 'plant' || !plantFilter.length || (e.plant_ids ?? []).some(id => plantFilter.includes(String(id))))
      && (skip === 'societa' || sel(societaFilter, e.contract_company_id))
      && (skip === 'tag' || sel(tagFilter, e.tag_id))
      && (skip === 'inProva' || !inProvaFilter || (inProvaFilter === 'si' ? e.in_prova : !e.in_prova))
      && (skip === 'avviso' || !avvisoFilter || (avvisoFilter === 'si' ? !!e.import_warning : !e.import_warning))
      && (skip === 'funzione' || sel(funzioneFilter, e.funzione_aziendale))
      && (skip === 'reparto' || sel(repartoFilter, e.reparto_id))
      && (skip === 'stato' || sel(statoFilter, e.stato));
  };
  const visible = employees.filter(e => matches(e));
  // Finestra di righe da disegnare (vedi ROW_H)
  const winStart = Math.max(0, Math.min(firstRow, visible.length) - ROW_OVERSCAN);
  const winEnd = Math.min(visible.length, firstRow + Math.ceil(bodyMaxHeight / ROW_H) + ROW_OVERSCAN * 2);
  const showWarnCol = visible.some(e => e.import_warning);
  // Opzioni di ogni menu: solo quelle con almeno un dipendente tra gli altri filtri attivi
  // (il valore già selezionato resta sempre, così si può togliere).
  const pool = (skip: FilterKey) => employees.filter(e => matches(e, skip));
  const distinctOf = (list: HrEmployee[], pick: (e: HrEmployee) => string | null | undefined, selected: string[]) =>
    Array.from(new Set([...list.map(pick).filter((v): v is string => !!v), ...selected])).sort((a, b) => a.localeCompare(b));
  const categorie = distinctOf(pool('categoria'), e => e.categoria, fCategoria);
  const province = distinctOf(pool('prov'), e => e.provincia, fProv);
  const gruppiOrari = distinctOf(pool('gruppo'), e => e.gruppo_orario, fGruppo);
  const nazionalita = distinctOf(pool('nazionalita'), e => e.nazionalita, fNazionalita);
  const funzioni = distinctOf(pool('funzione'), e => e.funzione_aziendale, funzioneFilter);
  const mansioni = distinctOf(pool('mansione'), e => e.mansione, fMansione);
  const livelli = distinctOf(pool('livello'), e => e.livello, fLivello);
  const responsabili = distinctOf(pool('resp'), e => e.capo_nome, fResp);
  const manager = distinctOf(pool('manager'), e => e.manager_nome, fManager);
  const tipiContratto = distinctOf(pool('tipoContratto'), e => e.tipo_contratto, fTipoContratto);
  const sessoDisponibili = new Set(pool('sesso').map(e => e.sesso));
  const societaDisponibili = new Set(pool('societa').map(e => e.contract_company_id));
  const companiesShown = companies.filter(c => societaDisponibili.has(c.id) || societaFilter.includes(String(c.id)));
  const repartiDisponibili = new Set(pool('reparto').map(e => e.reparto_id));
  const departmentsShown = departments.filter(d => repartiDisponibili.has(d.id) || repartoFilter.includes(String(d.id)));
  const plantDisponibili = new Set(pool('plant').flatMap(e => e.plant_ids ?? []));
  const plantsShown = plants.filter(p => plantDisponibili.has(p.id) || plantFilter.includes(String(p.id)));
  const tagDisponibili = new Set(pool('tag').map(e => e.tag_id));
  const tagsShown = tags.filter(t => tagDisponibili.has(t.id) || tagFilter.includes(String(t.id)));
  const provaPool = pool('inProva');
  const provaSi = provaPool.some(e => e.in_prova), provaNo = provaPool.some(e => !e.in_prova);
  const avvisoPool = pool('avviso');
  const avvisoSi = avvisoPool.some(e => e.import_warning), avvisoNo = avvisoPool.some(e => !e.import_warning);
  const statiDisponibili = new Set(pool('stato').map(e => e.stato));
  const statiShown = STATO_FILTER_OPTIONS.filter(o => statiDisponibili.has(o.value as HrEmployee['stato']) || statoFilter.includes(o.value));

  function exportExcel() {
    const rows = visible.map(e => ({
      Cognome: e.cognome, Nome: e.nome, Matricola: e.matricola ?? '', Sesso: e.sesso ?? '',
      Categoria: e.categoria ?? '', Società: e.contract_company_name ?? '', Nazionalità: (e.nazionalita ?? '').toUpperCase(), 'Extra UE / Italia': tipoNazLabel(e.tipo_nazionalita),
      'Data nascita': e.data_nascita?.slice(0, 10) ?? '', Email: e.email ?? '', Indirizzo: e.indirizzo ?? '',
      Città: e.citta ?? '', Provincia: e.provincia ?? '', CAP: e.cap ?? '',
      Funzione: e.funzione_aziendale ?? '', Reparto: e.reparto_name ?? '', Plant: e.plant_name ?? '',
      Mansione: e.mansione ?? '', Livello: e.livello ?? '', Manager: e.manager_nome ?? '', Responsabile: e.capo_nome ?? '',
      'Tipo contratto': e.tipo_contratto ?? '', 'Gruppo orario': e.gruppo_orario ?? '', 'Nome Osti': e.nome_osti ?? '', 'Nome Team System': e.nome_teamsystem ?? '',
      Assunzione: e.data_assunzione?.slice(0, 10) ?? '',
      Cessazione: e.data_cessazione?.slice(0, 10) ?? '', 'In prova': e.in_prova ? 'Sì' : '',
      Stato: STATO_LABEL[e.stato] ?? e.stato,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Dipendenti');
    XLSX.writeFile(wb, `dipendenti-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  async function setEmployeeTag(employeeId: number, tagId: number | null) {
    setTagMenuFor(null);
    const res = await fetch(`${BACKEND}/api/hr/employees/${employeeId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
      body: JSON.stringify({ tag_id: tagId }),
    });
    if (res.ok) refreshEmployees();
  }

  async function clearImportWarning(employeeId: number) {
    const res = await fetch(`${BACKEND}/api/hr/employees/${employeeId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
      body: JSON.stringify({ import_warning: null }),
    });
    if (res.ok) refreshEmployees();
  }

  // Righe di Osti lette dal database (stesso formato del CSV): il backend legge solo, mai scrive
  async function fetchOstiRows(): Promise<Record<string, string>[]> {
    const res = await fetch(`${BACKEND}/api/hr/osti/dipendenti`, { credentials: 'include' });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? 'Impossibile leggere i dati da Osti');
    return res.json();
  }

  // Contratti interinali: il backend collega le righe alle persone (o le crea), salva i contratti
  // e scrive gli eventi in timeline. Le date si convertono qui (gg/mm/aaaa → aaaa-mm-gg).
  async function importContracts(rows: Record<string, string>[]): Promise<ImportResult> {
    const payload = rows.map(r => ({
      matricola: r['matricola'] ?? '', cognome: r['cognome'] ?? '', nome: r['nome'] ?? '', qualifica: r['descriz._qualifica'] ?? r['qualifica'] ?? '',
      data_inizio: parseItalianDate(r['data_assunzione']), data_fine: parseItalianDate(r['data_licenziamento']),
    }));
    const call = (extra: { dry_run?: boolean; decisions?: Record<string, MissingDecision> }) => fetch(`${BACKEND}/api/hr/contracts/import`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
      body: JSON.stringify({ rows: payload, ...extra }),
    });
    // Prova a vuoto: se ci sono persone non in anagrafica si chiede prima di crearle
    const dry = await call({ dry_run: true });
    if (!dry.ok) return { inserted: 0, skipped: 0, errors: 1, detail: (await dry.json().catch(() => ({}))).message ?? 'Import rifiutato dal server' };
    const dryData = await dry.json();
    const missing: MissingPerson[] = dryData.new_people ?? [];
    let decisions: Record<string, MissingDecision> = {};
    if (missing.length) {
      const choice = await askMissing(missing, dryData.employees ?? [], dryData.ignored_count ?? 0);
      if (!choice) return { inserted: 0, skipped: 0, errors: 0, detail: 'Import annullato, nessuna modifica.' };
      decisions = choice;
    }
    const res = await call({ decisions });
    if (!res.ok) return { inserted: 0, skipped: 0, errors: 1, detail: (await res.json().catch(() => ({}))).message ?? 'Import rifiutato dal server' };
    const d: { created: number; linked: number; contracts: number; duplicates: number; skipped: number; issues: ImportIssue[] } = await res.json();
    return {
      inserted: d.contracts, skipped: d.skipped + d.duplicates, errors: 0, issues: d.issues,
      detail: `${d.contracts} contratti registrati · ${d.linked} persone già in anagrafica · ${d.created} persone nuove create · ${d.duplicates} contratti già presenti`,
    };
  }

  // Stesso giro orario dello scheduler (sync Osti + cessazioni), lanciato a mano
  async function syncOra() {
    if (!(await confirm({
      title: 'Sync automatica con Osti',
      message: 'Esegue ora lo stesso aggiornamento che parte ogni ora: schede, contratti e cessazioni. Può richiedere qualche minuto.',
      confirmLabel: 'Esegui ora',
    }))) return;
    let esito: string;
    try {
      const res = await fetch(`${BACKEND}/api/hr/osti/sync-ora`, { method: 'POST', credentials: 'include' });
      const b = await res.json().catch(() => ({}));
      esito = res.ok ? `Sync completata: ${b.detail}.` : (b.message ?? 'Sync non riuscita');
      if (res.ok) refreshEmployees();
    } catch {
      esito = 'Sync non riuscita: il server non risponde. Controlla tra qualche minuto se è partita.';
    }
    await confirm({ title: 'Sync Osti', message: esito, confirmLabel: 'OK', cancelLabel: 'Chiudi' });
  }

  // Storico: prima una simulazione (quanti eventi mancano), poi — se HR conferma — li crea. Solo aggiunte.
  async function ricostruisciEventi() {
    const call = async (esegui: boolean) => {
      const res = await fetch(`${BACKEND}/api/hr/events/ricostruisci${esegui ? '?esegui=1' : ''}`, { method: 'POST', credentials: 'include' });
      const b = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(b.message ?? 'Operazione non riuscita');
      return b as { totale: number; per_tipo: Record<string, number> };
    };
    const dettaglio = (b: { per_tipo: Record<string, number> }) => Object.entries(b.per_tipo).map(([t, n]) => `${t}: ${n}`).join(' · ');
    try {
      const prova = await call(false);
      if (prova.totale === 0) {
        await confirm({ title: 'Ricostruisci eventi', message: 'Lo storico è già completo: non manca nessun evento.', confirmLabel: 'OK', cancelLabel: 'Chiudi' });
        return;
      }
      if (!(await confirm({
        title: 'Ricostruisci eventi mancanti',
        message: `Mancano ${prova.totale} eventi (${dettaglio(prova)}). Vengono creati dai contratti, dalle date della scheda e dalle malattie/infortuni approvati. Non si cancella né si modifica nulla. Crearli?`,
        confirmLabel: 'Crea eventi',
      }))) return;
      const fatto = await call(true);
      await confirm({ title: 'Ricostruisci eventi', message: `Creati ${fatto.totale} eventi (${dettaglio(fatto)}).`, confirmLabel: 'OK', cancelLabel: 'Chiudi' });
    } catch (err) {
      await confirm({ title: 'Ricostruisci eventi', message: err instanceof Error ? err.message : 'Operazione non riuscita', confirmLabel: 'OK', cancelLabel: 'Chiudi' });
    }
  }

  async function importRows(rows: Record<string, string>[], variant?: string): Promise<ImportResult> {
    if (variant === 'osti' || variant === 'osti-db') {
      const [empRes, depRes] = await Promise.all([
        fetch(`${BACKEND}/api/hr/employees`, { credentials: 'include' }),
        fetch(`${BACKEND}/api/hr/departments`, { credentials: 'include' }),
      ]);
      if (!empRes.ok || !depRes.ok) return { inserted: 0, skipped: 0, errors: 1, detail: 'Impossibile leggere dipendenti e reparti.' };
      return runOstiImport(rows, { backend: BACKEND, employees: await empRes.json(), departments: await depRes.json(), plants, companies, confirm, onChanged: refreshEmployees });
    }
    if (variant === 'cessazioni') {
      const empRes = await fetch(`${BACKEND}/api/hr/employees`, { credentials: 'include' });
      if (!empRes.ok) return { inserted: 0, skipped: 0, errors: 1, detail: 'Impossibile leggere i dipendenti.' };
      return runCessazioniImport(rows, { backend: BACKEND, employees: await empRes.json(),
        anteprima: voci => new Promise<Set<number> | null>(resolve => setAnteprimaCess({ voci, done: resolve })),
      });
    }
    // 'storico': i cambiamenti compaiono nella timeline con la data di oggi.
    // 'sostituisci': i dati si aggiornano senza lasciare eventi, come se fossero sempre stati così.
    const historyQuery = variant === 'sostituisci' ? '?storico=0' : '';
    let inserted = 0, updated = 0, skipped = 0, errors = 0, warnings = 0;
    const issues: ImportIssue[] = [];   // tabella "Vedi dettaglio" del risultato
    const today = new Date().toISOString().slice(0, 10);

    const deptByName    = new Map(departments.map(d => [d.name.toLowerCase(), d.id]));
    const plantByName   = new Map(plants.map(p => [p.name.toLowerCase(), p.id]));
    const coByName       = new Map(companies.map(c => [c.name.toLowerCase(), c.id]));

    // Tutti i dipendenti (anche cessati): serve per ritrovare chi è già stato importato
    // (aggiornandolo invece di duplicarlo) e per collegare responsabile e manager.
    const allRes = await fetch(`${BACKEND}/api/hr/employees`, { credentials: 'include' });
    const all: HrEmployee[] = allRes.ok ? await allRes.json() : [];
    const empByCognome  = new Map<string, number[]>();
    // Più persone possono avere lo stesso cognome (es. due Cecchini): si tengono tutte
    const labelOf = new Map<number, string>();
    const addCognome = (cognome: string, id: number, nome: string) => {
      labelOf.set(id, `${cognome} ${nome}`);
      const k = cognome.toLowerCase();
      empByCognome.set(k, [...(empByCognome.get(k) ?? []), id]);
    };
    const empByMatricola = new Map<string, number>();
    const empByCF = new Map<string, number>();
    const empByFullName  = new Map<string, number>();
    const empByNomeCognome = new Map<string, number>();
    for (const e of all) {
      addCognome(e.cognome, e.id, e.nome);
      if (e.matricola) empByMatricola.set(e.matricola.toLowerCase(), e.id);
      if (e.codice_fiscale) empByCF.set(e.codice_fiscale.replace(/\s+/g, '').toUpperCase(), e.id);
      empByFullName.set(`${e.cognome} ${e.nome}`.toLowerCase(), e.id);
      empByNomeCognome.set(`${e.nome} ${e.cognome}`.toLowerCase(), e.id);
    }

    async function ensureCatalog(map: Map<string, number>, endpoint: string, name: string | undefined): Promise<number | null> {
      const trimmed = name?.trim();
      if (!trimmed) return null;
      const key = trimmed.toLowerCase();
      if (map.has(key)) return map.get(key)!;
      const res = await fetch(`${BACKEND}/api/hr/${endpoint}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ name: trimmed }),
      });
      if (res.ok) { const d = await res.json(); map.set(key, d.id); return d.id; }
      return null;
    }

    async function patch(id: number, body: Record<string, unknown>) {
      return fetch(`${BACKEND}/api/hr/employees/${id}${historyQuery}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify(body),
      });
    }

    // Prima passata: crea (o aggiorna) tutti i dipendenti. I collegamenti gerarchici
    // vengono fatti nella seconda passata, quando tutti i responsabili esistono già.
    const links: { id: number; responsabile: string; manager: string; funzione: string }[] = [];

    for (const row of rows) {
      // "COGNOME E NOME" è un unico campo nell'Excel — l'ultima parola è il nome,
      // tutto il resto è il cognome (funziona per cognomi composti tipo "DE LUCA").
      const rawName = (row['cognome_e_nome'] ?? '').trim();
      // "L.68" (Legge 68) nel nome: si registra come campo a parte e si toglie dal nome
      const L68 = /\(?(?<![A-Za-z])L\.?\s*68(?:\/\d{2,4})?(?!\d)\.?\)?/i;
      const l68 = L68.test(rawName);
      const fullName = rawName.replace(L68, '').replace(/\s+/g, ' ').trim();
      const parts = fullName.split(/\s+/).filter(Boolean);
      // Riga senza nessun nome: non c'è nulla da collegare a una persona, va saltata davvero.
      if (parts.length === 0) {
        skipped++;
        issues.push({ type: 'Saltato', name: '(riga vuota)', note: 'nessun nome' });
        continue;
      }
      // Dati incompleti/incerti (nome a una sola parola, data assunzione mancante o non
      // valida): si carica comunque il dipendente, ma resta un avviso finché non si corregge.
      const rowWarnings: string[] = [];
      let nome: string, cognome: string;
      if (parts.length < 2) {
        nome = parts[0]; cognome = parts[0];
        rowWarnings.push('nome e cognome incompleti nell\'Excel (una sola parola)');
      } else {
        nome = parts[parts.length - 1];
        cognome = parts.slice(0, -1).join(' ');
      }
      let dataAssunzione = parseItalianDate(row['data_assunzione']);
      if (!dataAssunzione) {
        rowWarnings.push(`data assunzione mancante o non valida ("${row['data_assunzione'] ?? ''}"), impostata a oggi`);
        dataAssunzione = today;
      }

      const reparto_id           = await ensureCatalog(deptByName, 'departments', row['reparto']);
      // PLANT può contenere più sedi separate da / + & o virgola (es. "STR3/STR5")
      const plant_ids: number[] = [];
      for (const name of (row['plant'] ?? '').split(/[\/+&,]/)) {
        const pid = await ensureCatalog(plantByName, 'plants', name);
        if (pid && !plant_ids.includes(pid)) plant_ids.push(pid);
      }
      const contract_company_id  = await ensureCatalog(coByName, 'contract-companies', row["societa'_contratto"]);

      // La matricola è solo del personale diretto STR — vuota, "-" o "(INTERINALE)" per i contrattisti.
      const matricolaRaw = row['matricola']?.trim();
      const matricola = matricolaRaw && matricolaRaw !== '-' && !matricolaRaw.startsWith('(') ? matricolaRaw : null;

      // Data cessazione futura = fine contratto a termine: il dipendente è ancora attivo
      const dataCessazione = parseItalianDate(row['data_cessazione']);
      const cessato = !!dataCessazione && dataCessazione <= today;

      // Codice fiscale: solo se presente nella riga, così un Excel senza la colonna (o con la cella
      // vuota) non cancella un valore già inserito a mano nella scheda.
      const cf = (row['codice_fiscale'] ?? '').replace(/\s+/g, '').toUpperCase();

      // Anagrafica facoltativa: solo se presente nella riga (stesso criterio del codice fiscale)
      const optional = (v: string | undefined) => (v ?? '').trim();
      const dataNascita = parseItalianDate(row['data_nascita']);
      const email = optional(row['email']);
      const extra: Record<string, string> = {};
      for (const [field, value] of [
        ['indirizzo', optional(row['indirizzo'])], ['citta', optional(row['citta'] ?? row["citta'"])],
        ['provincia', optional(row['provincia']).toUpperCase()], ['cap', optional(row['cap'])],
        ['gruppo_orario', optional(row['gruppo_orario'])],
        ...(dataNascita ? [['data_nascita', dataNascita]] : []),
        ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? [['email', email]] : []),
      ] as [string, string][]) if (value) extra[field] = value;

      const fields = {
        matricola, nome, cognome,
        ...(cf ? { codice_fiscale: cf } : {}),
        ...extra,
        sesso: row['sesso'] || null,
        categoria: row['categoria'] || null,
        nazionalita: row["nazionalita'"] || null,
        mansione: row['mansione_(micro)'] || null,
        livello: row['livello'] || null,
        l68,
        funzione_aziendale: row['funzione_aziendale'] || null,
        tipo_contratto: row['tipologia_contratto'] || null,
        reparto_id, plant_ids, contract_company_id,
        data_assunzione: dataAssunzione,
        data_cessazione: dataCessazione,
        in_prova: IN_PROVA_TRUE.has((row['in_prova'] ?? '').trim().toLowerCase()),
        // Rieseguendo l'import con l'Excel corretto l'avviso si aggiorna (o si pulisce da solo).
        import_warning: rowWarnings.length ? rowWarnings.join(' | ') : null,
      };
      if (rowWarnings.length) { warnings++; issues.push({ type: 'Dati incompleti', name: `${cognome} ${nome}`, note: rowWarnings.join(' | ') }); }

      const existingId = (matricola && empByMatricola.get(matricola.toLowerCase()))
        || (cf && empByCF.get(cf))
        || empByFullName.get(`${cognome} ${nome}`.toLowerCase());

      let id: number | null = null;
      if (existingId) {
        const res = await patch(existingId, { ...fields, stato: cessato ? 'cessato' : 'attivo' });
        if (res.ok) { updated++; id = existingId; } else { errors++; issues.push({ type: 'Errore', name: `${cognome} ${nome}`, note: 'aggiornamento rifiutato dal server' }); }
      } else {
        const res = await fetch(`${BACKEND}/api/hr/employees`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
          body: JSON.stringify({ ...fields, stato: cessato ? 'cessato' : undefined }),
        });
        if (res.ok) {
          inserted++;
          const emp = await res.json();
          id = emp.id;
          addCognome(cognome, emp.id, nome);
          empByFullName.set(`${cognome} ${nome}`.toLowerCase(), emp.id);
          empByNomeCognome.set(`${nome} ${cognome}`.toLowerCase(), emp.id);
          if (matricola) empByMatricola.set(matricola.toLowerCase(), emp.id);
          if (cf) empByCF.set(cf, emp.id);

          const maternita = row["maternita'"]?.trim();
          if (maternita) {
            await fetch(`${BACKEND}/api/hr/employees/${emp.id}/events`, {
              method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
              body: JSON.stringify({ event_type: 'maternita_paternita', event_date: parseItalianDate(maternita) ?? dataAssunzione, note: maternita }),
            });
          }
        } else { errors++; issues.push({ type: 'Errore', name: `${cognome} ${nome}`, note: 'creazione rifiutata dal server' }); }
      }
      if (id) links.push({ id, responsabile: row['responsabile']?.trim() ?? '', manager: row['manager']?.trim() ?? '', funzione: row['funzione_aziendale']?.trim() ?? '' });
    }

    // Seconda passata: dipendente → responsabile, responsabile → manager (se non ne ha già uno).
    // Responsabili e manager possono essere indicati solo col cognome ("TERRENGHI") oppure con
    // cognome e nome ("STRAPAZZINI SARA"): si cerca prima il nome completo, poi il solo cognome.
    // Se qualcuno non esiste ancora lo si crea (data di assunzione non nota: si usa oggi, da
    // correggere poi dalla scheda). Se il nome è già nella cella non serve chiederlo.
    const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
    // Persone che corrispondono a un nome indicato nell'Excel (una o più, se il cognome è condiviso)
    const candidates = (raw: string): number[] => {
      if (!raw) return [];
      const k = norm(raw);
      const exact = empByFullName.get(k) ?? empByNomeCognome.get(k);
      if (exact) return [exact];
      const byCognome = empByCognome.get(k);
      if (byCognome?.length) return [...new Set(byCognome)];
      // Cognome composto indicato solo in parte ("GRIGORE" per "Grigore Claudiu Mihai")
      const starts = new Set<number>();
      for (const [name, id] of empByFullName) if (name.startsWith(`${k} `)) starts.add(id);
      return [...starts];
    };
    // Nomi che corrispondono a più persone (es. due Cecchini): non si indovina, si chiede all'utente
    // (una volta sola per ogni nome). La risposta può anche essere "un'altra persona" da creare.
    const decided = new Map<string, number | null>();
    const ambiguous = new Set<string>();
    const pick = (raw: string): number | null => {
      if (!raw) return null;
      const k = norm(raw);
      if (decided.has(k)) return decided.get(k) ?? null;
      const c = candidates(raw);
      if (c.length === 1) return c[0];
      if (c.length > 1) ambiguous.add(raw);
      return null;
    };
    const needed = new Set<string>();
    for (const l of links) for (const n of [l.responsabile, l.manager]) {
      if (n && candidates(n).length === 0) needed.add(n);
    }
    const notCreated: string[] = [];
    // Un responsabile creato al volo eredita la funzione aziendale dei suoi riporti diretti solo se è la
    // stessa per tutti; se guida più funzioni (es. direzione) resta senza.
    const inferFunzione = (raw: string): string | null => {
      const funzioni = new Set(links.filter(l => norm(l.responsabile) === norm(raw)).map(l => l.funzione));
      const only = funzioni.size === 1 ? [...funzioni][0] : '';
      return only || null;
    };
    let createdChiefs = 0;
    let skipAll = false;
    for (const raw of needed) {
      const words = raw.trim().split(/\s+/);
      let cognome = raw.trim();
      let nome: string | null = null;
      if (words.length >= 2) {
        // "COGNOME NOME": come nella colonna COGNOME E NOME, l'ultima parola è il nome
        nome = words[words.length - 1];
        cognome = words.slice(0, -1).join(' ');
      } else {
        if (skipAll) { notCreated.push(raw); continue; }
        const answer = await ask({
          title: `Responsabile mancante: ${raw}`,
          message: 'Non esiste tra i dipendenti. Inserisci il nome per crearlo.',
          label: 'Nome', confirmLabel: 'Crea', cancelLabel: 'Salta', skipAllLabel: 'Salta tutti',
        });
        if (answer === SKIP_ALL) { skipAll = true; notCreated.push(raw); continue; }
        if (typeof answer !== 'string') { notCreated.push(raw); continue; }
        nome = answer;
      }
      const res = await fetch(`${BACKEND}/api/hr/employees`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ nome, cognome, data_assunzione: today, funzione_aziendale: inferFunzione(raw) }),
      });
      if (res.ok) {
        const emp = await res.json();
        addCognome(cognome, emp.id, nome ?? '');
        empByFullName.set(norm(`${cognome} ${nome}`), emp.id);
        empByNomeCognome.set(norm(`${nome} ${cognome}`), emp.id);
        createdChiefs++;
      } else notCreated.push(raw);
    }
    // Nomi ambigui (più persone con quel cognome): si chiede a chi si riferisce l'Excel
    const dubious = new Map<string, string>();
    for (const l of links) for (const n of [l.responsabile, l.manager]) {
      if (n && candidates(n).length > 1) dubious.set(norm(n), n);
    }
    for (const [k, raw] of dubious) {
      if (skipAll) { decided.set(k, null); ambiguous.add(raw); continue; }
      const choice = await choose({
        title: `Chi è «${raw}»?`,
        message: "Più persone hanno questo cognome. Scegli quella a cui si riferisce l'Excel, oppure creane un'altra.",
        options: [
          ...candidates(raw).map(id => ({ value: String(id), label: labelOf.get(id) ?? String(id) })),
          { value: '__new__', label: `Un'altra persona con cognome «${raw}» (da creare)` },
        ],
        cancelLabel: 'Salta', skipAllLabel: 'Salta tutti',
      });
      if (choice === SKIP_ALL) { skipAll = true; decided.set(k, null); ambiguous.add(raw); continue; }
      if (typeof choice !== 'string') { decided.set(k, null); ambiguous.add(raw); continue; }
      if (choice !== '__new__') { decided.set(k, Number(choice)); continue; }
      const nomeNew = await ask({
        title: `Nuovo responsabile: ${raw}`, message: 'Inserisci il nome per crearlo.', label: 'Nome', confirmLabel: 'Crea', cancelLabel: 'Salta',
      });
      if (typeof nomeNew !== 'string') { decided.set(k, null); ambiguous.add(raw); continue; }
      const res = await fetch(`${BACKEND}/api/hr/employees`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ nome: nomeNew, cognome: raw, data_assunzione: today, funzione_aziendale: inferFunzione(raw) }),
      });
      if (res.ok) {
        const emp = await res.json();
        addCognome(raw, emp.id, nomeNew);
        decided.set(k, emp.id);
        createdChiefs++;
      } else { decided.set(k, null); ambiguous.add(raw); }
    }
    const missing = new Set<string>(notCreated);
    const chiefOf = new Map<number, number>();
    for (const l of links) {
      const resp = pick(l.responsabile);
      const mgr = pick(l.manager);
      if (resp && resp !== l.id) chiefOf.set(l.id, resp);
      else if (!resp && mgr && mgr !== l.id) chiefOf.set(l.id, mgr);
      if (resp && mgr && resp !== mgr && !chiefOf.has(resp)) chiefOf.set(resp, mgr);
    }
    // Non creare cicli (A responsabile di B e B di A): si parte dai responsabili già presenti
    // e si salta ogni collegamento che chiuderebbe un anello.
    const parent = new Map<number, number>();
    for (const e of all) if (e.capo_id) parent.set(e.id, e.capo_id);
    const wouldLoop = (id: number, capo: number) => {
      for (let cur: number | undefined = capo, n = 0; cur && n < 1000; cur = parent.get(cur), n++) if (cur === id) return true;
      return false;
    };
    for (const [id, capo_id] of chiefOf) {
      if (wouldLoop(id, capo_id)) { issues.push({ type: 'Ciclo ignorato', name: labelOf.get(id) ?? String(id), note: `responsabile ${labelOf.get(capo_id) ?? capo_id}: sarebbe responsabile di chi lo guida` }); continue; }
      const res = await patch(id, { capo_id });
      if (res.ok) parent.set(id, capo_id);
    }

    for (const raw of ambiguous) issues.push({ type: 'Responsabile ambiguo', name: raw, note: 'più persone con questo cognome: nell\'Excel indica cognome e nome' });
    for (const raw of missing) issues.push({ type: 'Responsabile non creato', name: raw, note: 'non esiste tra i dipendenti e non è stato creato' });

    return {
      inserted, skipped, errors, warnings, issues,
      detail: `Nuovi: ${inserted} · già presenti e aggiornati: ${updated}${createdChiefs ? ` · responsabili creati: ${createdChiefs} (controlla la data di assunzione)` : ''}.`,
    };
  }

  return (
    <div className="space-y-4" onClick={() => { if (tagMenuFor !== null) setTagMenuFor(null); if (showMore) { setShowMore(false); setShowAvanzate(false); } }}>
      <PageHeader
        back={{ label: 'Risorse Umane', href: '/hr' }}
        title="Dipendenti"
        badge={!loading && (
          <span className="text-sm font-semibold text-accent-ink bg-accent-soft border border-accent rounded-full px-3 py-1">
            {visible.length} {visible.length === 1 ? 'dipendente selezionato' : 'dipendenti selezionati'}
          </span>
        )}
        actions={<>
          <div className="relative">
            <button
              type="button" aria-haspopup="menu" aria-expanded={showMore} title="Altre azioni"
              onClick={ev => { ev.stopPropagation(); setShowMore(v => !v); setShowAvanzate(false); }}
              className="btn-secondary text-sm flex items-center gap-1"
            >
              Altro
              <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" /></svg>
            </button>
            {showMore && (
              <div role="menu" className="absolute right-0 top-full mt-1 z-30 w-72 bg-white border border-line rounded-ctl shadow-lg py-1 text-sm">
                {manage && (
                  <>
                    <button type="button" role="menuitem"
                      onClick={() => { setShowMore(false); setShowAvanzate(false); setShowTags(true); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50">Etichette</button>
                    <button type="button" role="menuitem"
                      onClick={() => { setShowMore(false); setShowAvanzate(false); setShowPlants(true); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50">Plant</button>
                    <button type="button" role="menuitem"
                      title="Legge l'elenco dipendenti direttamente dal database di Osti (sola lettura) e aggiorna le schede"
                      onClick={() => { setShowMore(false); setShowAvanzate(false); importRef.current?.open('osti-db'); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50">Sincronizza con Osti</button>
                  </>
                )}
                <button type="button" role="menuitem" disabled={loading || visible.length === 0}
                  onClick={() => { setShowMore(false); setShowAvanzate(false); exportExcel(); }}
                  className="w-full text-left px-3 py-1.5 hover:bg-stone-50 disabled:text-stone-300 disabled:hover:bg-transparent">Esporta Excel</button>
                {manage && (
                  <>
                    <div className="my-1 border-t border-line" />
                    <button type="button" role="menuitem" aria-expanded={showAvanzate}
                      onClick={ev => { ev.stopPropagation(); setShowAvanzate(v => !v); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50 flex items-center justify-between">
                      Avanzate
                      <svg className={`w-3.5 h-3.5 transition-transform ${showAvanzate ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" /></svg>
                    </button>
                    {showAvanzate && (
                      <div className="bg-stone-50 border-y border-line py-1">
                        <button type="button" role="menuitem"
                      title={`Da Excel: File → Salva con nome → CSV UTF-8. Colonne attese: ${IMPORT_COLUMNS.join(', ')}`}
                      onClick={() => { setShowMore(false); setShowAvanzate(false); importRef.current?.open('storico'); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50 pl-6">Importa da Excel (registra evento)</button>
                        <button type="button" role="menuitem"
                      title={`Da Excel: File → Salva con nome → CSV UTF-8. Colonne attese: ${IMPORT_COLUMNS.join(', ')}`}
                      onClick={() => { setShowMore(false); setShowAvanzate(false); importRef.current?.open('sostituisci'); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50 pl-6">Importa da Excel (senza eventi)</button>
                        <button type="button" role="menuitem"
                      title={`CSV del gestionale paghe, una riga per contratto. Colonne attese: ${CONTRACT_COLUMNS.join(', ')}`}
                      onClick={() => { setShowMore(false); setShowAvanzate(false); contractsRef.current?.open(); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50 pl-6">Import massivo contratti interinali</button>
                        <button type="button" role="menuitem"
                      title="CSV con due colonne: COGNOME E NOME e DATA CESSAZIONE (gg/mm/aaaa). Aggiorna solo la data di cessazione; se la scheda ne ha già una uguale o più recente, resta quella"
                      onClick={() => { setShowMore(false); setShowAvanzate(false); importRef.current?.open('cessazioni'); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50 pl-6">Importa date di cessazione</button>
                        <button type="button" role="menuitem"
                      title="Persone senza nessun contratto: crea il contratto dalla scheda (assunzione → cessazione) per chi spunti"
                      onClick={() => { setShowMore(false); setShowAvanzate(false); setShowMancanti(true); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50 pl-6">Persone senza contratti</button>
                        <button type="button" role="menuitem"
                      title="Schede dove la fine contratto / cessazione non coincide con la fine dell'ultimo contratto (sola lettura)"
                      onClick={() => { setShowMore(false); setShowAvanzate(false); setShowDiscrepanze(true); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50 pl-6">Verifica date contratti</button>
                        <button type="button" role="menuitem"
                      title="Elenco dipendenti di Osti (CSV): abbina per cognome e nome (o Nome Osti) e aggiorna le schede"
                      onClick={() => { setShowMore(false); setShowAvanzate(false); importRef.current?.open('osti'); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50 pl-6">Importa CSV (Osti)</button>
                        <button type="button" role="menuitem"
                      title="Crea gli eventi che mancano nello storico (contratti, date della scheda, malattie/infortuni). Prima mostra quanti sono; non cancella nulla"
                      onClick={() => { setShowMore(false); setShowAvanzate(false); void ricostruisciEventi(); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50 pl-6">Ricostruisci eventi mancanti</button>
                        <button type="button" role="menuitem"
                      title="Lancia ora l'aggiornamento automatico orario (schede, contratti, cessazioni), senza domande"
                      onClick={() => { setShowMore(false); setShowAvanzate(false); void syncOra(); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50 pl-6">Esegui sync automatica ora</button>
                        <button type="button" role="menuitem"
                      onClick={() => { setShowMore(false); setShowAvanzate(false); router.push('/hr/dipendenti/foto-massiva'); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-stone-50 pl-6">Carica foto</button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          {manage && (
            <>
              <button onClick={openMatricole} className="btn-secondary text-sm">Prossima matricola</button>
              <button onClick={() => setShowNew(true)} className="btn-primary text-sm">+ Nuovo dipendente</button>
            </>
          )}
        </>}
      />

      {missingAsk && (
        <Modal onClose={() => answerMissing(null)} z="z-[100]" className="bg-white rounded-card shadow-float max-w-4xl max-h-[85vh] flex flex-col">
            <div className="px-5 py-4 border-b border-line">
              <h2 className="text-base font-medium">{missingAsk.length} persone del CSV non trovate in anagrafica</h2>
              <p className="text-sm text-muted mt-1">Le persone già abbinate sono importate in automatico. Qui correggi solo quelle che vuoi: collega a una scheda simile (il nome Team System resta salvato e la volta dopo si abbina da solo), crea una scheda nuova o «Non importare più». Quelle che lasci «in sospeso» non vengono importate e ricompaiono al prossimo import.</p>
            </div>
            {/* Un solo elenco condiviso da tutte le righe: ripeterlo per ogni riga (1000 × 1000 opzioni) blocca il browser */}
            <datalist id="hr-missing-employees">{missingEmployees.map(x => <option key={x.id} value={x.label} />)}</datalist>
            <div className="overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-stone-50 text-left text-xs font-medium text-muted uppercase tracking-wide">
                  <tr><th className="px-5 py-2">Nome Team System (CSV)</th><th className="px-3 py-2 text-right">Contratti</th><th className="px-3 py-2">Cosa fare</th></tr>
                </thead>
                <tbody>
                  {missingAsk.map(m => (
                    <tr key={m.key} className="border-t border-line align-top">
                      <td className="px-5 py-1.5 font-medium">{m.name}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{m.contracts}</td>
                      <td className="px-3 py-1.5">
                        <select
                          className="input text-sm w-full"
                          value={String(missingChoice[m.key] ?? 'skip')}
                          onChange={e => {
                            const v = e.target.value;
                            setMissingChoice(c => ({ ...c, [m.key]: v === 'new' || v === 'skip' || v === 'later' ? v : Number(v) }));
                          }}
                        >
                          {m.suggestions.length > 0 && (
                            <optgroup label="Più simili (il primo è il più vicino)">
                              {m.suggestions.map(x => <option key={x.id} value={x.id}>Collega a: {x.label}</option>)}
                            </optgroup>
                          )}
                          <optgroup label="Altro">
                            <option value="later">Lascia in sospeso (riappare al prossimo import)</option>
                            <option value="skip">Non importare più (non è nessuno / non l'abbiamo)</option>
                            <option value="new">Crea nuova scheda interinale</option>
                          </optgroup>
                          {/* Persona scelta con la ricerca (non tra i suggeriti): serve l'opzione perché il select la mostri */}
                          {typeof missingChoice[m.key] === 'number' && !m.suggestions.some(x => x.id === missingChoice[m.key]) && (
                            <option value={String(missingChoice[m.key])}>Collega a: {missingEmployees.find(x => x.id === missingChoice[m.key])?.label}</option>
                          )}
                        </select>
                        <input
                          list="hr-missing-employees"
                          className="input text-xs w-full mt-1"
                          placeholder="Cerca un'altra persona…"
                          onChange={e => {
                            const hit = missingEmployees.find(x => x.label === e.target.value);
                            if (hit) { setMissingChoice(c => ({ ...c, [m.key]: hit.id })); e.target.value = ''; }
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-line">
              {missingIgnored > 0 && (
                <button type="button" className="mr-auto text-xs text-accent-ink hover:underline" onClick={async () => {
                  const res = await fetch(`${BACKEND}/api/hr/contracts/ignored`, { method: 'DELETE', credentials: 'include' });
                  if (res.ok) setMissingIgnored(0);
                }}>
                  {missingIgnored} persone «Non importare più» nascoste: ripristina (ricompaiono al prossimo import)
                </button>
              )}
              <button type="button" onClick={() => answerMissing(null)} className="btn-secondary text-sm">Annulla import</button>
              <button type="button" onClick={() => answerMissing(missingChoice)} className="btn-primary text-sm">Conferma e importa</button>
            </div>
        </Modal>
      )}
      {manage && <ImportExcelButton ref={contractsRef} hideButton columns={CONTRACT_COLUMNS} processRows={importContracts} onDone={load} />}
      {manage && <ImportExcelButton ref={importRef} hideButton columns={IMPORT_COLUMNS} processRows={importRows} onDone={load} sources={{ 'osti-db': fetchOstiRows }} />}

      <div className="card p-0 overflow-hidden">
        <div className={`flex items-center justify-between px-4 py-2.5 bg-stone-50 ${showFilters ? 'border-b border-stone-100' : ''}`}>
          <button type="button" onClick={() => setShowFilters(v => !v)} aria-expanded={showFilters}
            className="flex items-center gap-1.5 text-xs font-medium text-muted uppercase tracking-wide hover:text-ink-800">
            <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor"><path d="M3 4a1 1 0 011-1h12a1 1 0 01.8 1.6L12 11v5a1 1 0 01-1.45.9l-2-1A1 1 0 018 15v-4L3.2 4.6A1 1 0 013 4z" /></svg>
            Filtri
            {hasFilters && <span className="w-1.5 h-1.5 rounded-full bg-accent" title="Filtri attivi" />}
            <svg className={`w-3 h-3 transition-transform ${showFilters ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor"><path d="M5.3 7.3a1 1 0 011.4 0L10 10.6l3.3-3.3a1 1 0 111.4 1.4l-4 4a1 1 0 01-1.4 0l-4-4a1 1 0 010-1.4z" /></svg>
          </button>
          <button type="button" onClick={resetFilters} disabled={!hasFilters}
            title={hasFilters ? 'Torna alla vista normale (solo dipendenti attivi)' : 'Nessun filtro applicato: vista normale (solo attivi)'}
            className={`rounded-ctl px-3 py-1.5 text-sm font-medium border transition-colors ${hasFilters
              ? 'border-accent bg-accent/10 text-accent-ink hover:bg-accent/20'
              : 'border-transparent text-muted/60 cursor-default'}`}>
            {hasFilters ? `Pulisci filtri · ${nFiltri}` : 'Nessun filtro'}
          </button>
        </div>
        {showFilters && (
        <>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-7 gap-3 px-4 py-3">
          <input value={fNominativo} onChange={e => setFNominativo(e.target.value)} placeholder="Nome e cognome" className={`input text-sm min-w-0 ${fNominativo ? '!border-accent ring-2 ring-accent/40' : ''}`} />
          <input value={fMatricola} onChange={e => setFMatricola(e.target.value)} placeholder="Matricola" className={`input text-sm min-w-0 ${fMatricola ? '!border-accent ring-2 ring-accent/40' : ''}`} />
          <MultiSelectDropdown options={categorie.map(v => ({ value: v, label: v }))} selected={fCategoria} onChange={setFCategoria} allLabel="Categoria" className={`w-full min-w-0 ${hl(fCategoria)}`} />
          <MultiSelectDropdown options={companiesShown.map(c => ({ value: String(c.id), label: c.name }))} selected={societaFilter} onChange={setSocietaFilter} allLabel="Società contratto" className={`w-full min-w-0 ${hl(societaFilter)}`} />
          <MultiSelectDropdown options={funzioni.map(v => ({ value: v, label: v }))} selected={funzioneFilter} onChange={setFunzioneFilter} allLabel="Funzione" className={`w-full min-w-0 ${hl(funzioneFilter)}`} />
          <MultiSelectDropdown options={departmentsShown.map(d => ({ value: String(d.id), label: d.name }))} selected={repartoFilter} onChange={setRepartoFilter} allLabel="Reparto" className={`w-full min-w-0 ${hl(repartoFilter)}`} />
          <MultiSelectDropdown options={plantsShown.map(p => ({ value: String(p.id), label: p.name }))} selected={plantFilter} onChange={setPlantFilter} allLabel="Plant" className={`w-full min-w-0 ${hl(plantFilter)}`} />
          <MultiSelectDropdown options={manager.map(v => ({ value: v, label: v }))} selected={fManager} onChange={setFManager} allLabel="Manager" className={`w-full min-w-0 ${hl(fManager)}`} />
          <MultiSelectDropdown options={responsabili.map(v => ({ value: v, label: v }))} selected={fResp} onChange={setFResp} allLabel="Responsabile" className={`w-full min-w-0 ${hl(fResp)}`} />
          <MultiSelectDropdown options={tipiContratto.map(v => ({ value: v, label: v }))} selected={fTipoContratto} onChange={setFTipoContratto} allLabel="Tipo contratto" className={`w-full min-w-0 ${hl(fTipoContratto)}`} />
          <MultiSelectDropdown options={tagsShown.map(t => ({ value: String(t.id), label: t.name }))} selected={tagFilter} onChange={setTagFilter} allLabel="Etichetta" className={`w-full min-w-0 ${hl(tagFilter)}`} />
          <select value={inProvaFilter} onChange={e => setInProvaFilter(e.target.value as '' | 'si' | 'no')} className={`input text-sm min-w-0 ${inProvaFilter ? '!border-accent ring-2 ring-accent/40' : 'text-muted'}`}>
            <option value="">In prova</option>
            {(provaSi || inProvaFilter === 'si') && <option value="si" className="text-ink-900">Sì</option>}
            {(provaNo || inProvaFilter === 'no') && <option value="no" className="text-ink-900">No</option>}
          </select>
          <MultiSelectDropdown options={gruppiOrari.map(v => ({ value: v, label: v }))} selected={fGruppo} onChange={setFGruppo} allLabel="Gruppo orario" className={`w-full min-w-0 ${hl(fGruppo)}`} />
          <MultiSelectDropdown options={statiShown} selected={statoFilter} onChange={setStatoFilter} allLabel="Stato" className={`w-full min-w-0 ${hl(statoFilter)}`} />
          {showExtraFilters && (
            <>
              <MultiSelectDropdown options={['M', 'F'].filter(v => sessoDisponibili.has(v) || fSesso.includes(v)).map(v => ({ value: v, label: v }))} selected={fSesso} onChange={setFSesso} allLabel="Sesso" className={`w-full min-w-0 ${hl(fSesso)}`} />
              <MultiSelectDropdown options={nazionalita.map(v => ({ value: v, label: v.toUpperCase() }))} selected={fNazionalita} onChange={setFNazionalita} allLabel="Nazionalità" className={`w-full min-w-0 ${hl(fNazionalita)}`} />
              <MultiSelectDropdown options={['ITALIANO', 'UE', 'EXTRA UE'].map(v => ({ value: v, label: tipoNazLabel(v) }))} selected={fTipoNaz} onChange={setFTipoNaz} allLabel="Extra UE / Italia" className={`w-full min-w-0 ${hl(fTipoNaz)}`} />
              <MultiSelectDropdown options={mansioni.map(v => ({ value: v, label: v }))} selected={fMansione} onChange={setFMansione} allLabel="Mansione" className={`w-full min-w-0 ${hl(fMansione)}`} />
              <MultiSelectDropdown options={livelli.map(v => ({ value: v, label: v }))} selected={fLivello} onChange={setFLivello} allLabel="Livello" className={`w-full min-w-0 ${hl(fLivello)}`} />
              <input value={fEmail} onChange={e => setFEmail(e.target.value)} placeholder="Email" className={`input text-sm min-w-0 ${fEmail ? '!border-accent ring-2 ring-accent/40' : ''}`} />
              <input value={fIndirizzo} onChange={e => setFIndirizzo(e.target.value)} placeholder="Indirizzo" className={`input text-sm min-w-0 ${fIndirizzo ? '!border-accent ring-2 ring-accent/40' : ''}`} />
              <input value={fCitta} onChange={e => setFCitta(e.target.value)} placeholder="Città" className={`input text-sm min-w-0 ${fCitta ? '!border-accent ring-2 ring-accent/40' : ''}`} />
              <MultiSelectDropdown options={province.map(v => ({ value: v, label: v }))} selected={fProv} onChange={setFProv} allLabel="Provincia" className={`w-full min-w-0 ${hl(fProv)}`} />
              <input value={fCap} onChange={e => setFCap(e.target.value)} placeholder="CAP" className={`input text-sm min-w-0 ${fCap ? '!border-accent ring-2 ring-accent/40' : ''}`} />
              <select value={avvisoFilter} onChange={e => setAvvisoFilter(e.target.value as '' | 'si' | 'no')} className={`input text-sm min-w-0 ${avvisoFilter ? '!border-accent ring-2 ring-accent/40' : 'text-muted'}`}>
                <option value="">Errori import</option>
                {(avvisoSi || avvisoFilter === 'si') && <option value="si" className="text-ink-900">Con errori</option>}
                {(avvisoNo || avvisoFilter === 'no') && <option value="no" className="text-ink-900">Senza errori</option>}
              </select>
              <select value={fOstiSync} onChange={e => setFOstiSync(e.target.value as '' | 'si' | 'no')} className={`input text-sm min-w-0 ${fOstiSync ? '!border-accent ring-2 ring-accent/40' : 'text-muted'}`}>
                <option value="">Sincronizzato con Osti</option>
                <option value="si" className="text-ink-900">Sincronizzati con Osti</option>
                <option value="no" className="text-ink-900">Non ancora sincronizzati</option>
              </select>
              <input value={fNomeOsti} onChange={e => setFNomeOsti(e.target.value)} placeholder="Nome Osti" className={`input text-sm min-w-0 ${fNomeOsti ? '!border-accent ring-2 ring-accent/40' : ''}`} />
              {([
                ['Data nascita', fNascitaDa, setFNascitaDa, fNascitaA, setFNascitaA],
                ['Assunzione', fAssunzioneDa, setFAssunzioneDa, fAssunzioneA, setFAssunzioneA],
                ['Cessazione', fCessazioneDa, setFCessazioneDa, fCessazioneA, setFCessazioneA],
              ] as [string, string, (v: string) => void, string, (v: string) => void][]).map(([label, da, setDa, a, setA]) => (
                <div key={label} className="col-span-2 min-w-0">
                  <div className="text-xs font-medium text-muted mb-1">{label}</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center gap-1.5 text-xs text-muted min-w-0">
                      <span className="shrink-0">Dal</span>
                      <input type="date" value={da} onChange={e => setDa(e.target.value)} className={`input text-sm min-w-0 ${da ? '!border-accent ring-2 ring-accent/40' : ''}`} />
                    </label>
                    <label className="flex items-center gap-1.5 text-xs text-muted min-w-0">
                      <span className="shrink-0">Al</span>
                      <input type="date" value={a} onChange={e => setA(e.target.value)} className={`input text-sm min-w-0 ${a ? '!border-accent ring-2 ring-accent/40' : ''}`} />
                    </label>
                  </div>
                </div>
              ))}
              <div className="col-span-2 min-w-0">
                <div className="text-xs font-medium text-muted mb-1">Compleanno</div>
                <div className="grid grid-cols-2 gap-2">
                <select value={fGiorno} onChange={e => setFGiorno(e.target.value)} title="Giorno" className={`input text-sm min-w-0 ${fGiorno ? '!border-accent ring-2 ring-accent/40' : 'text-muted'}`}>
                  <option value="">Giorno</option>
                  {Array.from({ length: 31 }, (_, i) => i + 1).map(d => <option key={d} value={d} className="text-ink-900">{d}</option>)}
                </select>
                <select value={fMese} onChange={e => setFMese(e.target.value)} title="Mese" className={`input text-sm min-w-0 ${fMese ? '!border-accent ring-2 ring-accent/40' : 'text-muted'}`}>
                  <option value="">Mese</option>
                  {['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre']
                    .map((m, i) => <option key={m} value={i + 1} className="text-ink-900">{m}</option>)}
                </select>
                </div>
              </div>
            </>
          )}
        </div>
        <div className="flex justify-end px-4 pb-2 -mt-1">
          <button type="button" onClick={() => setShowExtraFilters(v => !v)} aria-expanded={showExtraFilters}
            className="text-xs text-accent-ink hover:underline flex items-center gap-1">
            {showExtraFilters ? 'Mostra meno filtri' : `Mostra più filtri${extraCount ? ` (${extraCount} attivi)` : ''}`}
            <svg className={`w-3 h-3 transition-transform ${showExtraFilters ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor"><path d="M5.3 7.3a1 1 0 011.4 0L10 10.6l3.3-3.3a1 1 0 111.4 1.4l-4 4a1 1 0 01-1.4 0l-4-4a1 1 0 010-1.4z" /></svg>
          </button>
        </div>
        </>
        )}
      </div>

      <div ref={tableRef} className="card p-0 overflow-hidden">
        <div ref={headerScrollRef} className="overflow-x-hidden">
          <div className="grid gap-x-3 px-4 py-2.5 bg-stone-50 border-b border-line text-xs font-medium text-muted uppercase tracking-wide"
            style={{ gridTemplateColumns: gridCols(showWarnCol), minWidth: TABLE_MIN_WIDTH }}>
            {showWarnCol && <div />}
            <div />
            <div>Cognome</div><div>Nome</div><div>Matricola</div><div>Sesso</div><div>Categoria</div>
            <div>Società</div><div>Nazionalità</div><div>Extra UE / Italia</div>
            <div>Data nascita</div><div>Email</div><div>Indirizzo</div><div>Città</div><div>Prov.</div><div>CAP</div>
            <div>Funzione</div><div>Reparto</div><div>Plant</div>
            <div>Mansione</div><div>Livello</div><div>Manager</div><div>Responsabile</div><div>Tipo contratto</div><div>Nome Osti</div><div>Nome Team System</div>
            <div>Assunzione</div><div>Cessazione</div>
            <div className="text-right">Giorni totale</div><div className="text-right">Giorni interinale</div><div className="text-right">Giorni STR</div><div className="text-right">Giorni esterni</div>
            <div className="text-center">Prova</div>
            <div className="text-center">Stato</div>
          </div>
        </div>
        <div ref={bodyScrollRef} onScroll={syncHeaderScroll} className="hr-table-scroll overflow-auto" style={{ maxHeight: bodyMaxHeight }}>
        {/* senza righe il contenuto non si allarga: il messaggio resta visibile */}
        <div style={{ minWidth: !loading && visible.length === 0 ? undefined : TABLE_MIN_WIDTH }}>
          {loading ? (
            <SkeletonTable rows={8} cols={6} />
          ) : visible.length === 0 ? (
            <EmptyState title="Nessun dipendente trovato" hint="Prova a cambiare o azzerare i filtri."
              action={hasFilters && <button type="button" className="btn-secondary" onClick={resetFilters}>Pulisci filtri</button>} />
          ) : (<>
            {winStart > 0 && <div style={{ height: winStart * ROW_H }} aria-hidden />}
            {visible.slice(winStart, winEnd).map(e => (
            // Riga cliccabile ma NON un <a>: dentro un link il browser trascina invece di selezionare il testo,
            // e il copia/incolla dalla tabella non funziona. Se c'è testo selezionato, il click non apre la scheda.
            <div key={e.id} role="link" tabIndex={0}
              onClick={ev => {
                if (window.getSelection()?.toString()) return;
                const href = `/hr/dipendenti/${e.id}`;
                if (ev.ctrlKey || ev.metaKey) window.open(href, '_blank'); else router.push(href);
              }}
              onKeyDown={ev => { if (ev.key === 'Enter') router.push(`/hr/dipendenti/${e.id}`); }}
              className="relative z-0 grid gap-x-3 px-4 py-3 border-b border-stone-50 last:border-b-0 bg-white hover:bg-stone-50 transition-colors items-center cursor-pointer select-text"
              style={{ gridTemplateColumns: gridCols(showWarnCol), height: ROW_H }}
            >
              {showWarnCol && (
                <div className="text-center">
                  {e.import_warning && (
                    <button
                      type="button" title={`${e.import_warning}${manage ? ' — clicca per segnare come risolto' : ''}`}
                      onClick={ev => { if (!manage) return; ev.preventDefault(); ev.stopPropagation(); clearImportWarning(e.id); }}
                      className="text-warning"
                    >
                      ⚠
                    </button>
                  )}
                </div>
              )}
              <div className="relative">
                <button
                  type="button"
                  title={e.tag_name ? `${e.tag_name}${manage ? ' — clicca per cambiare' : ''}` : (manage ? 'Assegna etichetta' : 'Nessuna etichetta')}
                  onClick={ev => {
                    if (!manage) return;
                    ev.preventDefault(); ev.stopPropagation();
                    if (tagMenuFor === e.id) { setTagMenuFor(null); return; }
                    const rect = ev.currentTarget.getBoundingClientRect();
                    setTagMenuPos({ top: rect.bottom + 4, left: rect.left });
                    setTagMenuFor(e.id);
                  }}
                  className={`w-3 h-3 rounded-full ${tagDotStyle(e.tag_color).className} ${manage ? 'cursor-pointer' : ''}`}
                  style={tagDotStyle(e.tag_color).style}
                />
                {tagMenuFor === e.id && tagMenuPos && createPortal(
                  <div
                    onClick={ev => { ev.preventDefault(); ev.stopPropagation(); }}
                    style={{ top: tagMenuPos.top, left: tagMenuPos.left }}
                    className="fixed z-50 bg-white border border-line rounded-ctl shadow-lg py-1 w-44 text-sm"
                  >
                    <button type="button" onClick={() => setEmployeeTag(e.id, null)} className="w-full text-left px-3 py-1.5 hover:bg-stone-50 text-muted">Nessuna</button>
                    {tags.filter(t => t.is_active).map(t => (
                      <button key={t.id} type="button" onClick={() => setEmployeeTag(e.id, t.id)} className="w-full flex items-center gap-2 text-left px-3 py-1.5 hover:bg-stone-50">
                        <span className={`w-2.5 h-2.5 rounded-full ${tagDotStyle(t.color).className}`} style={tagDotStyle(t.color).style} />{t.name}
                      </button>
                    ))}
                  </div>,
                  document.body
                )}
              </div>
              <div className="text-sm font-medium text-ink-800 truncate">{e.cognome}</div>
              <div className="text-sm text-ink-800 truncate">{e.nome}</div>
              <div className="text-sm text-muted truncate">{fmtMatricola(e.matricola) || '—'}</div>
              <div className="text-sm text-muted truncate">{e.sesso ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.categoria ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.contract_company_name ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.nazionalita?.toUpperCase() ?? '—'}</div>
              <div className="text-sm text-muted truncate">{tipoNazLabel(e.tipo_nazionalita) || '—'}</div>
              <div className="text-sm text-muted truncate">{dmy(e.data_nascita)}</div>
              <div className="text-sm text-muted truncate" title={e.email ?? undefined}>{e.email ?? '—'}</div>
              <div className="text-sm text-muted truncate" title={e.indirizzo ?? undefined}>{e.indirizzo ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.citta ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.provincia ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.cap ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.funzione_aziendale ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.reparto_name ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.plant_name ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.mansione ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.livello ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.manager_nome ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.capo_nome ?? '—'}</div>
              <div className="text-sm text-muted truncate">{e.tipo_contratto ?? '—'}</div>
              <div className="text-sm text-muted truncate" title={e.nome_osti ?? undefined}>{e.nome_osti ?? '—'}</div>
              <div className="text-sm text-muted truncate" title={e.nome_teamsystem ?? undefined}>{e.nome_teamsystem ?? '—'}</div>
              <div className="text-sm text-muted truncate">{dmy(e.data_assunzione)}</div>
              <div className="text-sm text-muted truncate">{dmy(e.data_cessazione)}</div>
              <div className="text-sm text-muted text-right tabular-nums">{e.giorni_totale || '—'}</div>
              <div className="text-sm text-muted text-right tabular-nums">{e.giorni_interinale || '—'}</div>
              <div className="text-sm text-muted text-right tabular-nums">{e.giorni_str || '—'}</div>
              <div className="text-sm text-muted text-right tabular-nums">{e.giorni_esterni || '—'}</div>
              <div className="text-center text-sm text-muted">{e.in_prova ? 'Sì' : '—'}</div>
              <div className="text-center">
                <StatusBadge tone={STATO_TONE[e.stato] ?? 'neutral'}>{STATO_LABEL[e.stato]}</StatusBadge>
              </div>
            </div>
            ))}
            {winEnd < visible.length && <div style={{ height: (visible.length - winEnd) * ROW_H }} aria-hidden />}
          </>)}
        </div>
        </div>
      </div>

      {promptDialog}
      {choiceDialog}
      {confirmDialog}

      {showMatricole && (
        <Modal onClose={() => setShowMatricole(false)} className="bg-white rounded-card shadow-xl max-w-lg max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-3 border-b border-stone-100">
              <h2 className="text-base font-medium text-ink-900">Prossima matricola</h2>
              <button onClick={() => setShowMatricole(false)} aria-label="Chiudi" className="text-muted hover:text-ink-800 text-lg leading-none px-2">×</button>
            </div>
            <div className="overflow-auto px-5 py-3">
              {!matricoleBands ? (
                <p className="text-sm text-muted py-6 text-center">Caricamento…</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-muted uppercase tracking-wide text-left">
                      <th className="py-1.5 font-medium">Fascia</th>
                      <th className="py-1.5 font-medium">Ultima usata</th>
                      <th className="py-1.5 font-medium">Prossima</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matricoleBands.map(b => (
                      <tr key={b.label} className="border-t border-stone-50">
                        <td className="py-2 text-muted"><span className="font-medium text-ink-800">{b.label}</span> <span className="text-muted">{b.from} – {b.to}</span></td>
                        <td className="py-2 text-muted">{b.last ?? '—'}</td>
                        <td className="py-2">
                          {b.next === null
                            ? <span className="text-xs text-danger">fascia esaurita</span>
                            : <span className="font-semibold text-ink-900">{b.next}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="text-xs text-muted mt-3">Calcolata sull&apos;ultima matricola numerica di ogni plant, includendo i dipendenti cessati.</p>
            </div>
        </Modal>
      )}

      {showNew && (
        <NewEmployeeModal
          departments={departments}
          plants={plants}
          companies={companies}
          tags={tags}
          funzioni={funzioni}
          onClose={() => setShowNew(false)}
          onCreated={() => { setShowNew(false); load(); }}
        />
      )}

      {anteprimaCess && (
        <CessazioniAnteprimaModal voci={anteprimaCess.voci}
          onChoice={scelte => { anteprimaCess.done(scelte); setAnteprimaCess(null); }} />
      )}
      {showDiscrepanze && <DiscrepanzeContrattiModal onClose={() => setShowDiscrepanze(false)} onDone={load} />}
      {showMancanti && <ContrattiMancantiModal onClose={() => setShowMancanti(false)} onDone={load} />}
      {showPlants && (
        <PlantsSettingsModal plants={plants} onClose={() => setShowPlants(false)} onChanged={load} />
      )}

      {showTags && (
        <TagsSettingsModal
          tags={tags}
          onClose={() => setShowTags(false)}
          onChanged={load}
        />
      )}
    </div>
  );
}
