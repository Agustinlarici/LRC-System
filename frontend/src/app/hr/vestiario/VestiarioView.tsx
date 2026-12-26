'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as XLSX from 'xlsx';
import { useAuth } from '@/lib/auth';
import type { HrEmployee, HrPlant } from '@/types';
import { MultiSelectDropdown } from '@/components/ui/MultiSelectDropdown';
import { PageHeader } from '@/components/ui/PageHeader';
import { Tabs } from '@/components/ui/Tabs';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { api } from '@/lib/api';
import { ColumnHeader, type SortDir } from './ColumnHeader';
import { ImportCapiModal, GestisciCapiModal, type Capo } from './CapiModals';
import { StatTile } from '@/components/ui/StatTile';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { FilterBar } from '@/components/ui/FilterBar';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

// Due pagine: Riepilogo (da ordinare) e Persone e consegne
const TABS = ['riepilogo', 'persone'] as const;
type Tab = typeof TABS[number];
const TAB_HREF: Record<Tab, string> = { riepilogo: '/hr/vestiario', persone: '/hr/vestiario/persone' };

type Dividi = '' | 'funzione' | 'responsabile';
const SENZA_FUNZIONE = 'Senza funzione';
const SENZA_RESP = 'Senza responsabile';
type Consegna = { employee_id: number; consegnato_il: string; giorni: number };
type StatoConsegna = '' | 'consegnato' | 'da_consegnare' | 'non_consegnare';
type OrdinePersone = 'nome' | 'funzione' | 'vecchie' | 'recenti';

// Data di oggi «YYYY-MM-DD» nel fuso del browser
function oggi() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const fmtData = (iso: string) => iso.split('-').reverse().join('/');
// Minuscolo e senza accenti, per cercare «mario rossi» o «rossi mario» allo stesso modo
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Casella arrotondata, un po' più grande del default; il segno di spunta è un SVG sul fondo
const CHECK = "h-5 w-5 cursor-pointer appearance-none rounded-md border-2 border-stone-400 bg-white bg-center bg-no-repeat transition-colors checked:border-ink-900 checked:bg-ink-900 checked:bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22 fill=%22none%22 stroke=%22white%22 stroke-width=%222.5%22 stroke-linecap=%22round%22 stroke-linejoin=%22round%22><path d=%22M3.5 8.5l3 3 6-7%22/></svg>')] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const LETTER_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '5XL'];

// Ordine naturale delle taglie: XS…5XL, poi il resto
function compareSize(a: string, b: string) {
  const ia = LETTER_ORDER.indexOf(a), ib = LETTER_ORDER.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
}

export function VestiarioView({ tab }: { tab: Tab }) {
  const router = useRouter();
  const { canView, canManage } = useAuth();
  const manage = canManage('hr');
  const allowed = canView('hr');

  const [employees, setEmployees] = useState<HrEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [funzioneSel, setFunzioneSel] = useState<string[]>([]);
  const [respSel, setRespSel] = useState<string[]>([]);
  const [societaSel, setSocietaSel] = useState<string[]>([]);
  const [sessoSel, setSessoSel] = useState<string[]>([]);
  const [plantSel, setPlantSel] = useState<string[]>([]);
  const [managerSel, setManagerSel] = useState<string[]>([]);
  const [contrattoSel, setContrattoSel] = useState<string[]>([]);
  const [plants, setPlants] = useState<HrPlant[]>([]);
  const [dividi, setDividi] = useState<Dividi>('');
  const [capi, setCapi] = useState<Capo[]>([]);
  const [taglie, setTaglie] = useState<{ employee_id: number; capo_id: number; taglia: string }[]>([]);
  const [consegne, setConsegne] = useState<Consegna[]>([]);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [dataSel, setDataSel] = useState(oggi);
  const [statoSel, setStatoSel] = useState<StatoConsegna>('');
  // Ordinamento e filtri dalle intestazioni della tabella (chiavi: nome, funzione, resp, gilet, capo:<id>, escluso, consegna, giorni)
  const [colSort, setColSort] = useState<{ key: string; dir: SortDir } | null>(null);
  const [colFiltri, setColFiltri] = useState<Record<string, string[]>>({});
  const [piuFiltri, setPiuFiltri] = useState(false);
  const [soloSenzaTaglie, setSoloSenzaTaglie] = useState(false);
  const [ordine, setOrdine] = useState<OrdinePersone>('nome');
  const [cerca, setCerca] = useState('');
  const [minGiorni, setMinGiorni] = useState('');
  const [saving, setSaving] = useState(false);
  const [errore, setErrore] = useState('');
  const [gilet, setGilet] = useState<Set<number>>(new Set());
  const [esclusi, setEsclusi] = useState<Set<number>>(new Set());   // «non consegnare»
  const [modal, setModal] = useState<'import' | 'gestisci' | null>(null);
  const [modificaTaglie, setModificaTaglie] = useState(false);

  async function loadCapi() {
    try {
      const [k, t, g, cg, ex] = await Promise.all([
        api.get<Capo[]>('/api/hr/vestiario/capi'),
        api.get<{ employee_id: number; capo_id: number; taglia: string }[]>('/api/hr/vestiario/taglie'),
        api.get<number[]>('/api/hr/vestiario/gilet'),
        api.get<Consegna[]>('/api/hr/vestiario/consegne'),
        api.get<number[]>('/api/hr/vestiario/esclusi'),
      ]);
      setCapi(k); setTaglie(t); setGilet(new Set(g)); setConsegne(cg); setEsclusi(new Set(ex));
    } catch { /* la pagina funziona anche senza capi */ }
  }

  useEffect(() => {
    if (!allowed) { setLoading(false); return; }
    void loadCapi();
    let cancelled = false;
    (async () => {
      const res = await fetch(`${BACKEND}/api/hr/employees`, { credentials: 'include' });
      if (cancelled) return;
      if (res.ok) setEmployees(await res.json());
      setLoading(false);
      try {
        const pr = await fetch(`${BACKEND}/api/hr/plants`, { credentials: 'include' });
        if (!cancelled && pr.ok) setPlants(await pr.json());
      } catch { /* senza elenco plant il filtro resta vuoto */ }
    })();
    return () => { cancelled = true; };
  }, [allowed]);

  // I cessati non servono mai: niente vestiario da ordinare
  const attivi = useMemo(() => employees.filter(e => e.stato !== 'cessato'), [employees]);

  const funzioneOf = (e: HrEmployee) => e.funzione_aziendale?.trim() || SENZA_FUNZIONE;
  const respOf = (e: HrEmployee) => {
    const c = e.capo_id != null ? employees.find(x => x.id === e.capo_id) : null;
    return c ? `${c.cognome} ${c.nome}` : SENZA_RESP;
  };

  const funzioneOptions = useMemo(
    () => Array.from(new Set(attivi.map(funzioneOf))).sort((a, b) => a.localeCompare(b)).map(v => ({ value: v, label: v })),
    [attivi],
  );
  // Responsabili = chi ha persone sotto di sé
  const respOptions = useMemo(
    () => attivi.filter(e => e.n_riporti > 0).sort((a, b) => a.cognome.localeCompare(b.cognome) || a.nome.localeCompare(b.nome))
      .map(e => ({ value: String(e.id), label: `${e.cognome} ${e.nome}` })),
    [attivi],
  );

  // Società di contratto presenti tra i dipendenti attivi
  const societaOptions = useMemo(() => {
    const m = new Map<number, string>();
    for (const e of attivi) if (e.contract_company_id != null) m.set(e.contract_company_id, e.contract_company_name ?? String(e.contract_company_id));
    return Array.from(m, ([id, name]) => ({ value: String(id), label: name })).sort((a, b) => a.label.localeCompare(b.label));
  }, [attivi]);

  // Manager e tipo contratto presenti tra i dipendenti attivi
  const distinct = (pick: (e: HrEmployee) => string | null | undefined) =>
    Array.from(new Set(attivi.map(pick).map(v => v?.trim()).filter((v): v is string => !!v)))
      .sort((a, b) => a.localeCompare(b)).map(v => ({ value: v, label: v }));
  const managerOptions = useMemo(() => distinct(e => e.manager_nome), [attivi]);
  const contrattoOptions = useMemo(() => distinct(e => e.tipo_contratto), [attivi]);
  const plantOptions = useMemo(() => {
    const usati = new Set(attivi.flatMap(e => e.plant_ids ?? []));
    return plants.filter(p => usati.has(p.id)).map(p => ({ value: String(p.id), label: p.name }));
  }, [attivi, plants]);

  // Consegna del vestiario: una data per dipendente
  const consegnaOf = useMemo(() => new Map(consegne.map(c => [c.employee_id, c])), [consegne]);
  const minG = minGiorni.trim() === '' ? null : Math.max(0, parseInt(minGiorni, 10) || 0);

  // taglia di ogni dipendente per capo: "employee_id:capo_id" → taglia
  const tagliaOf = useMemo(() => new Map(taglie.map(t => [`${t.employee_id}:${t.capo_id}`, t.taglia])), [taglie]);
  // «Non consegnare» e «gilet» = niente altri capi da ordinare: non è un'anagrafica incompleta
  const senzaTaglie = (e: HrEmployee) => !esclusi.has(e.id) && !gilet.has(e.id) && !capi.some(k => tagliaOf.has(`${e.id}:${k.id}`));

  // Persone dopo tutti i filtri tranne stato consegna e «senza taglie»: i contatori in alto partono da qui,
  // così restano gli stessi quando si clicca su uno di loro
  const base = useMemo(() => {
    const parole = norm(cerca).split(/\s+/).filter(Boolean);
    return attivi.filter(e => {
      const c = consegnaOf.get(e.id);
      if (parole.length) {
        const nomeCompleto = norm(`${e.cognome} ${e.nome}`);
        if (!parole.every(p => nomeCompleto.includes(p))) return false;
      }
      if (funzioneSel.length && !funzioneSel.includes(funzioneOf(e))) return false;
      if (respSel.length && !(e.capo_id != null && respSel.includes(String(e.capo_id)))) return false;
      if (societaSel.length && !(e.contract_company_id != null && societaSel.includes(String(e.contract_company_id)))) return false;
      if (sessoSel.length && !sessoSel.includes((e.sesso ?? '').trim().toUpperCase())) return false;
      if (plantSel.length && !(e.plant_ids ?? []).some(id => plantSel.includes(String(id)))) return false;
      if (managerSel.length && !managerSel.includes(e.manager_nome?.trim() ?? '')) return false;
      if (contrattoSel.length && !contrattoSel.includes(e.tipo_contratto?.trim() ?? '')) return false;
      if (minG != null && (!c || c.giorni <= minG)) return false;   // «più di N giorni»
      return true;
    });
  }, [attivi, cerca, funzioneSel, respSel, societaSel, sessoSel, plantSel, managerSel, contrattoSel, minG, consegnaOf]);

  // Le stesse persone filtrate valgono per le due pagine: l'elenco e il riepilogo da ordinare
  const rows = useMemo(() => base.filter(e => {
    const c = consegnaOf.get(e.id);
    if (statoSel === 'consegnato' && !c) return false;
    if (statoSel === 'da_consegnare' && (c || esclusi.has(e.id))) return false;
    if (statoSel === 'non_consegnare' && !esclusi.has(e.id)) return false;
    if (soloSenzaTaglie && !senzaTaglie(e)) return false;
    return true;
  }), [base, statoSel, soloSenzaTaglie, consegnaOf, esclusi, capi, tagliaOf, gilet]);

  const groupOf = (e: HrEmployee) => (dividi === 'responsabile' ? respOf(e) : funzioneOf(e));

  // Colonne della divisione scelta (funzioni o responsabili presenti nel filtro)
  const groupCols = useMemo(
    () => (dividi ? Array.from(new Set(rows.map(groupOf))).sort((a, b) => a.localeCompare(b)) : []),
    [rows, dividi],
  );

  // Per ogni capo+colore: taglia → totale e per gruppo (solo i dipendenti filtrati)
  const riepilogoCapi = useMemo(() => {
    const empIds = new Map(rows.map(e => [e.id, e]));
    return capi.map(k => {
      const map = new Map<string, { tot: number; byGroup: Map<string, number> }>();
      for (const t of taglie) {
        if (t.capo_id !== k.id) continue;
        const e = empIds.get(t.employee_id);
        if (!e || gilet.has(e.id) || esclusi.has(e.id)) continue;   // con il gilet gli altri capi non si ordinano; «non consegnare» non si ordina nulla
        const slot = map.get(t.taglia) ?? { tot: 0, byGroup: new Map() };
        slot.tot++;
        if (dividi) { const g = groupOf(e); slot.byGroup.set(g, (slot.byGroup.get(g) ?? 0) + 1); }
        map.set(t.taglia, slot);
      }
      const sizes = Array.from(map.entries()).sort((a, b) => compareSize(a[0], b[0]));
      return { ...k, sizes, totale: sizes.reduce((n, [, v]) => n + v.tot, 0) };
    });
  }, [capi, taglie, rows, dividi, gilet, esclusi]);

  const nGilet = useMemo(() => rows.filter(e => gilet.has(e.id) && !esclusi.has(e.id)).length, [rows, gilet, esclusi]);

  const nSenzaTaglie = useMemo(() => base.filter(senzaTaglie).length, [base, senzaTaglie]);

  const perNome = (a: HrEmployee, b: HrEmployee) => a.cognome.localeCompare(b.cognome) || a.nome.localeCompare(b.nome);
  const elenco = useMemo(
    () => [...rows].sort((a, b) => funzioneOf(a).localeCompare(funzioneOf(b)) || perNome(a, b)),
    [rows],
  );

  // Valore di una persona in una colonna: serve sia per i filtri sia per l'ordinamento
  const VUOTO = '—';
  const colValue = (e: HrEmployee, key: string): string => {
    if (key === 'funzione') return funzioneOf(e);
    if (key === 'resp') return respOf(e) === SENZA_RESP ? VUOTO : respOf(e);
    if (key === 'gilet') return gilet.has(e.id) ? 'SI' : 'No';
    if (key === 'escluso') return esclusi.has(e.id) ? 'Sì' : 'No';
    if (key === 'consegna') return consegnaOf.has(e.id) ? 'Consegnato' : esclusi.has(e.id) ? 'Non consegnare' : 'Da consegnare';
    if (key.startsWith('capo:')) return tagliaOf.get(`${e.id}:${key.slice(5)}`) || VUOTO;
    return '';
  };
  const colOptions = (key: string) => {
    const vals = Array.from(new Set(rows.map(e => colValue(e, key))));
    vals.sort(key.startsWith('capo:') ? (a, b) => (a === VUOTO ? 1 : b === VUOTO ? -1 : compareSize(a, b)) : (a, b) => a.localeCompare(b));
    return vals.map(v => ({ value: v, label: v }));
  };
  const colFiltrati = Object.values(colFiltri).some(v => v.length > 0);

  // Elenco persone nell'ordine scelto (i filtri della barra sono già applicati in `rows`)
  const righePersone = useMemo(() => {
    const list = rows.filter(e => Object.entries(colFiltri).every(([k, v]) => !v.length || v.includes(colValue(e, k))));
    if (colSort) {
      const m = colSort.dir === 'asc' ? 1 : -1;
      const { key } = colSort;
      return list.sort((a, b) => {
        if (key === 'nome') return m * perNome(a, b);
        if (key === 'giorni' || key === 'consegna') {
          // senza consegna sempre in fondo; la data più vecchia = più giorni
          const ca = consegnaOf.get(a.id), cb = consegnaOf.get(b.id);
          if (!ca || !cb) return !ca && !cb ? perNome(a, b) : !ca ? 1 : -1;
          return m * (key === 'giorni' ? ca.giorni - cb.giorni : ca.consegnato_il.localeCompare(cb.consegnato_il)) || perNome(a, b);
        }
        const va = colValue(a, key), vb = colValue(b, key);
        if (key.startsWith('capo:') && (va === VUOTO || vb === VUOTO)) return va === vb ? perNome(a, b) : va === VUOTO ? 1 : -1;
        const r = key.startsWith('capo:') ? compareSize(va, vb) : va.localeCompare(vb);
        return m * r || perNome(a, b);
      });
    }
    return list.sort((a, b) => {
      if (ordine === 'nome') return perNome(a, b);
      if (ordine === 'funzione') return funzioneOf(a).localeCompare(funzioneOf(b)) || perNome(a, b);
      const ga = consegnaOf.get(a.id)?.giorni, gb = consegnaOf.get(b.id)?.giorni;
      // chi non ha ancora ricevuto nulla va in fondo, in entrambi gli ordini
      if (ga == null || gb == null) return ga == null && gb == null ? perNome(a, b) : ga == null ? 1 : -1;
      return (ordine === 'vecchie' ? gb - ga : ga - gb) || perNome(a, b);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, consegnaOf, ordine, colSort, colFiltri, esclusi, gilet, tagliaOf, employees]);

  const nConsegnati = useMemo(() => base.filter(e => consegnaOf.has(e.id)).length, [base, consegnaOf]);
  const nEsclusi = useMemo(() => base.filter(e => esclusi.has(e.id) && !consegnaOf.has(e.id)).length, [base, esclusi, consegnaOf]);
  const nDaConsegnare = base.length - nConsegnati - nEsclusi;
  const selVisibili = righePersone.filter(e => sel.has(e.id));
  const tuttiSel = righePersone.length > 0 && selVisibili.length === righePersone.length;

  function toggleSel(id: number) {
    setSel(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  function toggleTutti() {
    setSel(tuttiSel ? new Set() : new Set(righePersone.map(e => e.id)));
  }

  async function azioneConsegna(annulla: boolean) {
    const ids = selVisibili.map(e => e.id);
    if (!ids.length) return;
    setSaving(true); setErrore('');
    try {
      if (annulla) await api.post('/api/hr/vestiario/consegne/annulla', { employee_ids: ids });
      else await api.put('/api/hr/vestiario/consegne', { employee_ids: ids, data: dataSel });
      setSel(new Set());
      await loadCapi();
    } catch (e) {
      setErrore(e instanceof Error ? e.message : 'Operazione non riuscita');
    } finally { setSaving(false); }
  }

  // Cambio manuale della taglia (vuoto = nessuna taglia): si vede subito, si rimette a posto se il salvataggio fallisce
  async function salvaTaglia(employeeId: number, capoId: number, valore: string) {
    const taglia = valore || null;
    const prima = taglie;
    setErrore('');
    setTaglie(prev => {
      const resto = prev.filter(t => !(t.employee_id === employeeId && t.capo_id === capoId));
      return taglia ? [...resto, { employee_id: employeeId, capo_id: capoId, taglia }] : resto;
    });
    try {
      await api.put('/api/hr/vestiario/taglie', { employee_id: employeeId, capo_id: capoId, taglia });
    } catch (e) {
      setTaglie(prima);
      setErrore(e instanceof Error ? e.message : 'Taglia non salvata');
    }
  }

  // Gilet sì/no e «non consegnare»: si vedono subito, si rimettono a posto se il salvataggio fallisce
  async function salvaFlag(url: string, campo: 'gilet' | 'escluso', employeeId: number, valore: boolean) {
    const set = campo === 'gilet' ? setGilet : setEsclusi;
    setErrore('');
    const cambia = (v: boolean) => set(prev => { const n = new Set(prev); if (v) n.add(employeeId); else n.delete(employeeId); return n; });
    cambia(valore);
    try {
      await api.put(url, { employee_id: employeeId, [campo]: valore });
    } catch (e) {
      cambia(!valore);
      setErrore(e instanceof Error ? e.message : 'Modifica non salvata');
    }
  }

  function exportExcel() {
    const wb = XLSX.utils.book_new();
    // Foglio 1: riepilogo da ordinare (capo + colore × taglia, con reparti)
    const ordine: Record<string, string | number>[] = [];
    for (const k of riepilogoCapi) {
      for (const [taglia, v] of k.sizes) {
        const r: Record<string, string | number> = { Capo: k.nome, Colore: k.colore, Taglia: taglia, Totale: v.tot };
        for (const g of groupCols) r[g] = v.byGroup.get(g) ?? 0;
        ordine.push(r);
      }
    }
    if (nGilet > 0) ordine.push({ Capo: 'GILET', Colore: '', Taglia: 'SI', Totale: nGilet });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ordine), 'Riepilogo');
    // Foglio 2: elenco persone, una colonna per capo
    const persone = elenco.map(e => {
      const r: Record<string, string> = { Cognome: e.cognome, Nome: e.nome, Matricola: e.matricola ?? '', Funzione: e.funzione_aziendale ?? '', Responsabile: respOf(e) === SENZA_RESP ? '' : respOf(e) };
      r.Gilet = gilet.has(e.id) ? 'SI' : '';
      for (const k of capi) r[k.colore ? `${k.nome} (${k.colore})` : k.nome] = tagliaOf.get(`${e.id}:${k.id}`) ?? '';
      r['Non consegnare'] = esclusi.has(e.id) ? 'SI' : '';
      const c = consegnaOf.get(e.id);
      r['Consegnato il'] = c ? fmtData(c.consegnato_il) : '';
      r.Giorni = c ? String(c.giorni) : '';
      return r;
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(persone), 'Elenco');
    XLSX.writeFile(wb, `vestiario-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  if (!allowed) {
    return (
      <div>
        <PageHeader title="Vestiario" back={{ label: 'Risorse Umane', href: '/hr' }} />
        <div className="card"><EmptyState title="Accesso non consentito" hint="Questa sezione è riservata a HR." /></div>
      </div>
    );
  }

  // Filtri attivi come «chip» che si tolgono con la X
  const etichette = (opts: { value: string; label: string }[], sel: string[]) =>
    sel.length <= 2 ? sel.map(v => opts.find(o => o.value === v)?.label ?? v).join(', ') : `${sel.length} selezionati`;
  const chips: { key: string; label: string; clear: () => void }[] = [];
  if (funzioneSel.length) chips.push({ key: 'funzione', label: `Funzione: ${etichette(funzioneOptions, funzioneSel)}`, clear: () => setFunzioneSel([]) });
  if (respSel.length) chips.push({ key: 'resp', label: `Responsabile: ${etichette(respOptions, respSel)}`, clear: () => setRespSel([]) });
  if (managerSel.length) chips.push({ key: 'manager', label: `Manager: ${etichette(managerOptions, managerSel)}`, clear: () => setManagerSel([]) });
  if (plantSel.length) chips.push({ key: 'plant', label: `Plant: ${etichette(plantOptions, plantSel)}`, clear: () => setPlantSel([]) });
  if (societaSel.length) chips.push({ key: 'societa', label: `Società: ${etichette(societaOptions, societaSel)}`, clear: () => setSocietaSel([]) });
  if (contrattoSel.length) chips.push({ key: 'contratto', label: `Contratto: ${etichette(contrattoOptions, contrattoSel)}`, clear: () => setContrattoSel([]) });
  if (sessoSel.length) chips.push({ key: 'sesso', label: `Sesso: ${sessoSel.join(', ')}`, clear: () => setSessoSel([]) });
  if (minG != null) chips.push({ key: 'giorni', label: `Consegnato da più di ${minG} giorni`, clear: () => setMinGiorni('') });
  if (cerca.trim()) chips.push({ key: 'cerca', label: `Cerca: ${cerca.trim()}`, clear: () => setCerca('') });
  // Quanti filtri stanno dentro «Più filtri» (quelli non sempre visibili)
  const nNascosti = [respSel, managerSel, plantSel, societaSel, contrattoSel, sessoSel].filter(v => v.length).length + (minG != null ? 1 : 0);
  function azzeraTutto() {
    setFunzioneSel([]); setRespSel([]); setManagerSel([]); setPlantSel([]); setSocietaSel([]); setContrattoSel([]);
    setSessoSel([]); setMinGiorni(''); setCerca(''); setStatoSel(''); setSoloSenzaTaglie(false);
  }
  // Tessere con i totali: cliccabili, quella attiva ha il bordo celeste
  const tessere: { key: string; label: string; n: number; attiva: boolean; onClick: () => void; warn?: boolean }[] = [
    { key: 'tutti', label: base.length === 1 ? 'Persona' : 'Persone', n: base.length, attiva: !statoSel && !soloSenzaTaglie, onClick: () => { setStatoSel(''); setSoloSenzaTaglie(false); } },
    { key: 'consegnato', label: 'Consegnato', n: nConsegnati, attiva: statoSel === 'consegnato', onClick: () => scegliStato(statoSel === 'consegnato' ? '' : 'consegnato') },
    { key: 'da', label: 'Da consegnare', n: nDaConsegnare, attiva: statoSel === 'da_consegnare', onClick: () => scegliStato(statoSel === 'da_consegnare' ? '' : 'da_consegnare') },
    { key: 'non', label: 'Non consegnare', n: nEsclusi, attiva: statoSel === 'non_consegnare', onClick: () => scegliStato(statoSel === 'non_consegnare' ? '' : 'non_consegnare') },
    ...(capi.length > 0 ? [{ key: 'senza', label: 'Senza nessuna taglia', n: nSenzaTaglie, attiva: soloSenzaTaglie, warn: nSenzaTaglie > 0, onClick: () => { setStatoSel(''); setSoloSenzaTaglie(v => !v); } }] : []),
  ];
  // Proprietà comuni delle intestazioni: ordinamento (↑ → ↓ → nessuno) e, se richiesto, filtro per valori
  const hd = (key: string, filtro = false) => ({
    sortDir: colSort?.key === key ? colSort.dir : null,
    onSort: () => setColSort(colSort?.key !== key ? { key, dir: 'asc' } : colSort.dir === 'asc' ? { key, dir: 'desc' } : null),
    ...(filtro ? {
      options: colOptions(key),
      selected: colFiltri[key] ?? [],
      onChange: (v: string[]) => setColFiltri(f => ({ ...f, [key]: v })),
    } : {}),
  });
  // Stato consegna e «senza taglie» si escludono a vicenda: scegliendo uno si toglie l'altro
  const scegliStato = (v: StatoConsegna) => { setStatoSel(v); setSoloSenzaTaglie(false); };
  const cell = (n: number) => (n > 0 ? n : <span className="text-stone-300">·</span>);

  // Barra dei filtri: sta dentro la card della tabella (o da sola sopra le card del riepilogo)
  const filtri = (
    <div className="border-b border-line">
      <FilterBar>
        <input type="search" className="input" value={cerca} onChange={e => setCerca(e.target.value)} placeholder="Nome o cognome" aria-label="Nome o cognome" />
        <div role="group" aria-label="Funzione">
          <MultiSelectDropdown className="w-full" options={funzioneOptions} selected={funzioneSel} onChange={setFunzioneSel} allLabel="Tutte le funzioni" />
        </div>
        {tab === 'persone' && (
          <select className="input" aria-label="Ordina per" value={ordine} onChange={e => { setOrdine(e.target.value as OrdinePersone); setColSort(null); }}>
            <option value="nome">Ordina: cognome</option>
            <option value="funzione">Ordina: funzione</option>
            <option value="vecchie">Consegna più vecchia</option>
            <option value="recenti">Consegna più recente</option>
          </select>
        )}
        {tab === 'riepilogo' && (
          <select className="input" aria-label="Dividi per" value={dividi} onChange={e => setDividi(e.target.value as Dividi)}>
            <option value="">Solo totali</option>
            <option value="funzione">Dividi per funzione</option>
            <option value="responsabile">Dividi per responsabile</option>
          </select>
        )}
        <button type="button" onClick={() => setPiuFiltri(v => !v)} aria-expanded={piuFiltri} className="btn-secondary text-sm">
          Più filtri{nNascosti > 0 && <span className="ml-1.5 rounded-full bg-accent-soft px-1.5 text-xs font-semibold text-accent-ink">{nNascosti}</span>}
        </button>
        {piuFiltri && (<>
          <div role="group" aria-label="Responsabile">
            <MultiSelectDropdown className="w-full" options={respOptions} selected={respSel} onChange={setRespSel} allLabel="Tutti i responsabili" />
          </div>
          <div role="group" aria-label="Manager">
            <MultiSelectDropdown className="w-full" options={managerOptions} selected={managerSel} onChange={setManagerSel} allLabel="Tutti i manager" />
          </div>
          <div role="group" aria-label="Plant">
            <MultiSelectDropdown className="w-full" options={plantOptions} selected={plantSel} onChange={setPlantSel} allLabel="Tutti i plant" />
          </div>
          <div role="group" aria-label="Società contratto">
            <MultiSelectDropdown className="w-full" options={societaOptions} selected={societaSel} onChange={setSocietaSel} allLabel="Tutte le società" />
          </div>
          <div role="group" aria-label="Tipo contratto">
            <MultiSelectDropdown className="w-full" options={contrattoOptions} selected={contrattoSel} onChange={setContrattoSel} allLabel="Tutti i tipi" />
          </div>
          <div role="group" aria-label="Sesso">
            <MultiSelectDropdown className="w-full" options={[{ value: 'M', label: 'M' }, { value: 'F', label: 'F' }]} selected={sessoSel} onChange={setSessoSel} allLabel="Tutti i sessi" />
          </div>
          <input type="number" min={0} className="input" value={minGiorni} onChange={e => setMinGiorni(e.target.value)} placeholder="Consegnato da più di (giorni)" aria-label="Consegnato da più di (giorni)" />
        </>)}
      </FilterBar>
      {(chips.length > 0 || statoSel || soloSenzaTaglie) && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
          {chips.map(c => (
            <span key={c.key} className="inline-flex items-center gap-1 rounded-full bg-stone-100 py-0.5 pl-2.5 pr-1 text-xs text-stone-700">
              {c.label}
              <button type="button" onClick={c.clear} aria-label={`Togli filtro: ${c.label}`} className="rounded-full p-0.5 text-muted hover:bg-stone-200 hover:text-ink-900">
                <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M4 4l8 8M12 4l-8 8" /></svg>
              </button>
            </span>
          ))}
          <button type="button" onClick={azzeraTutto} className="text-xs text-accent-ink hover:underline">Azzera tutto</button>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Vestiario"
        back={{ label: 'Risorse Umane', href: '/hr' }}
        actions={<>
          <ActionMenu label="Altro" items={[{ label: 'Esporta Excel', onClick: exportExcel, disabled: !rows.length }]} />
          <button onClick={() => setModal('gestisci')} className="btn-secondary text-sm">Capi e colori</button>
          <button onClick={() => setModal('import')} className="btn-primary text-sm">Importa Excel</button>
        </>}
      />

      <Tabs tabs={TABS} value={tab} onChange={t => router.push(TAB_HREF[t])} labels={{ riepilogo: 'Riepilogo', persone: 'Persone e consegne' }} />

      {tab === 'riepilogo' && <div className="card !p-0 [&>div]:border-b-0">{filtri}</div>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tessere.map(t => (
          <StatTile key={t.key} label={t.label} value={t.n} tone={t.warn ? 'warning' : undefined} onClick={t.onClick} active={t.attiva} />
        ))}
      </div>

      {tab === 'riepilogo' ? (
        loading ? (
          <SkeletonTable rows={6} cols={5} />
        ) : rows.length === 0 ? (
          <div className="card">
            <EmptyState title="Nessun dipendente" hint="Cambia i filtri per vedere altri risultati."
              action={(chips.length > 0 || statoSel || soloSenzaTaglie) && <button type="button" className="btn-secondary" onClick={azzeraTutto}>Azzera tutto</button>} />
          </div>
        ) : (
          capi.length === 0 && gilet.size === 0 ? (
            <div className="card"><EmptyState title="Nessun capo" hint="Importa un Excel con le taglie per creare capi e colori."
              action={<button type="button" className="btn-primary" onClick={() => setModal('import')}>Importa Excel</button>} /></div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-4">
              {nGilet > 0 && (
                <div className="card !p-0">
                  <div className="flex items-baseline justify-between gap-3 px-4 py-3">
                    <h2 className="font-semibold text-ink-900">Gilet</h2>
                    <span className="whitespace-nowrap text-sm text-muted">{nGilet} da ordinare</span>
                  </div>
                  <p className="border-t border-line px-4 py-2 text-xs text-muted">Chi ha il gilet non conta negli altri capi.</p>
                </div>
              )}
              {riepilogoCapi.map(k => (
                <div key={k.id} className="card overflow-x-auto !p-0">
                  <div className="flex items-baseline justify-between gap-3 border-b border-line px-4 py-3">
                    <h2 className="font-semibold text-ink-900">{k.nome}{k.colore && <span className="ml-2 font-normal text-muted">{k.colore}</span>}</h2>
                    <span className="whitespace-nowrap text-sm text-muted">{k.totale} da ordinare</span>
                  </div>
                  {k.sizes.length === 0 ? (
                    <EmptyState title="Nessuna taglia" />
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                          <th className="px-4 py-2 font-medium">Taglia</th>
                          {groupCols.map(g => <th key={g} className="px-3 py-2 text-right font-medium">{g}</th>)}
                          <th className="px-4 py-2 text-right font-medium">Totale</th>
                        </tr>
                      </thead>
                      <tbody>
                        {k.sizes.map(([taglia, v]) => (
                          <tr key={taglia} className="border-b border-line last:border-0">
                            <td className="px-4 py-2 font-medium text-ink-900">{taglia}</td>
                            {groupCols.map(g => <td key={g} className="px-3 py-2 text-right tabular-nums">{cell(v.byGroup.get(g) ?? 0)}</td>)}
                            <td className="px-4 py-2 text-right font-semibold tabular-nums text-ink-900">{v.tot}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              ))}
            </div>
          )
        )
      ) : (
        <div className="card !p-0">
          {filtri}
          {loading ? (
            <SkeletonTable rows={6} cols={5} />
          ) : rows.length === 0 ? (
            <EmptyState title="Nessun dipendente" hint="Cambia i filtri per vedere altri risultati."
              action={(chips.length > 0 || statoSel || soloSenzaTaglie) && <button type="button" className="btn-secondary" onClick={azzeraTutto}>Azzera tutto</button>} />
          ) : (<>
            {manage && (
              <div className="flex flex-wrap items-end gap-3 border-b border-line px-4 py-3">
                {selVisibili.length > 0 ? (
                  <>
                    <span className="self-center text-sm font-medium text-ink-900">{selVisibili.length} {selVisibili.length === 1 ? 'selezionato' : 'selezionati'}</span>
                    <div className="w-44">
                      <label className="label">Data di consegna</label>
                      <input type="date" className="input" value={dataSel} max={oggi()} onChange={e => setDataSel(e.target.value)} />
                    </div>
                    <button onClick={() => void azioneConsegna(false)} disabled={saving || !dataSel} className="btn-primary text-sm">
                      Segna come consegnato
                    </button>
                    <button onClick={() => void azioneConsegna(true)} disabled={saving} className="btn-secondary text-sm">
                      Annulla consegna
                    </button>
                    <button onClick={() => setSel(new Set())} className="text-sm text-accent-ink hover:underline">Deseleziona</button>
                  </>
                ) : (
                  <span className="self-center text-sm text-muted">Seleziona le persone per segnare o annullare una consegna.</span>
                )}
                {capi.length > 0 && (
                  <button onClick={() => setModificaTaglie(v => !v)} className={`${modificaTaglie ? 'btn-primary' : 'btn-secondary'} text-sm sm:ml-auto`}>
                    {modificaTaglie ? 'Fine modifica' : 'Modifica taglie e gilet'}
                  </button>
                )}
                {errore && <span className="text-sm text-danger">{errore}</span>}
              </div>
            )}
            {(colFiltrati || colSort) && (
              <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2 text-sm text-muted">
                {colFiltrati && <span>Filtri di colonna attivi: {righePersone.length} di {rows.length} persone</span>}
                <button type="button" className="text-accent-ink hover:underline" onClick={() => { setColFiltri({}); setColSort(null); }}>
                  Azzera filtri e ordine delle colonne
                </button>
              </div>
            )}
            {righePersone.length === 0 ? (
              <EmptyState title="Nessun risultato" hint="Cambia i filtri per vedere altre persone."
                action={<button type="button" className="btn-secondary" onClick={() => { azzeraTutto(); setColFiltri({}); setColSort(null); }}>Azzera i filtri</button>} />
            ) : (
              <div className="max-h-[70vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-stone-50">
                  <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                    {manage && (
                      <th className="w-14 p-0">
                        <label className="flex cursor-pointer items-center justify-center px-4 py-3">
                          <input type="checkbox" className={CHECK} checked={tuttiSel} onChange={toggleTutti} aria-label="Seleziona tutti" />
                        </label>
                      </th>
                    )}
                    <ColumnHeader label="Dipendente" className="!px-4" {...hd('nome')} />
                    <ColumnHeader label="Funzione" {...hd('funzione', true)} />
                    <ColumnHeader label="Responsabile" {...hd('resp', true)} />
                    <ColumnHeader label="Gilet" {...hd('gilet', true)} />
                    {capi.map(k => <ColumnHeader key={k.id} label={k.nome} sub={k.colore && <span className="block text-xs normal-case tracking-normal">{k.colore}</span>} {...hd(`capo:${k.id}`, true)} />)}
                    <ColumnHeader label="Non consegnare" {...hd('escluso', true)} />
                    <ColumnHeader label="Consegnato il" {...hd('consegna', true)} />
                    <ColumnHeader label="Giorni" align="right" {...hd('giorni')} />
                  </tr>
                </thead>
                <tbody>
                  {righePersone.map(e => {
                    const c = consegnaOf.get(e.id);
                    const escl = esclusi.has(e.id);
                    return (
                      <tr key={e.id} className={`border-b border-line/60 last:border-0 ${escl ? 'bg-stone-400/60 text-stone-800 hover:bg-stone-400/70' : 'hover:bg-stone-50'}`}>
                        {manage && (
                          <td className="p-0">
                            <label className="flex cursor-pointer items-center justify-center px-4 py-3">
                              <input type="checkbox" className={CHECK} checked={sel.has(e.id)} onChange={() => toggleSel(e.id)} aria-label={`Seleziona ${e.cognome} ${e.nome}`} />
                            </label>
                          </td>
                        )}
                        <td className="px-4 py-2.5">
                          <Link href={`/hr/dipendenti/${e.id}`} className="font-medium text-ink-900 hover:text-accent-ink">{e.cognome} {e.nome}</Link>
                        </td>
                        <td className="px-3 py-2">{e.funzione_aziendale ?? '—'}</td>
                        <td className="px-3 py-2">{respOf(e) === SENZA_RESP ? '—' : respOf(e)}</td>
                        <td className="px-3 py-2">
                          {manage && modificaTaglie ? (
                            <select
                              className="input !w-20 !px-2 !py-1 text-sm" value={gilet.has(e.id) ? 'si' : 'no'}
                              aria-label={`Gilet di ${e.cognome} ${e.nome}`}
                              onChange={ev => void salvaFlag('/api/hr/vestiario/gilet', 'gilet', e.id, ev.target.value === 'si')}
                            >
                              <option value="no">No</option>
                              <option value="si">Sì</option>
                            </select>
                          ) : (gilet.has(e.id) ? 'SI' : <span className={escl ? 'text-stone-500' : 'text-stone-300'}>·</span>)}
                        </td>
                        {capi.map(k => {
                          const taglia = tagliaOf.get(`${e.id}:${k.id}`) ?? '';
                          return (
                            <td key={k.id} className="px-3 py-2">
                              {manage && modificaTaglie ? (
                                <select
                                  className="input !w-20 !px-2 !py-1 text-sm" value={taglia}
                                  aria-label={`Taglia ${k.nome} ${k.colore} di ${e.cognome} ${e.nome}`}
                                  onChange={ev => void salvaTaglia(e.id, k.id, ev.target.value)}
                                >
                                  <option value="">—</option>
                                  {LETTER_ORDER.map(t => <option key={t} value={t}>{t}</option>)}
                                </select>
                              ) : (taglia ? <span className="inline-flex min-w-8 justify-center rounded-ctl bg-stone-100 px-1.5 py-0.5 text-xs font-semibold text-ink-900">{taglia}</span> : <span className="text-stone-300">·</span>)}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2">
                          <input
                            type="checkbox" className="h-5 w-5" checked={escl} disabled={!(manage && modificaTaglie)}
                            aria-label={`Non consegnare a ${e.cognome} ${e.nome}`}
                            onChange={ev => void salvaFlag('/api/hr/vestiario/esclusi', 'escluso', e.id, ev.target.checked)}
                          />
                        </td>
                        <td className="px-3 py-2">{c ? <StatusBadge tone="success">{fmtData(c.consegnato_il)}</StatusBadge> : escl ? <StatusBadge tone="neutral">Non consegnare</StatusBadge> : <StatusBadge tone="warning">Da consegnare</StatusBadge>}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-ink-900">{c ? c.giorni : <span className="text-stone-300">·</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            )}
          </>)}
        </div>
      )}
      {modal === 'import' && <ImportCapiModal onClose={() => setModal(null)} onDone={() => { setModal(null); void loadCapi(); }} />}
      {modal === 'gestisci' && <GestisciCapiModal capi={capi} onClose={() => setModal(null)} onChanged={() => void loadCapi()} />}
    </div>
  );
}
