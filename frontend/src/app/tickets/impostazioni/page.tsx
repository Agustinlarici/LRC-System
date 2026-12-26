'use client';

import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Tabs } from '@/components/ui/Tabs';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import { useConfirmDialog } from '@/components/ui/PromptDialog';
import { PRIORITY_LABELS, PRIORITY_OPTIONS, TH, TD } from '../shared';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

type SLARule      = { priority: string; response_hours: number; resolution_hours: number };
type Department   = { id: number; name: string; is_active: boolean };
type PriorityRule = { category: string; blocca_lavoro: boolean; priority: string };
type CategoryRow  = { id: number; category: string; subcategory: string | null; is_active: boolean };
type ApprovalRule = { category: string; subcategory: string | null; requires_approval: boolean };

async function apiFetch(path: string, opts?: RequestInit) {
  const res = await fetch(`${BACKEND}${path}`, { credentials: 'include', ...opts });
  if (res.status === 401 || res.status === 403) { window.location.href = '/login'; throw new Error('auth'); }
  return res;
}

const TABS = ['priorita', 'sla', 'categorie', 'reparti'] as const;
type Tab = typeof TABS[number];
const TAB_LABELS: Record<Tab, string> = {
  priorita: 'Priorità automatica', sla: 'Regole SLA', categorie: 'Categorie', reparti: 'Reparti',
};

export default function TicketImpostazioniPage() {
  const [tab, setTab] = useState<Tab>('priorita');
  const toast = useToast();
  const { confirm, dialog } = useConfirmDialog();
  const [loading,   setLoading]   = useState(true);
  const [loadError, setLoadError] = useState(false);

  // ─── SLA ───────────────────────────────────────────────────────────────────
  const [slaRules, setSlaRules] = useState<SLARule[]>([]);
  const [slaEdits, setSlaEdits] = useState<Record<string, { response: string; resolution: string }>>({});
  const [slaSaving, setSlaSaving] = useState(false);
  const [slaError,  setSlaError]  = useState('');

  // ─── Priority rules ────────────────────────────────────────────────────────
  const [prioRules,  setPrioRules]  = useState<PriorityRule[]>([]);
  const [prioSaving, setPrioSaving] = useState<Set<string>>(new Set());

  // ─── Approval rules ────────────────────────────────────────────────────────
  const [approvalRules,  setApprovalRules]  = useState<ApprovalRule[]>([]);
  const [approvalSaving, setApprovalSaving] = useState<string | null>(null);
  const [approvalError,  setApprovalError]  = useState('');

  // ─── Departments ───────────────────────────────────────────────────────────
  const [departments,    setDepartments]    = useState<Department[]>([]);
  const [newDeptName,    setNewDeptName]    = useState('');
  const [deptError,      setDeptError]      = useState('');
  const [deptSaving,     setDeptSaving]     = useState(false);
  const [editingDeptId,  setEditingDeptId]  = useState<number | null>(null);
  const [editingDeptVal, setEditingDeptVal] = useState('');

  // ─── Categories ────────────────────────────────────────────────────────────
  const [categories,       setCategories]       = useState<CategoryRow[]>([]);
  const [catError,         setCatError]         = useState('');
  const [catSaving,        setCatSaving]        = useState(false);
  const [newCatCategory,   setNewCatCategory]   = useState('');
  const [newCatSub,        setNewCatSub]        = useState('');
  const [newCatPrioBlocca, setNewCatPrioBlocca] = useState('alta');
  const [newCatPrioLibera, setNewCatPrioLibera] = useState('media');
  const [newCatApproval,   setNewCatApproval]   = useState(false);
  const [addingSubFor,     setAddingSubFor]     = useState<string | null>(null);
  const [addingSubVal,     setAddingSubVal]     = useState('');
  const [addingSubApproval, setAddingSubApproval] = useState(false);
  const [editingSubId,     setEditingSubId]     = useState<number | null>(null);
  const [editingSubVal,    setEditingSubVal]    = useState('');
  const [editingCatGroup,  setEditingCatGroup]  = useState<string | null>(null);
  const [editingCatGrpVal, setEditingCatGrpVal] = useState('');

  const categoryGroups = useMemo(() => {
    const map = new Map<string, CategoryRow[]>();
    for (const row of categories) {
      const arr = map.get(row.category) ?? [];
      arr.push(row);
      map.set(row.category, arr);
    }
    return map;
  }, [categories]);

  // ─── Load data ─────────────────────────────────────────────────────────────
  const loadAll = useCallback(() => {
    setLoading(true);
    setLoadError(false);
    const get = (path: string) => apiFetch(path).then(r => r.ok ? r.json() : Promise.reject(new Error('load failed')));
    Promise.all([
      get('/api/tickets/admin/departments').then(setDepartments),
      get('/api/tickets/admin/sla').then(setSlaRules),
      get('/api/tickets/admin/priority-rules').then(setPrioRules),
      get('/api/tickets/admin/categories').then(setCategories),
      get('/api/tickets/admin/approval-rules').then(setApprovalRules),
    ])
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  useEffect(() => {
    const init: Record<string, { response: string; resolution: string }> = {};
    slaRules.forEach(r => { init[r.priority] = { response: String(r.response_hours), resolution: String(r.resolution_hours) }; });
    setSlaEdits(init);
  }, [slaRules]);

  // ─── SLA handlers ─────────────────────────────────────────────────────────
  async function saveSLA(priority: string) {
    const edit = slaEdits[priority];
    if (!edit) return;
    setSlaSaving(true); setSlaError('');
    try {
      const res = await apiFetch(`/api/tickets/admin/sla/${priority}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ response_hours: parseFloat(edit.response), resolution_hours: parseFloat(edit.resolution) }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setSlaError(d.message ?? 'Errore'); }
      else {
        const updated = await res.json();
        setSlaRules(prev => prev.map(r => r.priority === priority ? { ...r, response_hours: updated.response_hours, resolution_hours: updated.resolution_hours } : r));
      }
    } catch { setSlaError('Errore di connessione'); }
    finally { setSlaSaving(false); }
  }

  // ─── Priority handlers ─────────────────────────────────────────────────────
  // Salvataggio al cambio: se fallisce si torna al valore di prima
  async function savePriorityRule(category: string, blocca_lavoro: boolean, priority: string) {
    const key = `${category}-${blocca_lavoro}`;
    const match = (r: PriorityRule) => r.category === category && r.blocca_lavoro === blocca_lavoro;
    const previous = prioRules.find(match);
    const apply = (rule: PriorityRule | undefined) => setPrioRules(prev => [
      ...prev.filter(r => !match(r)),
      ...(rule ? [rule] : []),
    ]);

    apply({ category, blocca_lavoro, priority });
    setPrioSaving(prev => new Set(prev).add(key));
    try {
      const res = await apiFetch('/api/tickets/admin/priority-rules', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ category, blocca_lavoro, priority }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        apply(previous);
        toast.error(d.message ?? 'Priorità non salvata');
        return;
      }
      toast.success('Priorità salvata');
    } catch {
      apply(previous);
      toast.error('Errore di connessione: priorità non salvata');
    } finally {
      setPrioSaving(prev => { const next = new Set(prev); next.delete(key); return next; });
    }
  }

  // ─── Approval rule handlers ────────────────────────────────────────────────
  async function setApprovalRequired(category: string, subcategory: string | null, requires_approval: boolean) {
    const key = `${category}-${subcategory ?? ''}`;
    setApprovalSaving(key); setApprovalError('');
    try {
      const res = await apiFetch('/api/tickets/admin/approval-rules', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ category, subcategory, requires_approval }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setApprovalError(d.message ?? 'Errore'); return; }
      setApprovalRules(prev => {
        const exists = prev.find(r => r.category === category && r.subcategory === subcategory);
        return exists
          ? prev.map(r => r.category === category && r.subcategory === subcategory ? { ...r, requires_approval } : r)
          : [...prev, { category, subcategory, requires_approval }];
      });
    } catch { setApprovalError('Errore di connessione'); }
    finally { setApprovalSaving(null); }
  }

  // ─── Department handlers ──────────────────────────────────────────────────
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
      setDepartments(prev => [...prev, created]);
      setNewDeptName('');
    } catch { setDeptError('Errore di connessione'); }
    finally { setDeptSaving(false); }
  }

  async function toggleDept(dept: Department) {
    setDeptError('');
    try {
      const res = await apiFetch(`/api/tickets/admin/departments/${dept.id}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ is_active: !dept.is_active }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setDeptError(d.message ?? 'Errore'); return; }
      const updated = await res.json();
      setDepartments(prev => prev.map(d => d.id === updated.id ? updated : d));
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
      setDepartments(prev => prev.map(d => d.id === updated.id ? updated : d));
    } catch { setDeptError('Errore di connessione'); }
  }

  // ─── Category handlers ────────────────────────────────────────────────────
  async function addCategoryRow(e: React.FormEvent) {
    e.preventDefault();
    if (!newCatCategory.trim()) return;
    setCatSaving(true); setCatError('');
    try {
      const subcategory = newCatSub.trim() || undefined;
      const res = await apiFetch('/api/tickets/admin/categories', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          category: newCatCategory.trim(),
          subcategory,
          priority_blocca:     newCatPrioBlocca,
          priority_non_blocca: newCatPrioLibera,
          requires_approval:   newCatApproval,
        }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setCatError(d.message ?? 'Errore'); return; }
      const row = await res.json();
      setCategories(prev => {
        const exists = prev.find(r => r.id === row.id);
        return exists ? prev.map(r => r.id === row.id ? row : r) : [...prev, row];
      });
      setApprovalRules(prev => {
        const exists = prev.find(r => r.category === row.category && r.subcategory === row.subcategory);
        const updated = { category: row.category, subcategory: row.subcategory, requires_approval: newCatApproval };
        return exists
          ? prev.map(r => r.category === row.category && r.subcategory === row.subcategory ? updated : r)
          : [...prev, updated];
      });
      setNewCatCategory(''); setNewCatSub(''); setNewCatPrioBlocca('alta'); setNewCatPrioLibera('media'); setNewCatApproval(false);
    } catch { setCatError('Errore di connessione'); }
    finally { setCatSaving(false); }
  }

  async function addSubcategoryToGroup(category: string) {
    const val = addingSubVal.trim();
    if (!val) return;
    setCatError('');
    try {
      const res = await apiFetch('/api/tickets/admin/categories', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ category, subcategory: val, requires_approval: addingSubApproval }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setCatError(d.message ?? 'Errore'); return; }
      const row = await res.json();
      setCategories(prev => {
        const exists = prev.find(r => r.id === row.id);
        return exists ? prev.map(r => r.id === row.id ? row : r) : [...prev, row];
      });
      setApprovalRules(prev => {
        const exists = prev.find(r => r.category === row.category && r.subcategory === row.subcategory);
        const updated = { category: row.category, subcategory: row.subcategory, requires_approval: addingSubApproval };
        return exists
          ? prev.map(r => r.category === row.category && r.subcategory === row.subcategory ? updated : r)
          : [...prev, updated];
      });
      setAddingSubFor(null); setAddingSubVal(''); setAddingSubApproval(false);
    } catch { setCatError('Errore di connessione'); }
  }

  async function toggleCategoryRow(row: CategoryRow) {
    setCatError('');
    try {
      const res = await apiFetch(`/api/tickets/admin/categories/${row.id}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ is_active: !row.is_active }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setCatError(d.message ?? 'Errore'); return; }
      const updated = await res.json();
      setCategories(prev => prev.map(r => r.id === updated.id ? updated : r));
    } catch { setCatError('Errore di connessione'); }
  }

  async function deleteCategoryRow(row: CategoryRow) {
    const name = `${row.category}${row.subcategory ? ` / ${row.subcategory}` : ''}`;
    if (!(await confirm({ title: `Eliminare "${name}"?`, confirmLabel: 'Elimina', danger: true }))) return;
    setCatError('');
    try {
      const res = await apiFetch(`/api/tickets/admin/categories/${row.id}`, { method: 'DELETE' });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setCatError(d.message ?? 'Errore'); return; }
      setCategories(prev => prev.filter(r => r.id !== row.id));
    } catch { setCatError('Errore di connessione'); }
  }

  async function saveSubEdit(id: number) {
    const val = editingSubVal.trim();
    setEditingSubId(null);
    if (!val) return;
    setCatError('');
    try {
      const res = await apiFetch(`/api/tickets/admin/categories/${id}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ subcategory: val }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setCatError(d.message ?? 'Errore'); return; }
      const updated = await res.json();
      setCategories(prev => prev.map(r => r.id === updated.id ? updated : r));
    } catch { setCatError('Errore di connessione'); }
  }

  async function saveCatGroupRename(oldName: string) {
    const newName = editingCatGrpVal.trim();
    setEditingCatGroup(null);
    if (!newName || newName === oldName) return;
    setCatError('');
    const rowsInGroup = categories.filter(r => r.category === oldName);
    try {
      await Promise.all(rowsInGroup.map(row =>
        apiFetch(`/api/tickets/admin/categories/${row.id}`, {
          method:  'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ category: newName }),
        })
      ));
      setCategories(prev => prev.map(r => r.category === oldName ? { ...r, category: newName } : r));
    } catch { setCatError('Errore di connessione'); }
  }

  // ─── Render ───────────────────────────────────────────────────────────────
  return (
    <div>
      <PageHeader
        title="Impostazioni Ticket IT"
        description="Priorità automatiche, SLA, categorie e reparti"
        back={{ label: 'Ticket IT', href: '/tickets' }}
      />

      <Tabs tabs={TABS} value={tab} onChange={setTab} labels={TAB_LABELS} />

      {loading ? (
        <div className="card"><SkeletonTable /></div>
      ) : loadError ? (
        <div className="card"><ErrorState onRetry={loadAll} /></div>
      ) : (<>

      {/* ── PRIORITY RULES ── */}
      {tab === 'priorita' && (
        <div className="card">
          <h2 className="mb-1 font-semibold text-ink-900">Priorità automatica</h2>
          <p className="mb-4 text-xs text-muted">
            Priorità assegnata automaticamente al momento della creazione del ticket, in base alla categoria e al flag &quot;blocca lavoro&quot;.
            Tutte le categorie esistenti sono elencate qui, anche quelle senza una regola salvata ancora (di default &quot;Media&quot;/&quot;Alta&quot;).
            Ogni modifica viene salvata subito.
          </p>
          {categoryGroups.size === 0 ? (
            <EmptyState title="Nessuna categoria" hint="Aggiungine una per impostare le priorità."
              action={<button type="button" className="btn-secondary" onClick={() => setTab('categorie')}>Vai alle categorie</button>} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className={TH}>Categoria</th>
                    <th className={TH}>Blocca lavoro</th>
                    <th className={TH}>Priorità</th>
                  </tr>
                </thead>
                <tbody>
                  {[...categoryGroups.keys()].flatMap(catName => (
                    [true, false].map(blocca => {
                      const existing = prioRules.find(r => r.category === catName && r.blocca_lavoro === blocca);
                      const priority = existing?.priority ?? (blocca ? 'alta' : 'media');
                      const key = `${catName}-${blocca}`;
                      return (
                        <tr key={key} className="border-t border-stone-100">
                          <td className={`${TD} text-ink-900`}>{catName}</td>
                          <td className={TD}>
                            <StatusBadge tone={blocca ? 'danger' : 'neutral'}>{blocca ? 'Sì' : 'No'}</StatusBadge>
                          </td>
                          <td className={TD}>
                            <select
                              aria-label={`Priorità per ${catName}, ${blocca ? 'blocca' : 'non blocca'} il lavoro`}
                              value={priority}
                              disabled={prioSaving.has(key)}
                              onChange={e => savePriorityRule(catName, blocca, e.target.value)}
                              className="input !w-32 disabled:opacity-50"
                            >
                              {PRIORITY_OPTIONS.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                            </select>
                          </td>
                        </tr>
                      );
                    })
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── SLA ── */}
      {tab === 'sla' && (
        <div className="card">
          <h2 className="font-semibold text-ink-900 mb-1">Regole SLA</h2>
          <p className="text-xs text-muted mb-4">Ore lavorative (Lun–Ven 8:00–17:00 fuso orario Roma)</p>
          {slaError && <p className="text-sm text-danger mb-3">{slaError}</p>}
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={TH}>Priorità</th>
                <th className={TH}>Ore risposta</th>
                <th className={TH}>Ore risoluzione</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {slaRules.map(r => (
                <tr key={r.priority} className="border-b border-stone-100">
                  <td className={`${TD} font-semibold text-ink-900 capitalize`}>{r.priority}</td>
                  <td className={TD}>
                    <input
                      type="number" min="0.5" step="0.5"
                      aria-label={`Ore risposta, priorità ${r.priority}`}
                      value={slaEdits[r.priority]?.response ?? r.response_hours}
                      onChange={e => setSlaEdits(prev => ({ ...prev, [r.priority]: { ...prev[r.priority], response: e.target.value } }))}
                      className="input !w-24"
                    />
                  </td>
                  <td className={TD}>
                    <input
                      type="number" min="1" step="1"
                      aria-label={`Ore risoluzione, priorità ${r.priority}`}
                      value={slaEdits[r.priority]?.resolution ?? r.resolution_hours}
                      onChange={e => setSlaEdits(prev => ({ ...prev, [r.priority]: { ...prev[r.priority], resolution: e.target.value } }))}
                      className="input !w-24"
                    />
                  </td>
                  <td className={TD}>
                    <button onClick={() => saveSLA(r.priority)} disabled={slaSaving} className="btn-secondary">
                      Salva
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ── CATEGORIES ── */}
      {tab === 'categorie' && (
        <div className="space-y-6">
          <div className="card">
            <h2 className="font-semibold text-ink-900 mb-4">Aggiungi categoria</h2>
            <form onSubmit={addCategoryRow} className="space-y-3">
              <div className="flex gap-3">
                <input
                  type="text"
                  value={newCatCategory}
                  onChange={e => setNewCatCategory(e.target.value)}
                  required
                  aria-label="Nome categoria"
                  placeholder="Nome categoria…"
                  className="input flex-1"
                />
                <input
                  type="text"
                  value={newCatSub}
                  onChange={e => setNewCatSub(e.target.value)}
                  aria-label="Sottocategoria (opzionale)"
                  placeholder="Sottocategoria (opz.)…"
                  className="input flex-1"
                />
                <button type="submit" disabled={catSaving} className="btn-primary">
                  {catSaving ? '…' : 'Aggiungi'}
                </button>
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label htmlFor="prio-blocca" className="label">Priorità (blocca lavoro)</label>
                  <select id="prio-blocca" value={newCatPrioBlocca} onChange={e => setNewCatPrioBlocca(e.target.value)}
                    className="input !w-40">
                    {PRIORITY_OPTIONS.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="prio-libera" className="label">Priorità (non blocca)</label>
                  <select id="prio-libera" value={newCatPrioLibera} onChange={e => setNewCatPrioLibera(e.target.value)}
                    className="input !w-40">
                    {PRIORITY_OPTIONS.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                  </select>
                </div>
                <label className="flex items-center gap-2 cursor-pointer pb-1.5">
                  <input type="checkbox" checked={newCatApproval} onChange={e => setNewCatApproval(e.target.checked)}
                    className="w-4 h-4 rounded accent-ink-800" />
                  <span className="text-sm text-ink-900">Richiede approvazione</span>
                </label>
              </div>
              <p className="text-xs text-muted">
                La priorità si applica solo se la categoria è nuova (non sovrascrive quella già configurata per una categoria esistente).
              </p>
              {catError && <p className="text-sm text-danger">{catError}</p>}
            </form>
          </div>

          <div className="card">
            <h2 className="font-semibold text-ink-900 mb-4">Categorie e sottocategorie</h2>
            <p className="text-xs text-muted mb-4">Clicca su un nome per rinominarlo. Il badge Attivo/Inattivo attiva o disattiva la voce.</p>
            {approvalError && <p className="text-sm text-danger mb-3">{approvalError}</p>}
            {categoryGroups.size === 0 ? (
              <EmptyState title="Nessuna categoria" hint="Aggiungi la prima con il modulo qui sopra." />
            ) : (
              <div className="space-y-3">
                {[...categoryGroups.entries()].map(([catName, rows]) => (
                  <div key={catName} className="border border-line rounded-ctl overflow-hidden">
                    <div className="flex items-center justify-between px-3 py-2 bg-stone-50 border-b border-line">
                      {editingCatGroup === catName ? (
                        <input
                          autoFocus
                          value={editingCatGrpVal}
                          aria-label="Nome categoria"
                          onChange={e => setEditingCatGrpVal(e.target.value)}
                          onBlur={() => saveCatGroupRename(catName)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') { e.preventDefault(); saveCatGroupRename(catName); }
                            if (e.key === 'Escape') setEditingCatGroup(null);
                          }}
                          className="text-sm font-semibold text-ink-900 border-b border-accent bg-transparent outline-none min-w-0"
                        />
                      ) : (
                        <button
                          type="button"
                          className="text-sm font-semibold text-ink-900 hover:text-accent-ink text-left"
                          title="Clicca per rinominare la categoria"
                          onClick={() => { setEditingCatGroup(catName); setEditingCatGrpVal(catName); }}
                        >
                          {catName}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => { setAddingSubFor(catName); setAddingSubVal(''); }}
                        className="btn-secondary ml-3 shrink-0 !px-2.5 !py-1 !text-xs"
                      >
                        + Sottocategoria
                      </button>
                    </div>

                    <ul>
                      {rows.map(row => {
                        const approvalRule = approvalRules.find(r => r.category === row.category && r.subcategory === row.subcategory);
                        const rowRequiresApproval = approvalRule?.requires_approval ?? false;
                        const approvalKey = `${row.category}-${row.subcategory ?? ''}`;
                        return (
                        <li key={row.id} className="flex items-center justify-between px-3 py-2 border-b border-stone-100 last:border-b-0 text-sm gap-2">
                          {row.subcategory === null ? (
                            <span className="text-muted italic text-xs flex-1">nessuna sottocategoria</span>
                          ) : editingSubId === row.id ? (
                            <input
                              autoFocus
                              value={editingSubVal}
                              aria-label="Nome sottocategoria"
                              onChange={e => setEditingSubVal(e.target.value)}
                              onBlur={() => saveSubEdit(row.id)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') { e.preventDefault(); saveSubEdit(row.id); }
                                if (e.key === 'Escape') setEditingSubId(null);
                              }}
                              className="flex-1 text-sm border-b border-accent bg-transparent outline-none min-w-0"
                            />
                          ) : (
                            <button
                              type="button"
                              className="flex-1 text-ink-900 hover:text-accent-ink text-left text-sm min-w-0 truncate"
                              title="Clicca per rinominare"
                              onClick={() => { setEditingSubId(row.id); setEditingSubVal(row.subcategory ?? ''); }}
                            >
                              {row.subcategory}
                            </button>
                          )}
                          {row.subcategory !== null && (
                            <button
                              type="button"
                              title="Richiede approvazione"
                              aria-pressed={rowRequiresApproval}
                              onClick={() => setApprovalRequired(row.category, row.subcategory, !rowRequiresApproval)}
                              disabled={approvalSaving === approvalKey}
                              className="shrink-0 rounded-full disabled:opacity-50"
                            >
                              <StatusBadge tone={rowRequiresApproval ? 'warning' : 'neutral'}>
                                {approvalSaving === approvalKey ? '…' : rowRequiresApproval ? 'Approvazione: Sì' : 'Approvazione: No'}
                              </StatusBadge>
                            </button>
                          )}
                          <button type="button" aria-pressed={row.is_active} onClick={() => toggleCategoryRow(row)} className="shrink-0 rounded-full">
                            <StatusBadge tone={row.is_active ? 'success' : 'neutral'}>{row.is_active ? 'Attivo' : 'Inattivo'}</StatusBadge>
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteCategoryRow(row)}
                            className="btn-danger ml-1 shrink-0 !px-2.5 !py-0.5 !text-xs"
                          >
                            Elimina
                          </button>
                        </li>
                        );
                      })}

                      {addingSubFor === catName && (
                        <li className="flex items-center gap-2 px-3 py-2 bg-stone-50 border-t border-stone-100 flex-wrap">
                          <input
                            autoFocus
                            value={addingSubVal}
                            onChange={e => setAddingSubVal(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') { e.preventDefault(); addSubcategoryToGroup(catName); }
                              if (e.key === 'Escape') { setAddingSubFor(null); setAddingSubVal(''); }
                            }}
                            placeholder="Nome sottocategoria…"
                            aria-label="Nome sottocategoria"
                            className="input min-w-32 flex-1 !bg-white"
                          />
                          <label className="flex items-center gap-1.5 cursor-pointer shrink-0">
                            <input type="checkbox" checked={addingSubApproval} onChange={e => setAddingSubApproval(e.target.checked)}
                              className="w-3.5 h-3.5 rounded accent-ink-800" />
                            <span className="text-xs text-muted">Richiede approvazione</span>
                          </label>
                          <button type="button" onClick={() => addSubcategoryToGroup(catName)} className="btn-primary shrink-0">
                            Aggiungi
                          </button>
                          <button type="button" onClick={() => { setAddingSubFor(null); setAddingSubVal(''); setAddingSubApproval(false); }} className="btn-secondary shrink-0">
                            Annulla
                          </button>
                        </li>
                      )}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── DEPARTMENTS ── */}
      {tab === 'reparti' && (
        <div className="space-y-6">
          <div className="card">
            <h2 className="font-semibold text-ink-900 mb-4">Aggiungi reparto</h2>
            <form onSubmit={createDept} className="flex gap-3">
              <input
                type="text"
                value={newDeptName}
                onChange={e => setNewDeptName(e.target.value)}
                required minLength={2}
                aria-label="Nome reparto"
                placeholder="Nome reparto…"
                className="input flex-1"
              />
              <button type="submit" disabled={deptSaving} className="btn-primary">
                {deptSaving ? '…' : 'Aggiungi'}
              </button>
            </form>
            {deptError && <p className="text-sm text-danger mt-2">{deptError}</p>}
          </div>

          <div className="card">
            <h2 className="font-semibold text-ink-900 mb-1">Reparti</h2>
            <p className="text-xs text-muted mb-4">Clicca sul nome per rinominare. Il badge attiva o disattiva il reparto.</p>
            {departments.length === 0 ? (
              <EmptyState title="Nessun reparto" hint="Aggiungi il primo con il modulo qui sopra." />
            ) : (
              <ul className="space-y-1">
                {departments.map(d => (
                  <li key={d.id} className="flex items-center justify-between py-1.5 border-b border-stone-100 text-sm gap-3">
                    {editingDeptId === d.id ? (
                      <input
                        autoFocus
                        value={editingDeptVal}
                        aria-label="Nome reparto"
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
                    <button type="button" aria-pressed={d.is_active} onClick={() => toggleDept(d)} className="shrink-0 rounded-full">
                      <StatusBadge tone={d.is_active ? 'success' : 'neutral'}>{d.is_active ? 'Attivo' : 'Inattivo'}</StatusBadge>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      </>)}
      {dialog}
    </div>
  );
}
