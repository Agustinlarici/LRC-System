'use client';

import { Tabs } from '@/components/ui/Tabs';
import { PageHeader } from '@/components/ui/PageHeader';
import React, { useState, useEffect, useCallback } from 'react';
import { api } from '@/lib/api';
import { fmtDatetime } from '@/lib/utils';
import { SkeletonTable } from '@/components/ui/Skeleton';
import type { SpmaPlanItem } from '@/types';

const TAB_STATUSES: Record<string, string> = {
  'Da confermare': 'PICKED,CONFIRMED',
  'Tutte':         'PENDING,PICKED,CONFIRMED,SENT',
};

export default function SpmaConfirmPage() {
  const [tab,       setTab]       = useState('Da confermare');
  const [items,     setItems]     = useState<SpmaPlanItem[]>([]);
  const [loading,   setLoading]   = useState(false);
  const [q,         setQ]         = useState('');
  const [selected,  setSelected]  = useState<Set<number>>(new Set());
  const [busy,      setBusy]      = useState(false);
  const [msg,       setMsg]       = useState<{ text: string; ok: boolean } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setSelected(new Set());
    try {
      const params = new URLSearchParams({ status: TAB_STATUSES[tab] });
      if (q) params.set('q', q);
      const data = await api.get<SpmaPlanItem[]>(`/api/spma/confirm/items?${params}`);
      setItems(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [tab, q]);

  useEffect(() => { load(); }, [load]);

  function flash(text: string, ok = true) {
    setMsg({ text, ok });
    setTimeout(() => setMsg(null), 3000);
  }

  async function markSelected(status: 'PENDING' | 'PICKED' | 'CONFIRMED' | 'SENT') {
    if (selected.size === 0) return;
    setBusy(true);
    try {
      await api.post('/api/spma/confirm/mark', { planIds: [...selected], status });
      flash(`${selected.size} elemento/i → ${status}`);
      load();
    } catch (e) {
      flash((e as Error).message, false);
    } finally {
      setBusy(false);
    }
  }

  async function sendAll() {
    setBusy(true);
    try {
      await api.post('/api/spma/confirm/send', {});
      flash('Tutti i CONFIRMED inviati come SENT');
      load();
    } catch (e) {
      flash((e as Error).message, false);
    } finally {
      setBusy(false);
    }
  }

  function toggleSelect(id: number) {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(prev =>
      prev.size === items.length ? new Set() : new Set(items.map(i => i.id))
    );
  }

  const statusBadge = (s: string) => {
    const cls: Record<string, string> = {
      PENDING:   'bg-stone-100 text-muted',
      PICKED:    'bg-warning-soft text-warning',
      CONFIRMED: 'bg-accent-soft text-accent-ink',
      SENT:      'bg-success-soft text-success',
      SKIPPED:   'bg-danger-soft text-danger',
    };
    return (
      <span className={`text-xs px-2 py-0.5 rounded font-medium ${cls[s] ?? 'bg-stone-100 text-muted'}`}>
        {s}
      </span>
    );
  };

  return (
    <div>
      <PageHeader
        title="Conferma componenti"
        description={<>Gestisci lo stato dei componenti del piano</>}
        back={{ label: 'Avanzamento Prod', href: '/spma' }}
        actions={<>
          <button
            onClick={sendAll}
            disabled={busy}
            className="bg-success text-white text-sm px-4 py-2 rounded-ctl hover:bg-success/90 disabled:opacity-50 transition-colors"
          >
            Invia tutti CONFIRMED → SENT
          </button>
        </>}
      />

      {msg && (
        <div className={`mb-4 p-3 rounded-ctl text-sm ${msg.ok ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}>
          {msg.text}
        </div>
      )}

      {/* Tabs */}
      <Tabs tabs={Object.keys(TAB_STATUSES)} value={tab} onChange={t => { setTab(t); setQ(''); }} />

      {/* Search + bulk actions */}
      <div className="flex gap-2 mb-4 flex-wrap">
        <input
          type="search"
          placeholder="Cerca commessa o categoria..."
          value={q}
          onChange={e => setQ(e.target.value)}
          className="border border-line rounded-ctl px-3 py-2 text-sm flex-1 min-w-40 focus:outline-none focus:ring-2 focus:ring-accent"
        />
        {selected.size > 0 && (
          <div className="flex gap-2">
            <button onClick={() => markSelected('PICKED')}    disabled={busy} className="text-xs px-3 py-2 border rounded-ctl hover:bg-stone-50 disabled:opacity-50">→ PICKED</button>
            <button onClick={() => markSelected('CONFIRMED')} disabled={busy} className="text-xs px-3 py-2 border rounded-ctl hover:bg-accent-soft text-accent-ink disabled:opacity-50">→ CONFIRMED</button>
            <button onClick={() => markSelected('SENT')}      disabled={busy} className="text-xs px-3 py-2 border rounded-ctl hover:bg-success-soft text-success disabled:opacity-50">→ SENT</button>
            <button onClick={() => markSelected('PENDING')}   disabled={busy} className="text-xs px-3 py-2 border rounded-ctl hover:bg-danger-soft text-danger disabled:opacity-50">Reset</button>
          </div>
        )}
      </div>

      {loading ? (
        <SkeletonTable rows={6} cols={6} />
      ) : items.length === 0 ? (
        <div className="bg-white rounded-ctl border border-line p-10 text-center text-muted">
          Nessun elemento
        </div>
      ) : (
        <div className="bg-white rounded-ctl shadow-sm border border-line overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line bg-stone-50 text-muted">
                <th className="py-3 px-4">
                  <input type="checkbox"
                    checked={selected.size === items.length && items.length > 0}
                    onChange={toggleAll}
                    className="rounded"
                  />
                </th>
                <th className="py-3 px-4 text-left font-medium">Commessa</th>
                <th className="py-3 px-4 text-left font-medium">Categoria</th>
                <th className="py-3 px-4 text-left font-medium">Pianificato</th>
                <th className="py-3 px-4 text-center font-medium">Stato</th>
                <th className="py-3 px-4 text-left font-medium">Aggiornato</th>
              </tr>
            </thead>
            <tbody>
              {items.map(it => (
                <tr key={it.id}
                  onClick={() => toggleSelect(it.id)}
                  className={`border-b border-line cursor-pointer transition-colors ${selected.has(it.id) ? 'bg-accent-soft' : 'hover:bg-stone-50'}`}
                >
                  <td className="py-2.5 px-4" onClick={e => e.stopPropagation()}>
                    <input type="checkbox"
                      checked={selected.has(it.id)}
                      onChange={() => toggleSelect(it.id)}
                      className="rounded"
                    />
                  </td>
                  <td className="py-2.5 px-4 font-mono font-medium">{it.commessa_code}</td>
                  <td className="py-2.5 px-4 text-ink-700">{it.category_name}</td>
                  <td className="py-2.5 px-4 text-muted whitespace-nowrap">
                    {it.planned_ts ? fmtDatetime(it.planned_ts) : '–'}
                  </td>
                  <td className="py-2.5 px-4 text-center">{statusBadge(it.status)}</td>
                  <td className="py-2.5 px-4 text-muted text-xs whitespace-nowrap">
                    {it.confirmed_at
                      ? fmtDatetime(it.confirmed_at)
                      : it.picked_at
                        ? fmtDatetime(it.picked_at)
                        : '–'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-3 text-xs text-muted">
        {items.length} elementi · {selected.size} selezionati
      </p>
    </div>
  );
}
