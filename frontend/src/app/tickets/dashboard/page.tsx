'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '@/components/ui/PageHeader';
import { Segmented } from '@/components/ui/Segmented';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Modal } from '@/components/ui/Modal';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import {
  STATUS_LABELS, PRIORITY_LABELS, PRIORITY_OPTIONS, TicketStatus, TicketPriority, BloccaLavoro, IconWarning,
  TH, TD, TR_LINK,
} from '../shared';
import { MultiSelectFilter } from '@/components/ui/MultiSelectFilter';
import { FilterBar } from '@/components/ui/FilterBar';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from 'recharts';
import { TicketProjectBox } from '@/components/progetti/TicketProjectBox';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

// ─── Types ────────────────────────────────────────────────────────────────────

type ITUser = { id: number; username: string; display_name: string; role: string };
type CategoryRow = { category: string; subcategory: string | null };

type Ticket = {
  id: number;
  ticket_number: string;
  title: string;
  caller_name: string;
  department_name: string | null;
  category: string | null;
  blocca_lavoro: boolean;
  status: string;
  priority: string;
  requires_approval: boolean;
  assigned_to: number | null;
  assigned_to_name: string | null;
  sla_resolution_due: string | null;
  sla_resolution_status: 'ok' | 'warning' | 'breached';
  sla_response_status: 'ok' | 'warning' | 'breached';
  created_at: string;
  reopen_count: number;
};

type HistoryEntry = {
  action: string;
  changed_by_name: string | null;
  user_display_name: string | null;
  old_value: string | null;
  new_value: string | null;
  note: string | null;
  created_at: string;
};

type TicketDetail = Ticket & {
  description: string;
  caller_email: string | null;
  caller_phone: string | null;
  subcategory: string | null;
  resolution_note: string | null;
  first_response_at: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  attachment_path: string | null;
  attachment_name: string | null;
  project_id: number | null;
  project_name: string | null;
  history: HistoryEntry[];
};

// ─── Constants ────────────────────────────────────────────────────────────────

const STATUS_OPTIONS = ['aperto','in_lavorazione','in_attesa','in_attesa_approvazione','risolto','chiuso','riaperto'];
const OPEN_STATUSES   = STATUS_OPTIONS.filter(s => s !== 'risolto' && s !== 'chiuso');
const ACTION_LABELS: Record<string, string> = {
  creato: 'Creato', assegnato: 'Assegnato', stato_cambiato: 'Stato',
  priorita_cambiata: 'Priorità', commentato: 'Commento', risolto: 'Risolto',
  chiuso: 'Chiuso', riaperto: 'Riaperto', allegato_aggiunto: 'Allegato',
  approvato: 'Approvato', categoria_cambiata: 'Categoria',
};
const SLA_DOT: Record<string, string> = { ok: 'bg-success', warning: 'bg-warning', breached: 'bg-danger' };

function fmt(iso: string) {
  return new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
}

async function apiFetch(path: string, opts?: RequestInit) {
  const res = await fetch(`${BACKEND}${path}`, { credentials: 'include', ...opts });
  if (res.status === 401) { window.location.href = '/login'; throw new Error('401'); }
  return res;
}

// ─── Trend chart (creati vs risolti, ultimi N giorni) ──────────────────────────

type TrendPoint = { date: string; created: number; resolved: number; open: number };

const TREND_COLORS = { created: '#2a78d6', resolved: '#1baf7a', open: '#eda100' };

function fmtDayShort(iso: string) {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

function TrendTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-white border border-line rounded-ctl shadow-float px-3 py-2 text-sm">
      <p className="text-muted mb-1">{fmtDayShort(label)}</p>
      {payload.map((p: any) => (
        <p key={p.dataKey} className="flex items-center gap-1.5 text-ink-900">
          <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: p.color }} />
          {p.name}: <span className="font-semibold">{p.value}</span>
        </p>
      ))}
    </div>
  );
}

function TrendChart({ refreshKey }: { refreshKey: number }) {
  const [data,    setData]    = useState<TrendPoint[]>([]);
  const [loading, setLoading] = useState(true);

  const [error,   setError]   = useState(false);

  const load = useCallback(() => {
    apiFetch('/api/tickets/stats/trend?days=14')
      .then(r => r.ok ? r.json() : Promise.reject(new Error('load failed')))
      .then(d => { setData(d); setError(false); })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, []);

  // Refetch whenever a ticket is created/updated elsewhere on the page, plus a
  // periodic fallback so the chart doesn't go stale on a long-open tab.
  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => {
    const id = setInterval(load, 60_000);
    return () => clearInterval(id);
  }, [load]);

  const totalCreated  = data.reduce((s, d) => s + d.created, 0);
  const totalResolved = data.reduce((s, d) => s + d.resolved, 0);

  return (
    <div className="card">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-semibold text-ink-900">Andamento ticket</h2>
        <p className="text-sm text-muted">Ultimi 14 giorni</p>
      </div>
      {loading ? (
        <SkeletonTable rows={4} />
      ) : error ? (
        <ErrorState onRetry={load} />
      ) : (
        <>
          {totalCreated === 0 && totalResolved === 0 && (
            <p className="text-sm text-muted mb-1">Nessuna attività negli ultimi 14 giorni</p>
          )}
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#E7E5E4" />
              <XAxis
                dataKey="date"
                tickFormatter={fmtDayShort}
                tick={{ fontSize: 13, fill: '#636369' }}
                axisLine={{ stroke: '#E7E5E4' }}
                tickLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                allowDecimals={false}
                domain={[0, (max: number) => Math.max(max, 3)]}
                tick={{ fontSize: 13, fill: '#636369' }}
                axisLine={false}
                tickLine={false}
                width={32}
              />
              <Tooltip content={<TrendTooltip />} />
              <Legend
                verticalAlign="top"
                align="right"
                height={28}
                iconType="line"
                wrapperStyle={{ fontSize: 14, fontWeight: 600, color: '#1C1C1F' }}
              />
              <Line
                type="monotone" dataKey="created" name="Creati"
                stroke={TREND_COLORS.created} strokeWidth={2.5}
                dot={{ r: 4, fill: TREND_COLORS.created, strokeWidth: 0 }}
                activeDot={{ r: 6 }}
              />
              <Line
                type="monotone" dataKey="resolved" name="Risolti"
                stroke={TREND_COLORS.resolved} strokeWidth={2.5}
                dot={{ r: 4, fill: TREND_COLORS.resolved, strokeWidth: 0 }}
                activeDot={{ r: 6 }}
              />
              <Line
                type="monotone" dataKey="open" name="Totale aperti"
                stroke={TREND_COLORS.open} strokeWidth={2.5}
                dot={{ r: 4, fill: TREND_COLORS.open, strokeWidth: 0 }}
                activeDot={{ r: 6 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </>
      )}
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function TicketDashboard() {
  const { user, canManage } = useAuth();
  const toast = useToast();
  const [listError,  setListError]  = useState(false);
  const [queueError, setQueueError] = useState(false);

  const [tickets,    setTickets]    = useState<Ticket[]>([]);
  const [total,      setTotal]      = useState(0);
  const [page,       setPage]       = useState(1);
  const [loading,    setLoading]    = useState(true);
  const [selected,   setSelected]   = useState<TicketDetail | null>(null);
  const [itUsers,    setITUsers]    = useState<ITUser[]>([]);
  const [unassigned, setUnassigned] = useState<Ticket[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [trendRefreshKey, setTrendRefreshKey] = useState(0);
  const [unassignedOpen,      setUnassignedOpen]      = useState(true);
  const [pendingApprovalOpen, setPendingApprovalOpen] = useState(true);
  const [overviewOpen,        setOverviewOpen]        = useState(false);

  // Filters
  const [filterStatus,   setFilterStatus]   = useState<Set<string>>(new Set(OPEN_STATUSES));
  const [filterPriority, setFilterPriority] = useState<Set<string>>(new Set());
  const [filterAssigned, setFilterAssigned] = useState<Set<string>>(new Set());
  const [filterQ,        setFilterQ]        = useState('');

  // Default to "I miei ticket" the first time the logged-in user loads
  const seededAssignedDefault = useRef(false);
  useEffect(() => {
    if (user && !seededAssignedDefault.current) {
      seededAssignedDefault.current = true;
      setFilterAssigned(new Set([user.id.toString()]));
    }
  }, [user]);

  // Update form
  const [updStatus,       setUpdStatus]       = useState('');
  const [updPriority,     setUpdPriority]     = useState('');
  const [updAssigned,     setUpdAssigned]     = useState('');
  const [updCategory,     setUpdCategory]     = useState('');
  const [updSubcategory,  setUpdSubcategory]  = useState('');
  const [updNote,         setUpdNote]         = useState('');
  const [updResolution,   setUpdResolution]   = useState('');
  const [updSaving,       setUpdSaving]       = useState(false);
  const [updError,        setUpdError]        = useState('');

  const PER_PAGE = 25;

  // ─── Load assignable users (autorizzati su Ticket IT — Admin) ─────────────

  useEffect(() => {
    apiFetch('/api/tickets/assignable-users')
      .then(r => r.ok ? r.json() : Promise.reject(new Error('load failed')))
      .then(data => setITUsers(Array.isArray(data) ? data : []))
      .catch(() => toast.error('Elenco operatori non disponibile'));
  }, [toast]);

  // ─── Load categories list ──────────────────────────────────────────────────

  useEffect(() => {
    apiFetch('/api/tickets/categories')
      .then(r => r.ok ? r.json() : Promise.reject(new Error('load failed')))
      .then(data => setCategories(Array.isArray(data) ? data : []))
      .catch(() => toast.error('Elenco categorie non disponibile'));
  }, [toast]);

  // ─── Load unassigned tickets ───────────────────────────────────────────────

  const loadUnassigned = useCallback(async () => {
    const params = new URLSearchParams({ assigned_to: 'null', status: 'aperto,riaperto', per_page: '50' });
    try {
      const r = await apiFetch(`/api/tickets?${params}`);
      if (!r.ok) throw new Error('load failed');
      const d = await r.json();
      setUnassigned(d.tickets ?? []);
      setQueueError(false);
    } catch { setQueueError(true); }
  }, []);

  useEffect(() => { loadUnassigned(); }, [loadUnassigned]);

  // ─── Load tickets pending approval ─────────────────────────────────────────

  const [pendingApproval, setPendingApproval] = useState<Ticket[]>([]);

  const loadPendingApproval = useCallback(async () => {
    const params = new URLSearchParams({ status: 'in_attesa_approvazione', per_page: '50' });
    try {
      const r = await apiFetch(`/api/tickets?${params}`);
      if (!r.ok) throw new Error('load failed');
      const d = await r.json();
      setPendingApproval(d.tickets ?? []);
      setQueueError(false);
    } catch { setQueueError(true); }
  }, []);

  useEffect(() => { loadPendingApproval(); }, [loadPendingApproval]);

  // ─── Load tickets ──────────────────────────────────────────────────────────

  const loadTickets = useCallback(async (p = 1) => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(p), per_page: String(PER_PAGE) });
    if (filterStatus.size)   params.set('status',      [...filterStatus].join(','));
    if (filterPriority.size) params.set('priority',    [...filterPriority].join(','));
    if (filterAssigned.size) params.set('assigned_to', [...filterAssigned].join(','));
    if (filterQ)              params.set('q',           filterQ);

    try {
      const r = await apiFetch(`/api/tickets?${params}`);
      if (!r.ok) throw new Error('load failed');
      const d = await r.json();
      setTickets(d.tickets);
      setTotal(d.total);
      setListError(false);
    } catch { setListError(true); }
    finally { setLoading(false); }
  }, [filterStatus, filterPriority, filterAssigned, filterQ]);

  useEffect(() => { loadTickets(1); setPage(1); }, [filterStatus, filterPriority, filterAssigned]);

  useEffect(() => {
    const t = setTimeout(() => { loadTickets(1); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [filterQ]);

  // ─── Open ticket detail ────────────────────────────────────────────────────

  async function openTicket(id: number) {
    let d;
    try {
      const r = await apiFetch(`/api/tickets/${id}`);
      if (!r.ok) throw new Error('load failed');
      d = await r.json();
    } catch { toast.error('Impossibile aprire il ticket'); return; }
    setSelected(d);
    setUpdStatus(d.status);
    setUpdPriority(d.priority);
    setUpdAssigned(d.assigned_to?.toString() ?? '');
    setUpdCategory(d.category ?? '');
    setUpdSubcategory(d.subcategory ?? '');
    setUpdNote('');
    setUpdResolution(d.resolution_note ?? '');
    setUpdError('');
  }

  // ─── Save update ──────────────────────────────────────────────────────────

  async function saveUpdate() {
    if (!selected) return;
    setUpdSaving(true);
    setUpdError('');
    const body: Record<string, any> = {};
    if (updStatus   !== selected.status)              body.status      = updStatus;
    if (updPriority !== selected.priority)            body.priority    = updPriority;
    if (updAssigned !== (selected.assigned_to?.toString() ?? ''))
      body.assigned_to = updAssigned ? parseInt(updAssigned, 10) : null;
    if (updCategory !== (selected.category ?? ''))       body.category    = updCategory || null;
    if (updSubcategory !== (selected.subcategory ?? '')) body.subcategory = updSubcategory || null;
    if (updResolution !== (selected.resolution_note ?? '')) body.resolution_note = updResolution;
    if (updNote)     body.note = updNote;

    if (Object.keys(body).length === 0) { setUpdSaving(false); return; }

    const r = await apiFetch(`/api/tickets/${selected.id}`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    });

    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      setUpdError(d.message ?? 'Errore');
      setUpdSaving(false);
      return;
    }

    await openTicket(selected.id);
    await loadTickets(page);
    await loadUnassigned();
    await loadPendingApproval();
    setTrendRefreshKey(k => k + 1);
    setUpdSaving(false);
    setUpdNote('');
  }

  // ─── Approve ticket ─────────────────────────────────────────────────────────

  const [approving, setApproving] = useState(false);

  async function approveTicket() {
    if (!selected) return;
    setApproving(true);
    setUpdError('');
    const r = await apiFetch(`/api/tickets/${selected.id}/approve`, { method: 'PATCH' });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      setUpdError(d.message ?? 'Errore');
      setApproving(false);
      return;
    }
    await openTicket(selected.id);
    await loadTickets(page);
    await loadUnassigned();
    await loadPendingApproval();
    setTrendRefreshKey(k => k + 1);
    setApproving(false);
  }

  // ─── Delete ticket ──────────────────────────────────────────────────────────

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting,          setDeleting]          = useState(false);
  const [deleteError,       setDeleteError]       = useState('');

  async function deleteTicket() {
    if (!selected) return;
    setDeleting(true);
    setDeleteError('');
    const r = await apiFetch(`/api/tickets/${selected.id}`, { method: 'DELETE' });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      setDeleteError(d.message ?? 'Errore');
      setDeleting(false);
      return;
    }
    setDeleting(false);
    setShowDeleteConfirm(false);
    setSelected(null);
    await loadTickets(page);
    await loadUnassigned();
    await loadPendingApproval();
    setTrendRefreshKey(k => k + 1);
  }

  const sectionToggle = (open: boolean, toggle: () => void, label: string, count?: number) => (
    <button type="button" onClick={toggle} aria-expanded={open}
      className="mb-3 flex w-full items-center gap-2 text-sm font-semibold text-ink-900">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden
        className={`h-4 w-4 shrink-0 text-muted transition-transform duration-200 ${open ? 'rotate-90' : ''}`}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
      </svg>
      {label}
      {count !== undefined && <span className="font-normal text-muted">({count})</span>}
    </button>
  );

  // Code da smaltire: stessa tabella, cambia solo la quarta colonna
  const queueTable = (rows: Ticket[], column: string, cell: (t: Ticket) => React.ReactNode) => (
    <div className="card !p-0 overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>{['Numero', 'Titolo', 'Richiedente', column, 'Data'].map(h => <th key={h} className={TH}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(t => (
            <tr key={t.id} onClick={() => openTicket(t.id)} className={TR_LINK}>
              <td className={`${TD} font-mono font-semibold text-ink-900 whitespace-nowrap`}>{t.ticket_number}</td>
              <td className={`${TD} max-w-64`}>
                <span className="block truncate text-ink-900">{t.title}</span>
                {t.blocca_lavoro && <BloccaLavoro />}
              </td>
              <td className={`${TD} text-muted`}>{t.caller_name}</td>
              <td className={`${TD} text-muted`}>{cell(t)}</td>
              <td className={`${TD} text-muted whitespace-nowrap`}>{fmt(t.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const statusDiDefault = filterStatus.size === OPEN_STATUSES.length && OPEN_STATUSES.every(st => filterStatus.has(st));
  const resetFilters = () => {
    setFilterStatus(new Set()); setFilterPriority(new Set()); setFilterAssigned(new Set()); setFilterQ('');
  };
  const mine = user?.id.toString() ?? '';
  const assignedScope = filterAssigned.size === 0 ? 'tutti'
    : filterAssigned.size === 1 && filterAssigned.has(mine) ? 'miei' : '';

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col h-full">

      <PageHeader title="Gestione ticket" back={{ label: 'Ticket IT', href: '/tickets' }} />

      {/* Overview: stats row + trend chart */}
      <div className="mb-6">
        {sectionToggle(overviewOpen, () => setOverviewOpen(v => !v), 'Riepilogo')}
        {overviewOpen && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {['aperto','in_lavorazione','in_attesa','in_attesa_approvazione','risolto'].map(s => {
                const count = tickets.filter(t => t.status === s).length;
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setFilterStatus(prev => prev.size === 1 && prev.has(s) ? new Set() : new Set([s]))}
                    className={`card !px-4 !py-3 text-left hover:shadow-float transition-shadow ${filterStatus.has(s) ? 'ring-2 ring-accent' : ''}`}
                  >
                    <p className="text-2xl font-semibold text-ink-900">{count}</p>
                    <p className="text-xs text-muted">{STATUS_LABELS[s]}</p>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setFilterAssigned(prev => prev.size === 1 && prev.has('null') ? new Set() : new Set(['null']))}
                className={`card !px-4 !py-3 text-left hover:shadow-float transition-shadow ${filterAssigned.has('null') ? 'ring-2 ring-accent' : ''}`}
              >
                <p className="text-2xl font-semibold text-ink-900">{unassigned.length}</p>
                <p className="text-xs text-muted">In attesa di assegnazione</p>
              </button>
            </div>

            <TrendChart refreshKey={trendRefreshKey} />
          </div>
        )}
      </div>

      {queueError && (
        <div className="card mb-6">
          <ErrorState title="Code non disponibili" onRetry={() => { loadUnassigned(); loadPendingApproval(); }} />
        </div>
      )}

      {/* Da prendere in carico */}
      {unassigned.length > 0 && (
        <div className="mb-6">
          {sectionToggle(unassignedOpen, () => setUnassignedOpen(v => !v), 'Da prendere in carico', unassigned.length)}
          {unassignedOpen && queueTable(unassigned, 'Priorità', t => <TicketPriority priority={t.priority} />)}
        </div>
      )}

      {/* In attesa di approvazione */}
      {pendingApproval.length > 0 && (
        <div className="mb-6">
          {sectionToggle(pendingApprovalOpen, () => setPendingApprovalOpen(v => !v), 'In attesa di approvazione', pendingApproval.length)}
          {pendingApprovalOpen && queueTable(pendingApproval, 'Categoria', t => t.category ?? '—')}
        </div>
      )}

      {/* Filtri e tabella nella stessa card */}
      <div className="card !p-0">
      <FilterBar
        active={[!statusDiDefault, filterPriority.size, filterAssigned.size, filterQ].filter(Boolean).length}
        onReset={() => { resetFilters(); setFilterStatus(new Set(OPEN_STATUSES)); }}
      >
        {user && (
          <div className="col-span-2">
            <Segmented
              label="Ticket da mostrare"
              options={[{ value: 'miei', label: 'I miei ticket' }, { value: 'tutti', label: 'Tutti' }]}
              value={assignedScope}
              onChange={v => setFilterAssigned(v === 'miei' ? new Set([mine]) : new Set())}
            />
          </div>
        )}
        <input
          type="search"
          aria-label="Cerca ticket"
          value={filterQ}
          onChange={e => setFilterQ(e.target.value)}
          placeholder="Cerca per numero, titolo, richiedente…"
          className="input col-span-2"
        />
        <div className="[&>div>button]:h-full [&>div>button]:min-h-10 [&>div>button]:w-full [&>div>button]:text-sm">
          <MultiSelectFilter
            label="Stato"
            options={STATUS_OPTIONS}
            selected={filterStatus}
            onChange={setFilterStatus}
            optionLabel={s => STATUS_LABELS[s] ?? s}
          />
        </div>
        <div className="[&>div>button]:h-full [&>div>button]:min-h-10 [&>div>button]:w-full [&>div>button]:text-sm">
          <MultiSelectFilter
            label="Priorità"
            options={PRIORITY_OPTIONS}
            selected={filterPriority}
            onChange={setFilterPriority}
            optionLabel={p => PRIORITY_LABELS[p] ?? p}
          />
        </div>
        <div className="[&>div>button]:h-full [&>div>button]:min-h-10 [&>div>button]:w-full [&>div>button]:text-sm">
          <MultiSelectFilter
            label="Operatore"
            options={['null', ...itUsers.map(u => u.id.toString())]}
            selected={filterAssigned}
            onChange={setFilterAssigned}
            optionLabel={id => id === 'null' ? 'Non assegnato' : (itUsers.find(u => u.id.toString() === id)?.display_name ?? id)}
          />
        </div>
      </FilterBar>

      {/* Table */}
      <div className="overflow-x-auto border-t border-line">
        {loading ? (
          <div className="p-5"><SkeletonTable /></div>
        ) : listError ? (
          <ErrorState onRetry={() => loadTickets(page)} />
        ) : tickets.length === 0 ? (
          <EmptyState
            title="Nessun ticket trovato"
            hint="Prova a cambiare i filtri."
            action={(filterStatus.size || filterPriority.size || filterAssigned.size || filterQ) ? (
              <button type="button" className="btn-secondary" onClick={resetFilters}>Azzera filtri</button>
            ) : undefined}
          />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr>
                {['Numero', 'Titolo', 'Richiedente', 'Categoria', 'Stato', 'Priorità', 'Assegnato', 'SLA', 'Data'].map(h => (
                  <th key={h} className={TH}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tickets.map(t => (
                <tr key={t.id} onClick={() => openTicket(t.id)} className={TR_LINK}>
                  <td className={`${TD} font-mono font-semibold text-ink-900 whitespace-nowrap`}>{t.ticket_number}</td>
                  <td className={`${TD} max-w-64`}>
                    <span className="block truncate text-ink-900">{t.title}</span>
                    {t.blocca_lavoro && <BloccaLavoro />}
                  </td>
                  <td className={`${TD} text-ink-900`}>{t.caller_name}{t.department_name ? <><br /><span className="text-xs text-muted">{t.department_name}</span></> : null}</td>
                  <td className={`${TD} text-muted`}>{t.category ?? '—'}</td>
                  <td className={TD}><TicketStatus status={t.status} /></td>
                  <td className={TD}><TicketPriority priority={t.priority} /></td>
                  <td className={`${TD} text-muted`}>{t.assigned_to_name ?? '—'}</td>
                  <td className={TD}>
                    <span className={`inline-block h-3 w-3 rounded-full ${SLA_DOT[t.sla_resolution_status]}`} title={`SLA risoluzione: ${t.sla_resolution_status}`} />
                  </td>
                  <td className={`${TD} text-muted whitespace-nowrap`}>{fmt(t.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      </div>

      {/* Pagination */}
      {total > PER_PAGE && (
        <div className="mt-4 flex items-center justify-between text-sm text-muted">
          <span>{total} ticket totali</span>
          <div className="flex items-center gap-2">
            <button disabled={page <= 1} onClick={() => { setPage(p => p - 1); loadTickets(page - 1); }}
              className="btn-secondary">‹ Prec</button>
            <span className="px-2">Pag. {page} / {Math.ceil(total / PER_PAGE)}</span>
            <button disabled={page >= Math.ceil(total / PER_PAGE)} onClick={() => { setPage(p => p + 1); loadTickets(page + 1); }}
              className="btn-secondary">Succ ›</button>
          </div>
        </div>
      )}

      {/* Detail panel (floating modal) */}
      {selected && (
        <Modal onClose={() => setSelected(null)} className="max-w-5xl max-h-[90vh] overflow-y-auto rounded-card bg-white shadow-float">

            {/* Panel header */}
            <div className="flex items-start justify-between p-5 border-b border-line">
              <div>
                <p className="font-mono text-sm text-muted">{selected.ticket_number}</p>
                <h2 className="mt-0.5 text-lg font-semibold text-ink-900">{selected.title}</h2>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <TicketStatus status={selected.status} />
                  <TicketPriority priority={selected.priority} />
                  {selected.blocca_lavoro && <StatusBadge tone="danger">Blocca lavoro</StatusBadge>}
                </div>
              </div>
              <div className="ml-4 flex shrink-0 items-center gap-2">
                {canManage('tickets_admin') && (
                  <button type="button" onClick={() => { setDeleteError(''); setShowDeleteConfirm(true); }} className="btn-danger">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                      <path d="M4 7h16M10 11v6m4-6v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
                    </svg>
                    Elimina
                  </button>
                )}
                <button type="button" onClick={() => setSelected(null)} aria-label="Chiudi" className="btn-secondary h-9 w-9 !p-0">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-4 w-4" aria-hidden>
                    <path d="M6 18 18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Approval banner */}
            {selected.requires_approval && selected.status === 'in_attesa_approvazione' && (
              <div className="mx-5 mt-4 flex items-center justify-between gap-3 rounded-ctl bg-warning-soft p-3">
                <p className="text-sm text-warning">
                  Questo ticket richiede approvazione prima di poter essere lavorato.
                </p>
                <button type="button" onClick={approveTicket} disabled={approving} className="btn-primary shrink-0">
                  {approving ? 'Approvazione…' : 'Approva'}
                </button>
              </div>
            )}
            {selected.approved_by_name && (
              <p className="mx-5 mt-3 text-sm text-muted">
                Approvato da {selected.approved_by_name}{selected.approved_at ? ` il ${fmt(selected.approved_at)}` : ''}
              </p>
            )}

            {/* Caller info */}
            <div className="p-5 border-b border-stone-100 space-y-1.5 text-sm">
              <p><span className="text-muted">Richiedente:</span> <span className="text-ink-900 font-medium">{selected.caller_name}</span></p>
              {selected.department_name && <p><span className="text-muted">Reparto:</span> <span className="text-ink-900">{selected.department_name}</span></p>}
              {selected.caller_email   && <p><span className="text-muted">Email:</span> <a href={`mailto:${selected.caller_email}`} className="text-accent-ink hover:underline">{selected.caller_email}</a></p>}
              {selected.caller_phone   && <p><span className="text-muted">Tel:</span> <span className="text-ink-900">{selected.caller_phone}</span></p>}
              {selected.category       && <p><span className="text-muted">Categoria:</span> <span className="text-ink-900">{selected.category}{selected.subcategory ? ` / ${selected.subcategory}` : ''}</span></p>}
            </div>

            {/* Progetto: crea un progetto da questo ticket o aggiungilo a uno esistente */}
            <TicketProjectBox
              ticketId={selected.id} ticketTitle={selected.title}
              projectId={selected.project_id} projectName={selected.project_name}
              onChanged={() => openTicket(selected.id)}
            />

            {/* Description */}
            <div className="p-5 border-b border-stone-100">
              <p className="text-sm font-semibold text-ink-900 mb-2">Descrizione</p>
              <p className="text-sm text-ink-900 whitespace-pre-wrap">{selected.description}</p>
              {selected.attachment_name && (
                <a
                  href={`${BACKEND}/api/tickets/${selected.id}/attachment`}
                  target="_blank"
                  rel="noopener"
                  className="mt-3 inline-flex items-center gap-1.5 text-sm text-accent-ink hover:underline"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                    <path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15.5 7" />
                  </svg>
                  {selected.attachment_name}
                </a>
              )}
            </div>

            {/* Update form */}
            <div className="p-5 border-b border-stone-100 space-y-3">
              <p className="text-sm font-semibold text-ink-900">Aggiorna ticket</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="upd-stato" className="label">Stato</label>
                  <select id="upd-stato" value={updStatus} onChange={e => setUpdStatus(e.target.value)} className="input">
                    {STATUS_OPTIONS.map(s => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="upd-priorita" className="label">Priorità</label>
                  <select id="upd-priorita" value={updPriority} onChange={e => setUpdPriority(e.target.value)} className="input">
                    {PRIORITY_OPTIONS.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="upd-assegnato" className="label">Assegna a</label>
                <select id="upd-assegnato" value={updAssigned} onChange={e => setUpdAssigned(e.target.value)} className="input">
                  <option value="">— Non assegnato —</option>
                  {itUsers.map(u => <option key={u.id} value={u.id}>{u.display_name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="upd-categoria" className="label">Categoria</label>
                  <select id="upd-categoria"
                    value={updCategory}
                    onChange={e => { setUpdCategory(e.target.value); setUpdSubcategory(''); }}
                    className="input"
                  >
                    <option value="">— Nessuna —</option>
                    {[...new Set(categories.map(c => c.category))].map(cat => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="upd-sottocategoria" className="label">Sottocategoria</label>
                  <select id="upd-sottocategoria"
                    value={updSubcategory}
                    onChange={e => setUpdSubcategory(e.target.value)}
                    disabled={!updCategory}
                    className="input disabled:opacity-50"
                  >
                    <option value="">— Nessuna —</option>
                    {categories.filter(c => c.category === updCategory && c.subcategory !== null).map(c => (
                      <option key={c.subcategory} value={c.subcategory as string}>{c.subcategory}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="upd-nota" className="label">Nota interna</label>
                <textarea id="upd-nota" value={updNote} onChange={e => setUpdNote(e.target.value)} rows={2} placeholder="Aggiungi un commento…" className="input resize-none" />
              </div>
              {(updStatus === 'risolto' || selected.resolution_note) && (
                <div>
                  <label htmlFor="upd-risoluzione" className="label">Nota di risoluzione</label>
                  <textarea id="upd-risoluzione" value={updResolution} onChange={e => setUpdResolution(e.target.value)} rows={3} placeholder="Descrivi la soluzione adottata…" className="input resize-none" />
                </div>
              )}
              {updError && <p className="text-sm text-danger">{updError}</p>}
              <button type="button" onClick={saveUpdate} disabled={updSaving} className="btn-primary">
                {updSaving ? 'Salvataggio…' : 'Salva modifiche'}
              </button>
            </div>

            {/* History */}
            {selected.history.length > 0 && (
              <div className="p-5 flex-1">
                <p className="text-sm font-semibold text-ink-900 mb-3">Storico</p>
                <ol className="relative border-l border-line space-y-3 ml-2">
                  {selected.history.map((h, i) => (
                    <li key={i} className="ml-4">
                      <div className="absolute w-2.5 h-2.5 bg-stone-300 rounded-full -left-1.5 border-2 border-white" />
                      <p className="text-sm text-muted">{fmt(h.created_at)}</p>
                      <p className="text-sm font-medium text-ink-900">
                        {h.action === 'assegnato' && h.new_value
                          ? `Assegnato a ${h.new_value}`
                          : ACTION_LABELS[h.action] ?? h.action}
                      </p>
                      {h.note && <p className="text-sm text-muted mt-0.5 whitespace-pre-wrap">{h.note}</p>}
                      {h.action !== 'assegnato' && h.old_value && h.new_value && (
                        <p className="text-sm text-muted mt-0.5">
                          <span className="line-through">{h.old_value}</span> → {h.new_value}
                        </p>
                      )}
                      {(h.user_display_name || h.changed_by_name) && (
                        <p className="text-sm text-muted mt-0.5">— {h.user_display_name ?? h.changed_by_name}</p>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}

        </Modal>
      )}

      {/* Delete confirmation modal */}
      {showDeleteConfirm && selected && (
        <Modal z="z-[60]" onClose={() => { if (!deleting) setShowDeleteConfirm(false); }} className="max-w-md rounded-card bg-white p-6 shadow-float">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-danger-soft text-danger">
              <IconWarning className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-lg font-semibold text-ink-900">Eliminare questo ticket?</h2>
              <p className="mt-1 font-mono text-sm text-muted">{selected.ticket_number} — {selected.title}</p>
            </div>
          </div>
          <div className="mt-4 rounded-ctl bg-warning-soft p-3 text-sm text-warning">
            <strong>Non è consigliato eliminare i ticket</strong> — si perde tutto lo storico
            (chi l&apos;ha aperto, le note, le modifiche). Se il problema è chiuso, è meglio
            cambiare lo stato in &quot;Chiuso&quot; invece di eliminarlo: il ticket resta comunque
            nascosto dalle liste attive, ma la cronologia non va persa.
          </div>
          <p className="mt-3 text-sm text-muted">
            Il ticket sparirà da tutte le liste e ricerche. L&apos;azione non è disponibile dall&apos;interfaccia
            per tornare indietro.
          </p>
          {deleteError && <p role="alert" className="mt-3 text-sm text-danger">{deleteError}</p>}
          <div className="mt-5 flex items-center justify-end gap-2">
            <button type="button" onClick={() => setShowDeleteConfirm(false)} disabled={deleting} className="btn-secondary">
              Annulla
            </button>
            <button type="button" onClick={deleteTicket} disabled={deleting} className="btn-danger">
              {deleting ? 'Elimino…' : 'Sì, elimina'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
