'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Tabs } from '@/components/ui/Tabs';
import { Segmented } from '@/components/ui/Segmented';
import { useConfirmDialog } from '@/components/ui/PromptDialog';
import { useToast } from '@/components/ui/Toast';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { StatusBadge, type Tone } from '@/components/ui/StatusBadge';
import { Skeleton, SkeletonCard, SkeletonTable } from '@/components/ui/Skeleton';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

type Department = { id: number; name: string };
type User = {
  id: number; username: string; display_name: string; email: string | null;
  phone: string | null; department_id: number | null; department_name: string | null;
  role: 'guest' | 'operator' | 'it' | 'admin'; is_active: boolean;
  employee_id: number | null; employee_name: string | null;
};
type HrPerson = { id: number; nome: string; cognome: string; matricola: string | null; user_id: number | null; linked_username: string | null };

// Persone (schede HR) tra cui scegliere a chi appartiene l'account
function useHrPeople() {
  const [people, setPeople] = useState<HrPerson[]>([]);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    apiFetch('/api/auth/hr-employees').then(okJson).then(d => setPeople(d as HrPerson[])).catch(() => setFailed(true));
  }, []);
  useEffect(() => { load(); }, [load]);
  return { people, failed, retry: load };
}

function PersonSelect({ hr, value, onChange, currentUserId }: {
  hr: ReturnType<typeof useHrPeople>; value: string; onChange: (v: string) => void; currentUserId?: number;
}) {
  return (
    <div>
      <label htmlFor="persona-hr" className="label">Persona (scheda HR)</label>
      <select id="persona-hr" value={value} onChange={e => onChange(e.target.value)} className="input">
        <option value="">— Nessuna —</option>
        {hr.people.map(p => {
          const taken = p.user_id !== null && p.user_id !== currentUserId;
          return (
            <option key={p.id} value={p.id} disabled={taken}>
              {p.cognome} {p.nome}{p.matricola ? ` · ${p.matricola}` : ''}{taken ? ` — già collegata a ${p.linked_username}` : ''}
            </option>
          );
        })}
      </select>
      {hr.failed ? (
        <p role="alert" className="text-xs text-danger mt-1">
          Elenco delle persone non disponibile. <button type="button" onClick={hr.retry} className="font-medium underline">Riprova</button>
        </p>
      ) : (
        <p className="text-xs text-muted mt-1">Serve ai capi: con la persona collegata vedono il proprio team e fanno le richieste.</p>
      )}
    </div>
  );
}
type ModuleKey = 'ingresso_merci' | 'packing' | 'monitor' | 'monitor_resumen' | 'buffer' | 'mappa' | 'tickets' | 'tickets_it' | 'tickets_admin' | 'impostazioni' | 'dashboards' | 'spma' | 'recepciones' | 'edi' | 'monitor_parate' | 'monitor_motivi' | 'webddt' | 'qualita' | 'spedizione_bucci' | 'programma_produzione' | 'hr' | 'hr_salary' | 'hr_team' | 'ferrari_schede' | 'ferrari_supervisore' | 'photo_station' | 'fatturazione';
type Permission = { module_key: ModuleKey; can_view: boolean; can_manage: boolean };

const MODULE_CATEGORIES = ['Logistica', 'Amministrazione', 'Produzione', 'Dashboard', 'IT', 'Qualità', 'HR'] as const;

const ALL_MODULES: { key: ModuleKey; label: string; category: typeof MODULE_CATEGORIES[number] }[] = [
  // ── Logistica ──────────────────────────────────────────────────────────────
  { key: 'ingresso_merci',       label: 'Ingresso Merci',       category: 'Logistica' },
  { key: 'packing',              label: 'Packing',              category: 'Logistica' },
  { key: 'spma',                 label: 'Avanzamento Prod',     category: 'Logistica' },
  { key: 'programma_produzione', label: 'Programma Produzione', category: 'Logistica' },
  { key: 'recepciones',          label: 'Ricezione DDT',        category: 'Logistica' },
  { key: 'edi',                  label: 'EDI',                  category: 'Logistica' },
  { key: 'webddt',               label: 'WebDDT',                category: 'Logistica' },
  { key: 'spedizione_bucci',     label: 'Spedizione Bucci',      category: 'Logistica' },
  { key: 'fatturazione',         label: 'Fatturazione',          category: 'Amministrazione' },

  // ── Produzione ─────────────────────────────────────────────────────────────
  { key: 'monitor',         label: 'Andon',           category: 'Produzione' },
  { key: 'monitor_resumen', label: 'Riepilogo Andon', category: 'Produzione' },
  { key: 'monitor_parate',  label: 'Storico Fermate', category: 'Produzione' },
  { key: 'monitor_motivi',  label: 'Motivi Fermate',  category: 'Produzione' },
  { key: 'buffer',          label: 'Buffer',          category: 'Produzione' },
  { key: 'mappa',           label: 'Mappa',           category: 'Produzione' },

  // ── Dashboard ──────────────────────────────────────────────────────────────
  { key: 'dashboards', label: 'Dashboard', category: 'Dashboard' },

  // ── IT ─────────────────────────────────────────────────────────────────────
  { key: 'tickets',       label: 'Ticket IT',              category: 'IT' },
  { key: 'tickets_it',    label: 'Ticket IT — Dashboard',  category: 'IT' },
  { key: 'tickets_admin', label: 'Ticket IT — Admin',      category: 'IT' },
  { key: 'impostazioni',  label: 'Impostazioni',           category: 'IT' },
  { key: 'ferrari_schede',      label: 'Programma produzione (schede)',               category: 'IT' },
  { key: 'ferrari_supervisore', label: 'Programma produzione (schede) — Supervisore',   category: 'IT' },
  { key: 'photo_station', label: 'Quality Control Station (ordini di foto)',   category: 'IT' },

  // ── Qualità ────────────────────────────────────────────────────────────────
  { key: 'qualita', label: 'Difetti', category: 'Qualità' },

  // ── HR ─────────────────────────────────────────────────────────────────────
  { key: 'hr',        label: 'HR — Dipendenti',        category: 'HR' },
  { key: 'hr_team',   label: 'HR — Capo (di norma si attiva da solo; qui solo eccezioni)', category: 'HR' },
  { key: 'hr_salary', label: 'HR — Livello retributivo', category: 'HR' },
];

async function apiFetch(path: string, opts?: RequestInit) {
  const res = await fetch(`${BACKEND}${path}`, { credentials: 'include', ...opts });
  if (res.status === 401 || res.status === 403) { window.location.href = '/login'; throw new Error('auth'); }
  return res;
}

// Per i caricamenti: una risposta non riuscita è un errore, non un elenco vuoto
async function okJson(r: Response): Promise<unknown> {
  if (!r.ok) throw new Error('load failed');
  return r.json();
}

// Icona di avviso per i riquadri «attenzione»
function WarningNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-3 flex items-start gap-2 text-xs text-warning bg-warning-soft rounded-ctl px-3 py-2">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-4 w-4 shrink-0" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.3 4.3 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z" />
      </svg>
      <span>{children}</span>
    </p>
  );
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-3 w-3" aria-hidden>
      <path d={d} />
    </svg>
  );
}
const ICON_PLUS = 'M10 4v12M4 10h12';
const ICON_MINUS = 'M4 10h12';
const ICON_X = 'M5 5l10 10M15 5L5 15';

// ─── Toggle switch ────────────────────────────────────────────────────────────

function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => !disabled && onChange(!checked)}
      disabled={disabled}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-4 focus-visible:ring-accent/40
        ${checked ? 'bg-ink-800' : 'bg-stone-300'} ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
    >
      <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform
        ${checked ? 'translate-x-6' : 'translate-x-1'}`}
      />
    </button>
  );
}

// ─── Avanzata tab ─────────────────────────────────────────────────────────────

interface IKnowFlags {
  iknow_enabled:          boolean;
  iknow_andon_enabled:    boolean;
  iknow_nightly_enabled:  boolean;
  iknow_lookup_enabled:   boolean;
  iknow_buffer_enabled:   boolean;
  iknow_bucci_enabled:    boolean;
  iknow_backfill_enabled: boolean;
  iknow_bom_enabled:      boolean;
  iknow_andon_lastup_enabled: boolean;
}

const IKNOW_QUERIES: { key: keyof Omit<IKnowFlags, 'iknow_enabled'>; label: string; description: string }[] = [
  { key: 'iknow_andon_enabled',    label: 'Andon / Monitor — sincronizzazione continua', description: 'Legge i nuovi eventi di produzione da iKnow — ogni 5 minuti' },
  { key: 'iknow_nightly_enabled',  label: 'Rilettura notturna',                           description: 'Modo incrementale: rilegge gli ultimi 6 mesi per sistemare i dati — ogni notte alle 01:00' },
  { key: 'iknow_lookup_enabled',   label: 'Fasi e combinazioni',                          description: 'Aggiorna fasi, modelli e componenti — ogni notte alle 02:00, a mano da Fasi iKnow e all’avvio se le liste sono vuote' },
  { key: 'iknow_buffer_enabled',   label: 'Buffer',                                       description: 'Ricalcola i seriali in pre-area dallo storico locale — ogni 30 minuti' },
  { key: 'iknow_bom_enabled',      label: 'BOM notturno',                                 description: 'Copia i BOM di iKnow (vista v_iknow_bom per Power BI) — una volta a notte alle 04:15; parte spento' },
  { key: 'iknow_andon_lastup_enabled', label: 'Sync continua — anche schede modificate', description: 'Oltre alle schede nuove (datain) legge quelle modificate (lastup) negli ultimi minuti ed esclude le cancellate (deletedubidocum). Parte spento: provare prima con EXPLAIN' },
  { key: 'iknow_backfill_enabled', label: 'Backfill manuali',                            description: 'Carica iniziale dello storico (pulsante in Aggiornamenti sistema → Azioni manuali), Heatmap, Lead time e correzione commesse (solo su richiesta)' },
];

type SyncMode = 'incremental' | 'full' | 'mixed';

interface FirstSyncStatus {
  running: boolean; cancelled: boolean; total: number; done: number;
  current: string; rows: number; errors: string[];
}

const SYNC_MODES: { key: SyncMode; label: string; description: string }[] = [
  { key: 'incremental', label: 'Incrementale', description: 'Nuovi eventi ogni 5 minuti. Alle 01:00 rilegge gli ultimi 6 mesi (una query per settimana)' },
  { key: 'full',        label: 'Solo ultimi 3 mesi', description: 'Rilegge gli ultimi 3 mesi ogni 10 minuti (una query per settimana), senza incrementale. Pesante per WebThron' },
  { key: 'mixed',       label: 'Mista',         description: 'Incrementale ogni 5 minuti + ogni ora rilegge gli ultimi 3 mesi. L’incrementale resta fermo finché la lettura non è finita' },
];

function SyncModeCard({ flags }: { flags: IKnowFlags }) {
  const [mode,   setMode]   = useState<SyncMode | null>(null);
  const [status, setStatus] = useState<FirstSyncStatus | null>(null);
  const [busy,   setBusy]   = useState(false);
  const [msg,    setMsg]    = useState('');
  const [loadFailed, setLoadFailed] = useState(false);

  const loadMode = useCallback(() => {
    setLoadFailed(false);
    apiFetch('/api/system/sync-mode').then(okJson)
      .then(d => setMode((d as { mode: SyncMode }).mode)).catch(() => setLoadFailed(true));
  }, []);
  useEffect(() => { loadMode(); }, [loadMode]);

  // Stato della carica: si aggiorna ogni 3 s finché è in corso
  const running = status?.running ?? false;
  useEffect(() => {
    let stop = false;
    const load = () => apiFetch('/api/system/first-sync').then(r => r.json() as Promise<FirstSyncStatus>)
      .then(d => { if (!stop) setStatus(d); }).catch(() => {});
    void load();
    if (!running) return () => { stop = true; };
    const t = setInterval(load, 3000);
    return () => { stop = true; clearInterval(t); };
  }, [running]);

  async function choose(next: SyncMode) {
    if (next === mode) return;
    setBusy(true); setMsg('');
    try {
      const res = await apiFetch('/api/system/sync-mode', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: next }),
      });
      if (!res.ok) throw new Error();
      setMode(((await res.json()) as { mode: SyncMode }).mode);
    } catch { setMsg('Errore salvataggio modalità'); }
    finally { setBusy(false); }
  }

  async function launch() {
    setBusy(true); setMsg('');
    try {
      const res = await apiFetch('/api/system/first-sync?days=180', { method: 'POST' });
      const d = await res.json() as { message?: string; status?: FirstSyncStatus };
      setMsg(d.message ?? '');
      if (d.status) setStatus(d.status);
    } catch { setMsg('Errore avvio'); }
    finally { setBusy(false); }
  }

  async function cancel() {
    await apiFetch('/api/system/first-sync/cancel', { method: 'POST' }).catch(() => {});
    setMsg('Si fermerà dopo il giorno in corso');
  }

  if (loadFailed) return <div className="card"><ErrorState title="Modalità non disponibile" onRetry={loadMode} /></div>;
  if (!mode) return <SkeletonCard />;
  const masterOff = !flags.iknow_enabled;
  const needsBackfill = mode !== 'incremental' && !flags.iknow_backfill_enabled;

  return (
    <div className="card">
      <h2 className="font-semibold text-ink-900 mb-1">Modalità sincronizzazione WebThron</h2>
      <p className="text-xs text-muted mb-4">
        Come si aggiorna lo storico. Le letture dei 3 mesi di «Solo 3 mesi» e «Mista» richiedono il toggle «Backfill manuali»; quella delle 01:00 il toggle «Rilettura notturna».
      </p>
      <div className="divide-y divide-line">
        {SYNC_MODES.map(m => (
          <label key={m.key} className="flex items-start gap-3 py-3 cursor-pointer">
            <input type="radio" name="sync-mode" className="mt-1" checked={mode === m.key}
              disabled={busy} onChange={() => void choose(m.key)} />
            <span>
              <span className="block text-sm font-medium text-ink-900">{m.label}</span>
              <span className="block text-xs text-muted">{m.description}</span>
            </span>
          </label>
        ))}
      </div>
      {needsBackfill && (
        <WarningNote>«Backfill manuali» è disattivato: la carica dei 3 mesi non partirà.</WarningNote>
      )}
      <div className="mt-4 pt-4 border-t border-line">
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => void launch()}
            disabled={busy || running || masterOff || !flags.iknow_backfill_enabled}
            className="btn-secondary">
            {running ? 'Carica in corso…' : 'Lancia ora gli ultimi 6 mesi'}
          </button>
          {running && (
            <button type="button" onClick={() => void cancel()}
              className="btn-secondary">Ferma</button>
          )}
        </div>
        {status && (running || status.done > 0) && (
          <p className="mt-2 text-xs text-muted">
            {status.done}/{status.total} settimane{status.current ? ` — ora: ${status.current}` : ''} — {status.rows} eventi
            {status.errors.length > 0 ? ` — ${status.errors.length} errori` : ''}
          </p>
        )}
        {msg && <p className="mt-2 text-xs text-muted">{msg}</p>}
        {(masterOff || !flags.iknow_backfill_enabled) && (
          <p className="mt-2 text-xs text-muted">Serve attivare «iKnow — Generale» e «Backfill manuali».</p>
        )}
      </div>
    </div>
  );
}

function AvanzataTab() {
  const [flags,  setFlags]  = useState<IKnowFlags | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [error,  setError]  = useState('');

  const loadFlags = useCallback(() => {
    setError('');
    apiFetch('/api/system/iknow-flags')
      .then(okJson)
      .then(d => setFlags(d as IKnowFlags))
      .catch(() => setError('Errore caricamento configurazione'));
  }, []);
  useEffect(() => { loadFlags(); }, [loadFlags]);

  async function toggle(key: keyof IKnowFlags, value: boolean) {
    if (!flags) return;
    setSaving(key); setError('');
    try {
      const updated = await apiFetch('/api/system/iknow-flags', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ [key]: value }),
      }).then(r => r.json() as Promise<IKnowFlags>);
      setFlags(updated);
    } catch { setError('Errore salvataggio'); }
    finally { setSaving(null); }
  }

  if (!flags) {
    return error
      ? <div className="card"><ErrorState title="Configurazione non disponibile" onRetry={loadFlags} /></div>
      : <SkeletonCard />;
  }

  const masterOff = !flags.iknow_enabled;

  return (
    <div className="space-y-4">
      {error && <div role="alert" className="p-3 bg-danger-soft text-danger text-sm rounded-ctl">{error}</div>}

      <div className="card">
        <h2 className="font-semibold text-ink-900 mb-1">Connessione iKnow</h2>
        <p className="text-xs text-muted mb-4">
          Interruttore generale. Se disattivato, nessuna query viene eseguita verso iKnow (WebThron).
        </p>
        <div className="flex items-center justify-between py-3 border-b border-line">
          <div>
            <p className="text-sm font-semibold text-ink-900">iKnow — Generale</p>
            <p className="text-xs text-muted">Abilita o disabilita tutte le connessioni iKnow</p>
          </div>
          <Toggle label="iKnow — Generale" checked={flags.iknow_enabled} onChange={v => toggle('iknow_enabled', v)} disabled={saving === 'iknow_enabled'} />
        </div>
      </div>

      <div className="card">
        <h2 className="font-semibold text-ink-900 mb-1">Spedizione Bucci</h2>
        <p className="text-xs text-muted mb-4">
          Interruttore indipendente dalle sincronizzazioni: non si spegne quando ne attivi una. Efficace solo se il toggle generale è attivo.
        </p>
        <div className="flex items-center justify-between py-3">
          <div>
            <p className={`text-sm font-medium ${masterOff ? 'text-muted' : 'text-ink-900'}`}>Ricerca in iKnow</p>
            <p className="text-xs text-muted">Cerca seriali e commesse in iKnow durante scansione e verifica delle spedizioni (connessione separata)</p>
          </div>
          <Toggle label="Ricerca in iKnow" checked={flags.iknow_bucci_enabled} onChange={v => toggle('iknow_bucci_enabled', v)} disabled={masterOff || saving === 'iknow_bucci_enabled'} />
        </div>
      </div>

      <SyncModeCard flags={flags} />

      <div className="card">
        <h2 className="font-semibold text-ink-900 mb-1">Query iKnow per modulo</h2>
        <p className="text-xs text-muted mb-4">Attiva o disattiva ogni singola query verso iKnow. Efficace solo se il toggle generale è attivo.</p>
        <div className="divide-y divide-line">
          {IKNOW_QUERIES.map(q => (
            <div key={q.key} className="flex items-center justify-between py-3">
              <div>
                <p className={`text-sm font-medium ${masterOff ? 'text-muted' : 'text-ink-900'}`}>{q.label}</p>
                <p className="text-xs text-muted">{q.description}</p>
              </div>
              <Toggle label={q.label} checked={flags[q.key]} onChange={v => toggle(q.key, v)} disabled={masterOff || saving === q.key} />
            </div>
          ))}
        </div>
        {masterOff && (
          <WarningNote>Il toggle generale è disattivato — le query individuali sono sospese.</WarningNote>
        )}
      </div>
    </div>
  );
}

// ─── iKnow Tracked Lists tab ─────────────────────────────────────────────────

interface TrackedItem { id: number; value: string; active: boolean }

type ListKey = 'fasi' | 'modelli' | 'componenti';

const LIST_META: { key: ListKey; label: string; placeholder: string; lookupKey: string }[] = [
  { key: 'fasi',       label: 'Fasi',       placeholder: 'es. VERNICIATURA',  lookupKey: 'fasi'       },
  { key: 'modelli',    label: 'Modelli',     placeholder: 'es. K3 PARAURTI',   lookupKey: 'modelli'    },
  { key: 'componenti', label: 'Componenti',  placeholder: 'es. PARAURTI ANT',  lookupKey: 'componenti' },
];

function ListSection({ meta, lookup }: {
  meta: typeof LIST_META[number];
  lookup: string[];
}) {
  const [items,  setItems]  = useState<TrackedItem[]>([]);
  const [newVal, setNewVal] = useState('');
  const [busy,   setBusy]   = useState(false);
  const [err,    setErr]    = useState('');
  const [loading,    setLoading]    = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(() => {
    setLoading(true); setLoadFailed(false);
    apiFetch(`/api/system/iknow/${meta.key}`).then(okJson).then(d => setItems(d as TrackedItem[]))
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  }, [meta.key]);
  useEffect(() => { load(); }, [load]);

  async function add() {
    if (!newVal.trim()) return;
    setBusy(true); setErr('');
    try {
      const res = await apiFetch(`/api/system/iknow/${meta.key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: newVal.trim() }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setErr(d.message ?? 'Errore'); return; }
      const row: TrackedItem = await res.json();
      setItems(prev => [...prev.filter(i => i.id !== row.id), row].sort((a, b) => a.value.localeCompare(b.value)));
      setNewVal('');
    } catch { setErr('Errore di connessione'); }
    finally { setBusy(false); }
  }

  async function toggleActive(id: number, active: boolean) {
    const res = await apiFetch(`/api/system/iknow/${meta.key}/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active }),
    });
    if (res.ok) { const row: TrackedItem = await res.json(); setItems(prev => prev.map(i => i.id === row.id ? row : i)); }
  }

  async function del(id: number) {
    await apiFetch(`/api/system/iknow/${meta.key}/${id}`, { method: 'DELETE' });
    setItems(prev => prev.filter(i => i.id !== id));
  }

  const active   = items.filter(i => i.active);
  const inactive = items.filter(i => !i.active);
  const listId   = `lookup-${meta.key}`;

  return (
    <div className="card">
      <h3 className="font-semibold text-ink-900 mb-3">{meta.label}</h3>

      {err && <p role="alert" className="text-xs text-danger mb-2">{err}</p>}

      {/* Add */}
      <div className="flex gap-2 mb-3">
        <input list={listId} value={newVal} onChange={e => setNewVal(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && add()}
          placeholder={meta.placeholder}
          aria-label={`Aggiungi a ${meta.label}`}
          className="input flex-1" />
        <datalist id={listId}>{lookup.map(v => <option key={v} value={v} />)}</datalist>
        <button onClick={add} disabled={busy || !newVal.trim()} className="btn-primary" aria-label="Aggiungi" title="Aggiungi">
          <Icon d={ICON_PLUS} />
        </button>
      </div>

      {/* Active items */}
      {loading ? <Skeleton className="h-6 w-full" />
        : loadFailed ? <ErrorState onRetry={load} />
        : active.length === 0
        ? <p className="text-xs text-muted text-center py-2">Nessuna voce</p>
        : <div className="flex flex-wrap gap-1.5">
            {active.map(i => (
              <span key={i.id} className="inline-flex items-center gap-1.5 bg-accent-soft text-accent-ink rounded-full px-2.5 py-1 text-xs font-mono">
                {i.value}
                <button onClick={() => toggleActive(i.id, false)} className="hover:text-ink-900" title="Disattiva" aria-label={`Disattiva ${i.value}`}><Icon d={ICON_MINUS} /></button>
                <button onClick={() => del(i.id)} className="hover:text-danger" title="Elimina" aria-label={`Elimina ${i.value}`}><Icon d={ICON_X} /></button>
              </span>
            ))}
          </div>
      }

      {/* Inactive */}
      {inactive.length > 0 && (
        <details className="mt-2">
          <summary className="text-xs text-muted cursor-pointer hover:text-ink-900">{inactive.length} disattivate</summary>
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {inactive.map(i => (
              <span key={i.id} className="inline-flex items-center gap-1.5 bg-stone-100 text-muted rounded-full px-2.5 py-1 text-xs font-mono">
                {i.value}
                <button onClick={() => toggleActive(i.id, true)} className="hover:text-ink-900" title="Riattiva" aria-label={`Riattiva ${i.value}`}><Icon d={ICON_PLUS} /></button>
                <button onClick={() => del(i.id)} className="hover:text-danger" title="Elimina" aria-label={`Elimina ${i.value}`}><Icon d={ICON_X} /></button>
              </span>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function IKnowCombosTab() {
  const [lookup, setLookup] = useState<Record<string, string[]>>({ fasi: [], modelli: [], componenti: [] });

  useEffect(() => {
    Promise.all([
      apiFetch('/api/system/iknow-lookup/fasi').then(r => r.json()).catch(() => []),
      apiFetch('/api/system/iknow-lookup/modelli').then(r => r.json()).catch(() => []),
      apiFetch('/api/system/iknow-lookup/componenti').then(r => r.json()).catch(() => []),
    ]).then(([fasi, modelli, componenti]) => setLookup({ fasi, modelli, componenti }));
  }, []);

  return (
    <div className="space-y-4">
      <div className="bg-info-soft rounded-card px-4 py-3 text-xs text-info">
        Il sistema legge da iKnow/WebThron <strong>tutte le combinazioni</strong> del prodotto cartesiano
        tra le fasi, i modelli e i componenti elencati qui sotto. Queste combinazioni si aggiungono a quelle
        già configurate nel monitor e nel buffer.
      </div>
      {LIST_META.map(meta => (
        <ListSection key={meta.key} meta={meta} lookup={lookup[meta.lookupKey] ?? []} />
      ))}
    </div>
  );
}

// ─── Permissions table (shared between tabs) ──────────────────────────────────

function PermissionsTable({
  edits,
  onChange,
}: {
  edits: Record<ModuleKey, { can_view: boolean; can_manage: boolean }>;
  onChange: (key: ModuleKey, field: 'can_view' | 'can_manage', value: boolean) => void;
}) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-xs text-muted uppercase tracking-wide border-b border-line">
          <th className="pb-2 text-left font-medium">Modulo</th>
          <th className="pb-2 text-center font-medium w-24">Può vedere</th>
          <th className="pb-2 text-center font-medium w-24">Può gestire</th>
        </tr>
      </thead>
      <tbody>
        {MODULE_CATEGORIES.map(category => {
          const mods = ALL_MODULES.filter(m => m.category === category);
          if (mods.length === 0) return null;
          return (
            <React.Fragment key={category}>
              <tr>
                <td colSpan={3} className="pt-4 pb-1.5 border-b-2 border-line text-xs font-semibold text-ink-900 uppercase tracking-widest">
                  {category}
                </td>
              </tr>
              {mods.map(m => (
                <tr key={m.key} className="border-b border-line">
                  <td className="py-2.5 pr-3 text-ink-800">{m.label}</td>
                  <td className="py-2.5 text-center">
                    <input
                      type="checkbox"
                      aria-label={`${m.label}: può vedere`}
                      checked={edits[m.key]?.can_view ?? false}
                      onChange={e => onChange(m.key, 'can_view', e.target.checked)}
                      className="w-4 h-4 rounded accent-ink-800"
                    />
                  </td>
                  <td className="py-2.5 text-center">
                    <input
                      type="checkbox"
                      aria-label={`${m.label}: può gestire`}
                      checked={edits[m.key]?.can_manage ?? false}
                      onChange={e => onChange(m.key, 'can_manage', e.target.checked)}
                      className="w-4 h-4 rounded accent-ink-800"
                    />
                  </td>
                </tr>
              ))}
            </React.Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

// ─── Create user tab ──────────────────────────────────────────────────────────

function emptyPermEdits(): Record<ModuleKey, { can_view: boolean; can_manage: boolean }> {
  const map = {} as Record<ModuleKey, { can_view: boolean; can_manage: boolean }>;
  ALL_MODULES.forEach(m => { map[m.key] = { can_view: false, can_manage: false }; });
  return map;
}

function CreateUserTab({ departments, onCreated }: { departments: Department[]; onCreated: () => void }) {
  const [form, setForm] = useState({
    username:      '',
    password:      '',
    display_name:  '',
    email:         '',
    phone:         '',
    department_id: '',
    role:          'operator' as 'guest' | 'operator' | 'it' | 'admin',
    employee_id:   '',
  });
  const hrPeople = useHrPeople();
  const [permEdits, setPermEdits] = useState<Record<ModuleKey, { can_view: boolean; can_manage: boolean }>>(emptyPermEdits);
  const [saving,    setSaving]    = useState(false);
  const [error,     setError]     = useState('');
  const [success,   setSuccess]   = useState('');

  function handlePerm(key: ModuleKey, field: 'can_view' | 'can_manage', value: boolean) {
    setPermEdits(prev => ({ ...prev, [key]: { ...prev[key], [field]: value } }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setSuccess('');
    if (!form.username || !form.password || !form.display_name) {
      setError('Username, password e nome sono obbligatori');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch('/api/auth/users', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          ...form,
          email:         form.email || undefined,
          phone:         form.phone || undefined,
          department_id: form.department_id ? Number(form.department_id) : undefined,
          employee_id:   form.employee_id ? Number(form.employee_id) : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.message ?? 'Errore nella creazione'); return; }

      const newUserId: number = data.id;
      const permissions = ALL_MODULES.map(m => ({
        module_key: m.key,
        can_view:   permEdits[m.key]?.can_view   ?? false,
        can_manage: permEdits[m.key]?.can_manage ?? false,
      }));
      await apiFetch(`/api/auth/users/${newUserId}/permissions`, {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ permissions }),
      });

      setSuccess(`Utente "${data.display_name}" creato.`);
      setForm({ username: '', password: '', display_name: '', email: '', phone: '', department_id: '', role: 'operator', employee_id: '' });
      setPermEdits(emptyPermEdits());
      onCreated();
    } catch { setError('Errore di connessione'); }
    finally { setSaving(false); }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="card space-y-4">
        <h2 className="font-semibold text-ink-900">Dati utente</h2>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="nuovo-username" className="label">Username *</label>
            <input id="nuovo-username" value={form.username} onChange={e => setForm(p => ({ ...p, username: e.target.value }))}
              className="input" placeholder="es. mrossi" autoComplete="off" />
          </div>
          <div>
            <label htmlFor="nuovo-nome" className="label">Nome visualizzato *</label>
            <input id="nuovo-nome" value={form.display_name} onChange={e => setForm(p => ({ ...p, display_name: e.target.value }))}
              className="input" placeholder="es. Mario Rossi" />
          </div>
          <div>
            <label htmlFor="nuovo-password" className="label">Password *</label>
            <input id="nuovo-password" type="password" value={form.password} onChange={e => setForm(p => ({ ...p, password: e.target.value }))}
              className="input" placeholder="min. 6 caratteri" autoComplete="new-password" />
          </div>
          <div>
            <label htmlFor="nuovo-email" className="label">Email</label>
            <input id="nuovo-email" type="email" value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))}
              className="input" placeholder="facoltativa" />
          </div>
          <div>
            <label htmlFor="nuovo-telefono" className="label">Telefono</label>
            <input id="nuovo-telefono" type="tel" value={form.phone} onChange={e => setForm(p => ({ ...p, phone: e.target.value }))}
              className="input" placeholder="facoltativo" />
          </div>
          <div>
            <label htmlFor="nuovo-reparto" className="label">Reparto</label>
            <select id="nuovo-reparto" value={form.department_id} onChange={e => setForm(p => ({ ...p, department_id: e.target.value }))}
              className="input">
              <option value="">— Nessuno —</option>
              {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
        </div>

        <PersonSelect hr={hrPeople} value={form.employee_id} onChange={v => setForm(p => ({ ...p, employee_id: v }))} />

        <div>
          <label htmlFor="nuovo-ruolo" className="label">Ruolo</label>
          <select id="nuovo-ruolo" value={form.role} onChange={e => setForm(p => ({ ...p, role: e.target.value as typeof form.role }))}
            className="input !w-48">
            <option value="guest">guest — sola lettura</option>
            <option value="operator">operator</option>
            <option value="it">it</option>
            <option value="admin">admin — accesso totale</option>
          </select>
          {form.role === 'admin' && (
            <p className="text-xs text-warning mt-1">Gli admin hanno accesso a tutti i moduli indipendentemente dai permessi sotto.</p>
          )}
        </div>
      </div>

      <div className="card space-y-3">
        <h2 className="font-semibold text-ink-900">Permessi moduli</h2>
        <PermissionsTable edits={permEdits} onChange={handlePerm} />
      </div>

      {error   && <p role="alert" className="text-sm text-danger">{error}</p>}
      {success && <p className="text-sm text-success">{success}</p>}

      <button type="submit" disabled={saving}
        className="btn-primary">
        {saving ? 'Creazione…' : 'Crea utente'}
      </button>
    </form>
  );
}

// ─── Edit user tab ──────────────────────────────────────────────────────────

function EditUserTab({ users, departments, onSaved }: { users: User[]; departments: Department[]; onSaved: () => void }) {
  const [selectedId, setSelectedId] = useState<number | ''>('');
  const [form, setForm] = useState({
    display_name:  '',
    email:         '',
    phone:         '',
    department_id: '',
    role:          'operator' as 'guest' | 'operator' | 'it' | 'admin',
    is_active:     true,
    password:      '',
    employee_id:   '',
  });
  const hrPeople = useHrPeople();
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState('');
  const [success, setSuccess] = useState('');

  function selectUser(id: number | '') {
    setSelectedId(id);
    setError(''); setSuccess('');
    const u = users.find(u => u.id === id);
    if (!u) return;
    setForm({
      display_name:  u.display_name,
      email:         u.email ?? '',
      phone:         u.phone ?? '',
      department_id: u.department_id?.toString() ?? '',
      role:          u.role,
      is_active:     u.is_active,
      password:      '',
      employee_id:   u.employee_id?.toString() ?? '',
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setError(''); setSuccess(''); setSaving(true);
    try {
      const res = await apiFetch(`/api/auth/users/${selectedId}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          display_name:  form.display_name,
          email:         form.email || null,
          phone:         form.phone || null,
          department_id: form.department_id ? Number(form.department_id) : null,
          role:          form.role,
          is_active:     form.is_active,
          employee_id:   form.employee_id ? Number(form.employee_id) : null,
          ...(form.password ? { password: form.password } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.message ?? 'Errore nel salvataggio'); return; }
      setSuccess('Dati salvati.');
      setForm(p => ({ ...p, password: '' }));
      onSaved();
    } catch { setError('Errore di connessione'); }
    finally { setSaving(false); }
  }

  return (
    <div className="card space-y-5">
      <div>
        <h2 className="font-semibold text-ink-900 mb-1">Modifica utente</h2>
        <p className="text-xs text-muted">Seleziona un utente per modificarne i dati (nome, email, telefono, reparto, ruolo, password).</p>
      </div>

      <div>
        <label htmlFor="mod-utente" className="label">Utente</label>
        <select id="mod-utente"
          value={selectedId}
          onChange={e => selectUser(e.target.value ? Number(e.target.value) : '')}
          className="input !w-64"
        >
          <option value="">— Seleziona utente —</option>
          {users.map(u => (
            <option key={u.id} value={u.id}>{u.display_name} ({u.username})</option>
          ))}
        </select>
      </div>

      {selectedId && (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="mod-nome" className="label">Nome visualizzato *</label>
              <input id="mod-nome" value={form.display_name} onChange={e => setForm(p => ({ ...p, display_name: e.target.value }))}
                className="input" />
            </div>
            <div>
              <label htmlFor="mod-email" className="label">Email</label>
              <input id="mod-email" type="email" value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))}
                className="input" placeholder="facoltativa" />
            </div>
            <div>
              <label htmlFor="mod-telefono" className="label">Telefono</label>
              <input id="mod-telefono" type="tel" value={form.phone} onChange={e => setForm(p => ({ ...p, phone: e.target.value }))}
                className="input" placeholder="facoltativo" />
            </div>
            <div>
              <label htmlFor="mod-reparto" className="label">Reparto</label>
              <select id="mod-reparto" value={form.department_id} onChange={e => setForm(p => ({ ...p, department_id: e.target.value }))}
                className="input">
                <option value="">— Nessuno —</option>
                {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
            <PersonSelect hr={hrPeople} value={form.employee_id} onChange={v => setForm(p => ({ ...p, employee_id: v }))}
              currentUserId={Number(selectedId) || undefined} />
            <div>
              <label htmlFor="mod-ruolo" className="label">Ruolo</label>
              <select id="mod-ruolo" value={form.role} onChange={e => setForm(p => ({ ...p, role: e.target.value as typeof form.role }))}
                className="input">
                <option value="guest">guest — sola lettura</option>
                <option value="operator">operator</option>
                <option value="it">it</option>
                <option value="admin">admin — accesso totale</option>
              </select>
            </div>
            <div>
              <label htmlFor="mod-password" className="label">Nuova password</label>
              <input id="mod-password" type="password" value={form.password} onChange={e => setForm(p => ({ ...p, password: e.target.value }))}
                className="input" placeholder="lascia vuoto per non cambiarla" autoComplete="new-password" />
            </div>
          </div>

          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={form.is_active} onChange={e => setForm(p => ({ ...p, is_active: e.target.checked }))}
              className="w-4 h-4 rounded accent-ink-800" />
            <span className="text-sm text-ink-800">Utente attivo</span>
          </label>

          {error   && <p role="alert" className="text-sm text-danger">{error}</p>}
          {success && <p className="text-sm text-success">{success}</p>}

          <button type="submit" disabled={saving}
            className="btn-primary">
            {saving ? 'Salvataggio…' : 'Salva modifiche'}
          </button>
        </form>
      )}
    </div>
  );
}

// ─── Departments tab (Reparti) ────────────────────────────────────────────────

type AdminDepartment = { id: number; name: string; is_active: boolean };

function DepartmentsTab({ onChanged }: { onChanged: () => void }) {
  const [departments,    setDepartments]    = useState<AdminDepartment[] | null>(null);
  const [loadFailed,     setLoadFailed]     = useState(false);
  const [newDeptName,    setNewDeptName]    = useState('');
  const [deptError,      setDeptError]      = useState('');
  const [deptSaving,     setDeptSaving]     = useState(false);
  const [editingDeptId,  setEditingDeptId]  = useState<number | null>(null);
  const [editingDeptVal, setEditingDeptVal] = useState('');

  const load = useCallback(() => {
    setLoadFailed(false);
    apiFetch('/api/tickets/admin/departments')
      .then(okJson)
      .then(data => setDepartments(Array.isArray(data) ? data as AdminDepartment[] : []))
      .catch(() => setLoadFailed(true));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function createDept(e: React.FormEvent) {
    e.preventDefault();
    setDeptError(''); setDeptSaving(true);
    try {
      const res = await apiFetch('/api/tickets/admin/departments', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ name: newDeptName }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setDeptError(d.message ?? 'Errore'); return; }
      const created = await res.json();
      setDepartments(prev => [...(prev ?? []), created]);
      setNewDeptName('');
      onChanged();
    } catch { setDeptError('Errore di connessione'); }
    finally { setDeptSaving(false); }
  }

  async function toggleDept(dept: AdminDepartment) {
    setDeptError('');
    try {
      const res = await apiFetch(`/api/tickets/admin/departments/${dept.id}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ is_active: !dept.is_active }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setDeptError(d.message ?? 'Errore'); return; }
      const updated = await res.json();
      setDepartments(prev => prev && prev.map(d => d.id === updated.id ? updated : d));
      onChanged();
    } catch { setDeptError('Errore di connessione'); }
  }

  async function saveDeptName(id: number) {
    const val = editingDeptVal.trim();
    setEditingDeptId(null);
    if (!val) return;
    setDeptError('');
    try {
      const res = await apiFetch(`/api/tickets/admin/departments/${id}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ name: val }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setDeptError(d.message ?? 'Errore'); return; }
      const updated = await res.json();
      setDepartments(prev => prev && prev.map(d => d.id === updated.id ? updated : d));
      onChanged();
    } catch { setDeptError('Errore di connessione'); }
  }

  return (
    <div className="space-y-6">
      <div className="card">
        <h2 className="font-semibold text-ink-900 mb-4">Aggiungi reparto</h2>
        <form onSubmit={createDept} className="flex gap-3">
          <input
            type="text"
            value={newDeptName}
            onChange={e => setNewDeptName(e.target.value)}
            required minLength={2}
            placeholder="Nome reparto…"
            aria-label="Nome reparto"
            className="input flex-1"
          />
          <button type="submit" disabled={deptSaving} className="btn-primary">
            {deptSaving ? '…' : 'Aggiungi'}
          </button>
        </form>
        {deptError && <p role="alert" className="text-sm text-danger mt-2">{deptError}</p>}
      </div>

      <div className="card">
        <h2 className="font-semibold text-ink-900 mb-1">Reparti</h2>
        <p className="text-xs text-muted mb-4">Clicca sul nome per rinominare. Il badge attiva o disattiva il reparto.</p>
        {loadFailed ? (
          <ErrorState onRetry={load} />
        ) : departments === null ? (
          <Skeleton className="h-24 w-full" />
        ) : departments.length === 0 ? (
          <EmptyState title="Nessun reparto" hint="Aggiungi il primo reparto qui sopra." />
        ) : (
          <ul className="space-y-1">
            {departments.map(d => (
              <li key={d.id} className="flex items-center justify-between py-1.5 border-b border-line text-sm gap-3">
                {editingDeptId === d.id ? (
                  <input
                    autoFocus
                    aria-label="Nuovo nome del reparto"
                    value={editingDeptVal}
                    onChange={e => setEditingDeptVal(e.target.value)}
                    onBlur={() => saveDeptName(d.id)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') saveDeptName(d.id);
                      if (e.key === 'Escape') setEditingDeptId(null);
                    }}
                    className="flex-1 text-sm border-b border-accent bg-transparent outline-none text-ink-900 min-w-0"
                  />
                ) : (
                  <button
                    type="button"
                    className="flex-1 text-left text-ink-900 hover:text-accent-ink min-w-0 truncate"
                    title="Clicca per rinominare"
                    onClick={() => { setEditingDeptId(d.id); setEditingDeptVal(d.name); }}
                  >
                    {d.name}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => toggleDept(d)}
                  title={d.is_active ? 'Disattiva' : 'Attiva'}
                  className="shrink-0 rounded-full hover:opacity-70"
                >
                  <StatusBadge tone={d.is_active ? 'success' : 'neutral'}>{d.is_active ? 'Attivo' : 'Inattivo'}</StatusBadge>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ─── Aggiornamenti sistema tab (stato servizi, sync jobs, alert) ──────────────

type HealthStatus = { status: 'ok' | 'degraded' | 'error'; ts: string; deps: { postgres: string; webthron: string } };

type RunStats = {
  lastStartedAt:    string | null;
  lastFinishedAt:   string | null;
  lastDurationSec:  number | null;
  lastRowCount:     number | null;
  lastError:        string | null;
  lastDetail?:      string | null;
  runCount:        number;
  consecutiveErrors: number;
  nextScheduledAt:  string | null;
  status:           'idle' | 'running' | 'ok' | 'error';
};

type SystemAlert = {
  id:               number;
  alert_key:        string;
  severity:         'critical' | 'warning' | 'info';
  title:            string;
  message:          string | null;
  resolved_at:      string | null;
  resolved_message: string | null;
  created_at:       string;
  is_active:        boolean;
};

const ALERTS_COLLAPSED = 4;
const SEVERITY_ORDER: Record<SystemAlert['severity'], number> = { critical: 0, warning: 1, info: 2 };

function fmt(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('it-IT', { timeZone: 'Europe/Rome', hour12: false });
}

function ago(iso: string | null): string {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  const min  = Math.round(diff / 60_000);
  if (min < 1)  return 'adesso';
  if (min < 60) return `${min} min fa`;
  const h = Math.round(min / 60);
  return `${h} h fa`;
}

/** Per un orario futuro («Prossimo»): «tra 4 min»; se è già passato, «in ritardo di N min». */
function fromNow(iso: string | null): string {
  if (!iso) return '—';
  const min = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  if (min === 0) return 'adesso';
  const abs = Math.abs(min);
  const txt = abs < 60 ? `${abs} min` : `${Math.round(abs / 60)} h`;
  return min > 0 ? `tra ${txt}` : `in ritardo di ${txt}`;
}

const STATUS_TONE: Record<string, Tone> = { ok: 'success', error: 'danger', running: 'info', degraded: 'warning' };
const SEVERITY_TONE: Record<SystemAlert['severity'], Tone> = { critical: 'danger', warning: 'warning', info: 'info' };

const JOB_LABELS: Record<string, string> = {
  sync_incremental:  'Sync WebThron (5 min)',
  bom_sync:          'BOM iKnow (04:15)',
  first_sync:        'Carica iniziale storico iKnow',
  sync_full:         'Sync WebThron — primo ciclo del giorno',
  sync_full_day:     'Sync Full Day (01:00)',
  sync_lastup:       'Schede modificate (lastup)',
  heatmap_snapshot:  'Snapshot OEE (01:00)',
  lookup_refresh:    'Lookup Tables (02:00)',
  bc_sync:           'Sync Business Central (03:00)',
  buffer_refresh:    'Buffer Refresh (30 min)',
  spma_onedrive_poll: 'OneDrive SPMA (10 min)',
  edi_ferrari_scan:  'EDI Ferrari DELINS (06:00)',
  edi_auto_generate: 'EDI Auto-generate (23:45)',
  osti_sync:         'HR — Sync Osti (ogni ora)',
};

function SystemCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card">
      <h2 className="text-sm font-semibold text-muted uppercase tracking-wider mb-4">{title}</h2>
      {children}
    </div>
  );
}

function HealthDep({ label, status }: { label: string; status: string }) {
  return (
    <div className="flex items-center justify-between py-2 border-b border-line last:border-0">
      <span className="text-sm text-ink-800">{label}</span>
      <StatusBadge tone={STATUS_TONE[status === 'unavailable' ? 'degraded' : status] ?? 'danger'}>{status.toUpperCase()}</StatusBadge>
    </div>
  );
}

function AggiornamentiTab() {
  const [health,    setHealth]    = useState<HealthStatus | null>(null);
  const [syncStats, setSyncStats] = useState<Record<string, RunStats>>({});
  const [alerts,    setAlerts]    = useState<SystemAlert[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const toast = useToast();
  const [acting,    setActing]    = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const [hRes, sRes, aRes] = await Promise.all([
        apiFetch('/health'),
        apiFetch('/api/system/sync-status'),
        apiFetch('/api/system/alerts'),
      ]);
      // /health risponde con il suo JSON anche quando qualcosa è giù
      const h = await hRes.json();
      const stats = await okJson(sRes) as Record<string, RunStats>;
      const list  = await okJson(aRes) as SystemAlert[];
      setHealth(h);
      setSyncStats(stats);
      setAlerts(list);
      setLoadFailed(false);
    } catch { setLoadFailed(true); /* con l'auto-refresh restano i dati già a schermo */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (intervalRef.current) clearInterval(intervalRef.current);
    if (autoRefresh) intervalRef.current = setInterval(load, 30_000);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [autoRefresh, load]);

  async function forceAction(endpoint: string, label: string) {
    if (acting) return;
    setActing(endpoint);
    try {
      const res = await apiFetch(`/api/system/${endpoint}`, { method: 'POST' });
      const data = await res.json() as { message?: string };
      if (res.ok) toast.success(data.message ?? `${label} avviato`);
      else toast.error(data.message ?? `${label} non riuscito`);
      setTimeout(load, 3_000); // refresh after 3s
    } catch (e) {
      toast.error(`Errore: ${e}`);
    } finally {
      setActing(null);
    }
  }

  async function sendTestAlert() {
    await forceAction('test-alert', 'Alert di test');
  }

  const activeAlerts = alerts.filter(a => a.is_active);
  const sortedActive = [...activeAlerts].sort((a, b) => {
    const disk = Number(b.alert_key.startsWith('monitor_disk')) - Number(a.alert_key.startsWith('monitor_disk'));
    if (disk) return disk;
    const sev = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    return sev || new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
  const visibleAlerts = showAllAlerts ? sortedActive : sortedActive.slice(0, ALERTS_COLLAPSED);
  const historyAlerts = alerts.filter(a => !a.is_active);

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex items-center justify-end gap-3">
        <div className="flex items-center gap-2 text-sm text-muted">
          <Toggle label="Auto-refresh 30s" checked={autoRefresh} onChange={setAutoRefresh} />
          Auto-refresh 30s
        </div>
        <button onClick={load} className="btn-secondary text-sm">Aggiorna ora</button>
      </div>

      {loading ? (
        <SkeletonTable rows={6} cols={5} />
      ) : loadFailed && !health ? (
        <div className="card"><ErrorState onRetry={() => { setLoading(true); load(); }} /></div>
      ) : (
        <>
          {/* Avvisi attivi: i più gravi in alto, il disco sempre visibile; il resto si espande */}
          {activeAlerts.length > 0 && (
            <div className="rounded-card border border-danger/20 bg-danger-soft p-4">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-danger font-semibold text-sm">
                  {activeAlerts.length} {activeAlerts.length === 1 ? 'alert attivo' : 'alert attivi'}
                </span>
                {sortedActive.length > ALERTS_COLLAPSED && (
                  <button
                    onClick={() => setShowAllAlerts(v => !v)}
                    className="text-xs font-medium text-danger underline underline-offset-2"
                  >
                    {showAllAlerts ? 'Mostra meno' : `Mostra tutti (${sortedActive.length})`}
                  </button>
                )}
              </div>
              <div className="space-y-1">
                {visibleAlerts.map(a => (
                  <div key={a.id} className="flex items-start gap-2 text-sm">
                    <StatusBadge tone={SEVERITY_TONE[a.severity]}>{a.severity}</StatusBadge>
                    <span className="font-medium text-danger">{a.title}</span>
                    {a.message && <span className="text-danger/80">— {a.message}</span>}
                    <span className="ml-auto text-danger/60 text-xs shrink-0">{ago(a.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

            {/* Health */}
            <SystemCard title="Servizi">
              {health ? (
                <>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-sm text-muted">Stato globale</span>
                    <StatusBadge tone={STATUS_TONE[health.status]}>{health.status.toUpperCase()}</StatusBadge>
                  </div>
                  <HealthDep label="PostgreSQL"   status={health.deps.postgres} />
                  <HealthDep label="WebThron"     status={health.deps.webthron} />
                  <p className="text-xs text-muted mt-3">Verificato: {fmt(health.ts)}</p>
                </>
              ) : (
                <p className="text-sm text-muted">Non disponibile</p>
              )}
            </SystemCard>

            {/* Quick actions */}
            <SystemCard title="Azioni manuali">
              <div className="space-y-2">
                {([
                  ['force-sync',              'Sync WebThron ora'],
                  ['first-sync',              'Carica storico iKnow (ultimi 180 giorni)'],
                  ['force-bc-sync',           'Sync Business Central ora'],
                  ['force-lookup',            'Refresh lookup tables'],
                  ['force-snapshot',          'Snapshot OEE ieri'],
                  ['force-onedrive-poll',     'Poll OneDrive SPMA ora'],
                  ['force-buffer',            'Refresh Buffer ora'],
                  ['force-edi-autogenerate',  'Genera EDI auto ora'],
                ] as [string, string][]).map(([ep, label]) => (
                  <button
                    key={ep}
                    onClick={() => forceAction(ep, label)}
                    disabled={!!acting}
                    className="btn-secondary w-full !justify-start text-left"
                  >
                    {acting === ep ? 'In corso…' : label}
                  </button>
                ))}
                <button
                  onClick={sendTestAlert}
                  disabled={!!acting}
                  className="btn-secondary w-full !justify-start text-left !text-muted"
                >
                  Invia alert di test
                </button>
              </div>
            </SystemCard>

            {/* Alert history summary */}
            <SystemCard title="Ultimi alert risolti">
              {historyAlerts.length === 0 ? (
                <EmptyState title="Nessun alert in storico" />
              ) : (
                <div className="space-y-2">
                  {historyAlerts.slice(0, 5).map(a => (
                    <div key={a.id} className="text-sm">
                      <div className="flex items-center gap-1">
                        <StatusBadge tone={SEVERITY_TONE[a.severity]}>{a.severity}</StatusBadge>
                        <span className="text-ink-800 font-medium truncate">{a.title}</span>
                      </div>
                      <div className="text-xs text-muted mt-0.5">
                        {fmt(a.created_at)} → {a.resolved_at ? ago(a.resolved_at) : '—'}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SystemCard>
          </div>

          {/* Sync jobs table */}
          <SystemCard title="Sync Jobs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted uppercase tracking-wider border-b border-line">
                    <th className="pb-2 pr-4 font-medium">Job</th>
                    <th className="pb-2 pr-4 font-medium">Stato</th>
                    <th className="pb-2 pr-4 font-medium">Ultimo run</th>
                    <th className="pb-2 pr-4 font-medium">Durata</th>
                    <th className="pb-2 pr-4 font-medium">Righe</th>
                    <th className="pb-2 pr-4 font-medium">Prossimo</th>
                    <th className="pb-2 font-medium">Errore</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {Object.entries(syncStats).map(([job, s]) => (
                    <tr key={job} className="hover:bg-stone-50">
                      <td className="py-2.5 pr-4 font-medium text-ink-800">
                        {JOB_LABELS[job] ?? job}
                        {s.lastDetail && <span className="block text-xs font-normal text-muted">{s.lastDetail}</span>}
                      </td>
                      <td className="py-2.5 pr-4">
                        <StatusBadge tone={STATUS_TONE[s.status] ?? 'neutral'}>{s.status.toUpperCase()}</StatusBadge>
                      </td>
                      <td className="py-2.5 pr-4 text-muted">{ago(s.lastFinishedAt)}</td>
                      <td className="py-2.5 pr-4 text-muted">
                        {s.lastDurationSec != null ? `${s.lastDurationSec}s` : '—'}
                      </td>
                      <td className="py-2.5 pr-4 text-muted">{s.lastRowCount ?? '—'}</td>
                      <td className="py-2.5 pr-4 text-muted">{fromNow(s.nextScheduledAt)}</td>
                      <td className="py-2.5 max-w-xs">
                        {s.lastError ? (
                          <span className="text-danger text-xs truncate block" title={s.lastError}>
                            {s.lastError.length > 60 ? s.lastError.slice(0, 60) + '…' : s.lastError}
                            {s.consecutiveErrors > 1 && (
                              <span className="ml-1 text-danger font-semibold">×{s.consecutiveErrors}</span>
                            )}
                          </span>
                        ) : (
                          <span className="text-stone-300">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {Object.keys(syncStats).length === 0 && (
                    <tr>
                      <td colSpan={7}>
                        <EmptyState title="Nessun dato disponibile" hint="Il server sta caricando" />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </SystemCard>

          {/* Full alert history */}
          {alerts.length > 0 && (
            <SystemCard title="Storico alert (ultimi 100)">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted uppercase tracking-wider border-b border-line">
                      <th className="pb-2 pr-4 font-medium">Tipo</th>
                      <th className="pb-2 pr-4 font-medium">Titolo</th>
                      <th className="pb-2 pr-4 font-medium">Messaggio</th>
                      <th className="pb-2 pr-4 font-medium">Aperto</th>
                      <th className="pb-2 font-medium">Risolto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {alerts.map(a => (
                      <tr key={a.id} className={a.is_active ? 'bg-danger-soft' : ''}>
                        <td className="py-2 pr-4">
                          <StatusBadge tone={SEVERITY_TONE[a.severity]}>{a.severity}</StatusBadge>
                        </td>
                        <td className="py-2 pr-4 font-medium text-ink-800">{a.title}</td>
                        <td className="py-2 pr-4 text-muted text-xs max-w-xs truncate">{a.message ?? '—'}</td>
                        <td className="py-2 pr-4 text-muted text-xs whitespace-nowrap">{fmt(a.created_at)}</td>
                        <td className="py-2 text-muted text-xs whitespace-nowrap">
                          {a.resolved_at ? fmt(a.resolved_at) : <span className="text-danger font-medium">Aperto</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SystemCard>
          )}
        </>
      )}
    </div>
  );
}

// ─── Dispositivi (pairing senza password) ──────────────────────────────────────

type Device = {
  id: number; label: string; created_at: string; last_used_at: string | null; revoked_at: string | null;
  user_id: number; user_display_name: string;
};

function DevicesTab({ users }: { users: User[] }) {
  const [devices,   setDevices]   = useState<Device[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const { confirm, dialog } = useConfirmDialog();
  const toast = useToast();
  const [userId,    setUserId]    = useState<number | ''>('');
  const [label,     setLabel]     = useState('');
  const [code,      setCode]      = useState<{ code: string; expires_at: string } | null>(null);
  const [error,     setError]     = useState('');
  const [generating, setGenerating] = useState(false);

  function reload() {
    setLoadFailed(false);
    apiFetch('/api/auth/devices')
      .then(okJson)
      .then(data => setDevices(Array.isArray(data) ? data as Device[] : []))
      .catch(() => setLoadFailed(true));
  }

  useEffect(() => { reload(); }, []);

  async function generate() {
    if (!userId || !label.trim()) return;
    setGenerating(true); setError(''); setCode(null);
    try {
      const res = await apiFetch('/api/auth/devices/pair/generate', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ user_id: userId, label: label.trim() }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.message ?? 'Errore'); return; }
      setCode(data);
      reload();
    } catch { setError('Errore di connessione'); }
    finally { setGenerating(false); }
  }

  async function revoke(id: number) {
    if (!(await confirm({ title: 'Revocare questo dispositivo?', message: 'Dovrà essere accoppiato di nuovo.', confirmLabel: 'Revoca', danger: true }))) return;
    try {
      const res = await apiFetch(`/api/auth/devices/${id}`, { method: 'DELETE' });
      if (res.ok) reload();
      else toast.error('Revoca non riuscita');
    } catch { toast.error('Errore di connessione'); }
  }

  const fmt = (d: string | null) => d ? new Date(d).toLocaleString('it-IT') : '—';

  return (
    <div className="space-y-6">
      <div className="card space-y-4">
        <div>
          <h2 className="font-semibold text-ink-900 mb-1">Accoppia un dispositivo</h2>
          <p className="text-xs text-muted">
            Genera un codice a 6 cifre (valido 10 minuti). Sul tablet, in Modalità Tablet, apri
            "Associa questo dispositivo" e inseriscilo: da quel momento il dispositivo entrerà
            sempre con questo utente, senza chiedere la password.
          </p>
        </div>

        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label htmlFor="disp-utente" className="label">Utente</label>
            <select id="disp-utente"
              value={userId}
              onChange={e => setUserId(e.target.value ? Number(e.target.value) : '')}
              className="input !w-56"
            >
              <option value="">— Seleziona utente —</option>
              {users.map(u => (
                <option key={u.id} value={u.id}>{u.display_name} ({u.username})</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="disp-nome" className="label">Nome dispositivo</label>
            <input id="disp-nome"
              value={label}
              onChange={e => setLabel(e.target.value)}
              placeholder="es. Tablet Qualità linea 3"
              className="input !w-56"
            />
          </div>
          <button
            onClick={generate}
            disabled={generating || !userId || !label.trim()}
            className="btn-primary"
          >
            {generating ? 'Generazione…' : 'Genera codice'}
          </button>
        </div>

        {error && <p role="alert" className="text-sm text-danger">{error}</p>}

        {code && (
          <div className="bg-info-soft rounded-ctl p-4 text-center">
            <p className="text-xs text-info mb-1">Codice di accoppiamento — valido fino alle {fmt(code.expires_at)}</p>
            <p className="text-4xl font-bold tracking-widest text-ink-900">{code.code}</p>
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="font-semibold text-ink-900 mb-3">Dispositivi accoppiati</h2>
        {loadFailed && !devices?.length ? (
          <ErrorState onRetry={reload} />
        ) : devices === null ? (
          <SkeletonTable rows={3} cols={5} />
        ) : devices.length === 0 ? (
          <EmptyState title="Nessun dispositivo accoppiato" hint="Genera un codice qui sopra per collegare il primo." />
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted text-xs border-b border-line">
                <th className="py-2 pr-4">Dispositivo</th>
                <th className="py-2 pr-4">Utente</th>
                <th className="py-2 pr-4">Creato</th>
                <th className="py-2 pr-4">Ultimo utilizzo</th>
                <th className="py-2 pr-4">Stato</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody>
              {devices.map(d => (
                <tr key={d.id} className="border-b border-line">
                  <td className="py-2 pr-4">{d.label}</td>
                  <td className="py-2 pr-4">{d.user_display_name}</td>
                  <td className="py-2 pr-4 text-muted text-xs whitespace-nowrap">{fmt(d.created_at)}</td>
                  <td className="py-2 pr-4 text-muted text-xs whitespace-nowrap">{fmt(d.last_used_at)}</td>
                  <td className="py-2 pr-4 text-xs">
                    <StatusBadge tone={d.revoked_at ? 'danger' : 'success'}>{d.revoked_at ? 'Revocato' : 'Attivo'}</StatusBadge>
                  </td>
                  <td className="py-2 text-right">
                    {!d.revoked_at && (
                      <button
                        onClick={() => revoke(d.id)}
                        className="btn-secondary !px-3 !py-1 !text-xs"
                      >
                        Revoca
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </div>
      {dialog}
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

type Tab = 'utenti' | 'modifica' | 'reparti' | 'permessi' | 'dispositivi' | 'avanzata' | 'iknow' | 'aggiornamenti';

// Le 8 voci raggruppate: solapa = gruppo, selettore = voce del gruppo
type Group = 'utenti' | 'accessi' | 'tecnico';
const GROUP_IDS: readonly Group[] = ['utenti', 'accessi', 'tecnico'];
const GROUP_LABELS: Record<Group, string> = { utenti: 'Utenti', accessi: 'Accessi', tecnico: 'Tecnico' };
const GROUPS: Record<Group, { value: Tab; label: string }[]> = {
  utenti:  [{ value: 'utenti', label: 'Crea utente' }, { value: 'modifica', label: 'Modifica utente' }, { value: 'reparti', label: 'Reparti' }],
  accessi: [{ value: 'permessi', label: 'Permessi' }, { value: 'dispositivi', label: 'Dispositivi' }],
  tecnico: [{ value: 'avanzata', label: 'Avanzata' }, { value: 'iknow', label: 'Fasi iKnow' }, { value: 'aggiornamenti', label: 'Aggiornamenti sistema' }],
};

export default function AdminSystemPage() {
  const [tab, setTab] = useState<Tab>('utenti');

  useEffect(() => { document.title = 'Sistema — STR'; }, []);

  // ─── Users list (shared) ───────────────────────────────────────────────────
  const [users, setUsers] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);

  const [usersFailed, setUsersFailed] = useState(false);

  function reloadUsers() {
    setUsersFailed(false);
    apiFetch('/api/auth/users')
      .then(okJson)
      .then(data => setUsers(Array.isArray(data) ? data as User[] : []))
      .catch(() => setUsersFailed(true));
  }

  function reloadDepartments() {
    apiFetch('/api/tickets/departments')
      .then(r => r.ok ? r.json() : Promise.reject(new Error('load failed')))
      .then(data => setDepartments(Array.isArray(data) ? data : []))
      .catch(() => {});
  }

  useEffect(() => {
    reloadUsers();
    reloadDepartments();
  }, []);

  // ─── Permissions ───────────────────────────────────────────────────────────
  const [permUser,   setPermUser]   = useState<number | null>(null);
  const [permEdits,  setPermEdits]  = useState<Record<ModuleKey, { can_view: boolean; can_manage: boolean }>>(emptyPermEdits);
  const [permSaving, setPermSaving] = useState(false);
  const [permError,  setPermError]  = useState('');
  const [permSaved,  setPermSaved]  = useState(false);
  const [permLoadFailed, setPermLoadFailed] = useState(false);

  async function loadPermissions(userId: number) {
    setPermError(''); setPermSaved(false); setPermLoadFailed(false);
    try {
      const res = await apiFetch(`/api/auth/users/${userId}/permissions`);
      const data: Permission[] = await res.json();
      const map = emptyPermEdits();
      data.forEach(p => { map[p.module_key] = { can_view: p.can_view, can_manage: p.can_manage }; });
      setPermEdits(map);
    } catch { setPermLoadFailed(true); }
  }

  function handlePermUserChange(userId: number) {
    setPermUser(userId);
    loadPermissions(userId);
  }

  async function savePermissions() {
    if (!permUser) return;
    setPermSaving(true); setPermError(''); setPermSaved(false);
    try {
      const permissions = ALL_MODULES.map(m => ({
        module_key: m.key,
        can_view:   permEdits[m.key]?.can_view   ?? false,
        can_manage: permEdits[m.key]?.can_manage ?? false,
      }));
      const res = await apiFetch(`/api/auth/users/${permUser}/permissions`, {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ permissions }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setPermError(d.message ?? 'Errore'); return; }
      setPermSaved(true);
    } catch { setPermError('Errore di connessione'); }
    finally { setPermSaving(false); }
  }

  // ─── Render ───────────────────────────────────────────────────────────────
  const group = GROUP_IDS.find(g => GROUPS[g].some(o => o.value === tab)) ?? 'utenti';
  // Senza l'elenco utenti queste voci non sono utilizzabili
  const needsUsers = tab === 'modifica' || tab === 'permessi' || tab === 'dispositivi';

  return (
    <div className="max-w-6xl mx-auto">
      <PageHeader title="Sistema" description="Utenti, permessi, configurazioni e stato del sistema" />

      <Tabs tabs={GROUP_IDS} value={group} labels={GROUP_LABELS} onChange={g => { if (g !== group) setTab(GROUPS[g][0].value); }} />
      <div className="mb-6 max-w-full overflow-x-auto">
        <Segmented label={`Voci di ${GROUP_LABELS[group]}`} options={GROUPS[group]} value={tab} onChange={setTab} />
      </div>

      <div className={tab === 'aggiornamenti' ? '' : 'max-w-3xl'}>
        {usersFailed && needsUsers && (
          <div className="card mb-4"><ErrorState title="Elenco utenti non disponibile" onRetry={reloadUsers} /></div>
        )}

        {/* ── CREATE USER ── */}
        {tab === 'utenti' && <CreateUserTab departments={departments} onCreated={reloadUsers} />}

        {/* ── EDIT USER ── */}
        {tab === 'modifica' && <EditUserTab users={users} departments={departments} onSaved={reloadUsers} />}

        {/* ── DEPARTMENTS ── */}
        {tab === 'reparti' && <DepartmentsTab onChanged={reloadDepartments} />}

        {/* ── PERMISSIONS ── */}
        {tab === 'permessi' && (
          <div className="card space-y-5">
            <div>
              <h2 className="font-semibold text-ink-900 mb-1">Permessi moduli</h2>
              <p className="text-xs text-muted">Seleziona un utente per modificare i moduli a cui può accedere.</p>
            </div>

            <div>
              <label htmlFor="perm-utente" className="label">Utente</label>
              <select id="perm-utente"
                value={permUser ?? ''}
                onChange={e => handlePermUserChange(Number(e.target.value))}
                className="input !w-64"
              >
                <option value="">— Seleziona utente —</option>
                {users.map(u => (
                  <option key={u.id} value={u.id}>{u.display_name} ({u.username})</option>
                ))}
              </select>
            </div>

            {permUser && permLoadFailed && (
              <ErrorState title="Permessi non disponibili" onRetry={() => loadPermissions(permUser)} />
            )}

            {permUser && !permLoadFailed && (
              <>
                <PermissionsTable
                  edits={permEdits}
                  onChange={(key, field, value) =>
                    setPermEdits(prev => ({ ...prev, [key]: { ...prev[key], [field]: value } }))
                  }
                />

                {permError && <p className="text-sm text-danger">{permError}</p>}
                {permSaved && <p className="text-sm text-success">Permessi salvati.</p>}

                <button
                  onClick={savePermissions}
                  disabled={permSaving}
                  className="btn-primary"
                >
                  {permSaving ? 'Salvataggio…' : 'Salva permessi'}
                </button>
              </>
            )}
          </div>
        )}

        {/* ── DISPOSITIVI ── */}
        {tab === 'dispositivi' && <DevicesTab users={users} />}

        {/* ── AVANZATA ── */}
        {tab === 'avanzata' && <AvanzataTab />}

        {/* ── FASI IKNOW ── */}
        {tab === 'iknow' && <IKnowCombosTab />}

        {/* ── AGGIORNAMENTI SISTEMA ── */}
        {tab === 'aggiornamenti' && <AggiornamentiTab />}
      </div>
    </div>
  );
}
