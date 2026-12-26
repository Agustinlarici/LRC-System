'use client';

import { useConfirmDialog } from '@/components/ui/PromptDialog';
import { useToast } from '@/components/ui/Toast';
import { useEffect, useState } from 'react';
import type { HrEmployeeContract } from '@/types';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { fmtMatricola } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import { Modal } from '@/components/ui/Modal';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

const DAY = 86_400_000;

// Senza tipo (contratti registrati prima della colonna) = interinale
const TIPO_LABEL = { STR: 'STR', INTERINALE: 'Interinale', ESTERNO: 'Esterno' } as const;

function fmtDate(d: string): string {
  return new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit' });   // gg/mm/aa: più spazio nella tabella
}

// Giorni di calendario del contratto, primo e ultimo giorno inclusi
function days(from: string, to: string): number {
  return Math.round((Date.parse(`${to.slice(0, 10)}T12:00:00Z`) - Date.parse(`${from.slice(0, 10)}T12:00:00Z`)) / DAY) + 1;
}

export function ContractsCard({ employeeId }: { employeeId: number }) {
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const toast = useToast();
  const { canManage } = useAuth();
  const manage = canManage('hr');
  const [items, setItems] = useState<HrEmployeeContract[] | null>(null);
  const [reload, setReload] = useState(0);
  const [edit, setEdit] = useState<HrEmployeeContract | null>(null);
  const [form, setForm] = useState({ tipo: 'INTERINALE', data_inizio: '', data_fine: '', matricola: '', qualifica: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    fetch(`${BACKEND}/api/hr/employees/${employeeId}/contracts`, { credentials: 'include' })
      .then(r => (r.ok ? r.json() : []))
      .then(d => { if (alive) setItems(d); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [employeeId, reload]);

  function openEdit(c: HrEmployeeContract) {
    setForm({ tipo: c.tipo ?? 'INTERINALE', data_inizio: c.data_inizio.slice(0, 10), data_fine: c.data_fine?.slice(0, 10) ?? '', matricola: c.matricola ?? '', qualifica: c.qualifica ?? '' });
    setError('');
    setEdit(c);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!edit) return;
    setSaving(true); setError('');
    const res = await fetch(`${BACKEND}/api/hr/contracts/${edit.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
      body: JSON.stringify({ ...form, data_fine: form.data_fine || null, matricola: form.matricola || null, qualifica: form.qualifica || null }),
    });
    setSaving(false);
    if (!res.ok) { setError((await res.json().catch(() => ({}))).message ?? 'Salvataggio rifiutato'); return; }
    setEdit(null);
    setReload(n => n + 1);
  }

  async function remove(c: HrEmployeeContract) {
    const periodo = `${fmtDate(c.data_inizio)} → ${c.data_fine ? fmtDate(c.data_fine) : 'indeterminato'}`;
    if (!(await confirm({ title: `Eliminare il contratto ${periodo}?`, message: "L'azione non si può annullare.", confirmLabel: 'Elimina', danger: true }))) return;
    const res = await fetch(`${BACKEND}/api/hr/contracts/${c.id}`, { method: 'DELETE', credentials: 'include' });
    if (!res.ok) { toast.error((await res.json().catch(() => ({}))).message ?? 'Eliminazione rifiutata'); return; }
    setReload(n => n + 1);
  }

  // Senza contratti registrati (personale diretto) la card non serve
  if (!items || items.length === 0) return null;

  const today = new Date().toISOString().slice(0, 10);
  // Si contano i giorni fino a oggi: un contratto con fine futura (o senza fine) non conta i giorni che devono ancora venire
  const contractDays = (c: HrEmployeeContract) => Math.max(days(c.data_inizio, c.data_fine && c.data_fine <= today ? c.data_fine : today), 0);
  const total = items.reduce((sum, c) => sum + contractDays(c), 0);
  // Senza tipo = interinale
  const sumDays = (tipo: 'STR' | 'INTERINALE' | 'ESTERNO') => items.filter(c => (c.tipo ?? 'INTERINALE') === tipo).reduce((sum, c) => sum + contractDays(c), 0);
  const giorniInterinale = sumDays('INTERINALE');
  const giorniStr = sumDays('STR');
  const giorniEsterni = sumDays('ESTERNO');

  return (
    <div className="card">
      <p className="text-sm font-medium text-muted mb-2">Contratti</p>
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3 mb-4">
        <div>
          <p className="text-3xl font-semibold tabular-nums leading-none">{items.length}</p>
          <p className="text-xs text-muted mt-1">{items.length === 1 ? 'contratto' : 'contratti'}</p>
        </div>
        <div>
          <p className="text-3xl font-semibold tabular-nums leading-none">{total}</p>
          <p className="text-xs text-muted mt-1">giorni totale</p>
        </div>
        <div>
          <p className="text-xl font-medium text-muted tabular-nums leading-none">{giorniInterinale}</p>
          <p className="text-xs text-muted mt-1">giorni interinale</p>
        </div>
        <div>
          <p className="text-xl font-medium text-muted tabular-nums leading-none">{giorniStr}</p>
          <p className="text-xs text-muted mt-1">giorni STR</p>
        </div>
        <div>
          <p className="text-xl font-medium text-muted tabular-nums leading-none">{giorniEsterni}</p>
          <p className="text-xs text-muted mt-1">giorni esterni</p>
        </div>
      </div>
      <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-sm">
        <thead>
          <tr className="text-left text-xs text-muted uppercase tracking-wide">
            <th className="font-medium py-1 pr-2">Tipo</th><th className="font-medium py-1 pr-2">Inizio</th><th className="font-medium py-1 pr-2">Fine</th>
            <th className="font-medium py-1 pr-2 text-right">Giorni</th><th className="font-medium py-1 px-2 border-l border-stone-100">Matricola</th><th className="font-medium py-1" />
          </tr>
        </thead>
        <tbody>
          {items.map(c => {
            const upcoming = c.data_inizio > today;                                     // non ancora iniziato
            const ongoing = !upcoming && (!c.data_fine || c.data_fine >= today);       // l'ultimo giorno è ancora in corso
            const open = !upcoming && (!c.data_fine || c.data_fine > today);           // giorni ancora in crescita
            return (
              <tr key={c.id} className="border-t border-stone-100">
                <td className="py-1.5 pr-2">{TIPO_LABEL[c.tipo ?? 'INTERINALE']}</td>
                <td className="py-1.5 pr-2">{fmtDate(c.data_inizio)}</td>
                <td className="py-1.5 pr-2">{c.data_fine ? fmtDate(c.data_fine) : 'Indeterminato'}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{upcoming ? '—' : open ? `${contractDays(c)}+` : contractDays(c)}</td>
                <td className="py-1.5 px-2 border-l border-stone-100">{fmtMatricola(c.matricola)}</td>
                <td className="py-1.5 text-right"><span className="inline-flex items-center gap-2 justify-end">
                    {c.modificato && <span title="Corretto a mano: import e sync non lo cambiano più" className="text-xs text-muted">Modificato</span>}
                    {ongoing && <StatusBadge tone="success">In corso</StatusBadge>}
                    {upcoming && <StatusBadge tone="info">Prossimo</StatusBadge>}
                    {manage && (
                      <button type="button" onClick={() => openEdit(c)} title="Modifica" aria-label="Modifica contratto" className="p-1 rounded text-muted hover:text-accent-ink hover:bg-stone-100">
                        <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" /></svg>
                      </button>
                    )}
                    {manage && (
                      <button type="button" onClick={() => remove(c)} title="Elimina" aria-label="Elimina contratto" className="p-1 rounded text-muted hover:text-danger hover:bg-stone-100">
                        <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" /></svg>
                      </button>
                    )}
                  </span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      {edit && (
        <Modal onClose={() => setEdit(null)} z="z-[100]" className="bg-white rounded-card shadow-float max-w-md p-5 space-y-3">
          <form onSubmit={save}>
            <h2 className="text-base font-medium">Modifica contratto</h2>
            <p className="text-xs text-muted">Quello che salvi qui resta: le prossime sincronizzazioni (interinali, Osti) non lo sovrascrivono.</p>
            <div><label className="label">Tipo</label>
              <select className="input" value={form.tipo} onChange={e => setForm(f => ({ ...f, tipo: e.target.value }))}>
                <option value="STR">STR</option><option value="INTERINALE">Interinale</option><option value="ESTERNO">Esterno</option>
              </select></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label">Inizio</label><input type="date" required className="input" value={form.data_inizio} onChange={e => setForm(f => ({ ...f, data_inizio: e.target.value }))} /></div>
              <div><label className="label">Fine (vuota = indeterminato)</label><input type="date" className="input" value={form.data_fine} onChange={e => setForm(f => ({ ...f, data_fine: e.target.value }))} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label">Matricola</label><input className="input" maxLength={30} value={form.matricola} onChange={e => setForm(f => ({ ...f, matricola: e.target.value }))} /></div>
              <div><label className="label">Qualifica</label><input className="input" maxLength={100} value={form.qualifica} onChange={e => setForm(f => ({ ...f, qualifica: e.target.value }))} /></div>
            </div>
            {error && <p className="text-sm text-danger">{error}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setEdit(null)} className="btn-secondary text-sm">Annulla</button>
              <button type="submit" disabled={saving} className="btn-primary text-sm">{saving ? 'Salvo…' : 'Salva'}</button>
            </div>
          </form>
        </Modal>
      )}
      {confirmDialog}
    </div>
  );
}
