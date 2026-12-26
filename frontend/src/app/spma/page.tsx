'use client';

import { PageHeader } from '@/components/ui/PageHeader';
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { fmtDatetime } from '@/lib/utils';
import { SkeletonTable } from '@/components/ui/Skeleton';
import type { SpmaOverviewRow, SpmaCategory, SpmaLine, SpmaDelayItem } from '@/types';

// ─── Delay banner ─────────────────────────────────────────────────────────────

function DelayBanner() {
  const [items,   setItems]   = useState<SpmaDelayItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [open,    setOpen]    = useState(false);

  useEffect(() => {
    api.get<SpmaDelayItem[]>('/api/spma/delay-status')
      .then(data => {
        setItems(data.filter(d => d.severity !== 'ok').sort((a, b) => b.delay_pct - a.delay_pct));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading || items.length === 0) return null;

  const criticals = items.filter(i => i.severity === 'critical').length;
  const warnings  = items.filter(i => i.severity === 'warning').length;

  return (
    <div className="mb-5">
      <button
        onClick={() => setOpen(o => !o)}
        className={`w-full text-left flex items-center justify-between px-4 py-3 rounded-ctl border text-sm font-medium transition-colors ${
          criticals > 0
            ? 'bg-danger-soft border-danger/30 text-danger hover:bg-danger-soft'
            : 'bg-warning-soft border-warning/30 text-warning hover:bg-warning-soft'
        }`}
      >
        <span>
          {criticals > 0 && `${criticals} ritardo${criticals > 1 ? 'i' : ''} critic${criticals > 1 ? 'i' : 'o'}  `}
          {warnings  > 0 && `${warnings} avviso${warnings > 1 ? 'i' : ''}  `}
        </span>
        <span className="text-xs">{open ? '▲ Nascondi' : '▼ Dettagli'}</span>
      </button>

      {open && (
        <div className="mt-1 bg-white rounded-ctl border border-line overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line bg-stone-50 text-muted">
                <th className="py-2.5 px-4 text-left font-medium">Commessa</th>
                <th className="py-2.5 px-4 text-left font-medium">Categoria</th>
                <th className="py-2.5 px-4 text-left font-medium">Fase attuale</th>
                <th className="py-2.5 px-4 text-right font-medium">Ritardo</th>
                <th className="py-2.5 px-4 text-left font-medium">Montaggio</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, i) => (
                <tr key={i} className="border-b border-line hover:bg-stone-50">
                  <td className="py-2 px-4 font-mono font-medium">{item.commessa_code}</td>
                  <td className="py-2 px-4 text-muted">{item.category_name}</td>
                  <td className="py-2 px-4 text-muted">{item.current_fase ?? '–'}</td>
                  <td className="py-2 px-4 text-right">
                    <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                      item.severity === 'critical' ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning'
                    }`}>
                      {item.delay_pct}%
                    </span>
                  </td>
                  <td className="py-2 px-4 text-muted whitespace-nowrap text-xs">
                    {new Date(item.planned_ts).toLocaleString('it-IT', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Status badge ─────────────────────────────────────────────────────────────

const STATUS_COLORS: Record<string, string> = {
  PENDING:   'bg-stone-100 text-muted',
  PICKED:    'bg-warning-soft text-warning',
  CONFIRMED: 'bg-accent-soft text-accent-ink',
  SENT:      'bg-success-soft text-success',
  SKIPPED:   'bg-danger-soft text-danger',
  NA:        '',
};
const STATUS_LABEL: Record<string, string> = {
  PENDING:   '–',
  PICKED:    'Preso',
  CONFIRMED: 'Conf.',
  SENT:      'Inviato',
  SKIPPED:   'Skip',
  NA:        '',
};

function StatusCell({ status, plannedTs, currentFase }: { status: string; plannedTs: string | null; currentFase: string | null }) {
  if (status === 'NA') return <td className="py-2 px-3 text-center text-stone-300">–</td>;
  const color = STATUS_COLORS[status] ?? 'bg-stone-100';
  return (
    <td className="py-2 px-3 text-center">
      <div className="flex flex-col items-center gap-0.5">
        <span className={`inline-block text-xs px-1.5 py-0.5 rounded font-medium ${color}`}>
          {STATUS_LABEL[status] ?? status}
        </span>
        {plannedTs && (
          <span className="text-[10px] text-muted">{fmtDatetime(plannedTs)}</span>
        )}
        {currentFase && (
          <span className="text-[10px] text-accent-ink italic truncate max-w-[80px]" title={currentFase}>{currentFase}</span>
        )}
      </div>
    </td>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export default function SpmaPage() {
  const [lines,      setLines]      = useState<SpmaLine[]>([]);
  const [categories, setCategories] = useState<SpmaCategory[]>([]);
  const [rows,       setRows]       = useState<SpmaOverviewRow[]>([]);
  const [loading,    setLoading]    = useState(false);
  const [lineId,     setLineId]     = useState('');
  const [date,       setDate]       = useState(() => new Date().toISOString().slice(0, 10));
  const [dateTo,     setDateTo]     = useState('');
  const [error,      setError]      = useState<string | null>(null);

  useEffect(() => {
    api.get<SpmaLine[]>('/api/spma/lines').then(setLines).catch(console.error);
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams();
      if (lineId) params.set('line_id', lineId);
      if (date)   params.set('date', date);
      if (dateTo) params.set('date_to', dateTo);
      const data = await api.get<{ categories: SpmaCategory[]; rows: SpmaOverviewRow[] }>(
        `/api/spma/overview?${params}`
      );
      setCategories(data.categories);
      setRows(data.rows);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [lineId, date, dateTo]);

  // Auto-load when filters change
  useEffect(() => { load(); }, [load]);

  return (
    <div>
      {/* Header */}
      <PageHeader
        title="Avanzamento Prod — Sequenza Piano"
        description={<>Avanzamento produzione — pianificazione componenti per sequenza di linea</>}
        actions={<>
          <Link href="/spma/impostazioni" className="btn-secondary text-sm">Impostazioni</Link>
          <Link href="/spma/calendario" className="btn-secondary text-sm">Calendario</Link>
          <Link href="/spma/import" className="btn-primary text-sm">Importa Excel</Link>
        </>}
      />

      <DelayBanner />

      {/* Filters */}
      <div className="flex gap-3 mb-5 flex-wrap">
        <select
          value={lineId}
          onChange={e => setLineId(e.target.value)}
          className="border border-line rounded-ctl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
        >
          <option value="">Tutte le linee</option>
          {lines.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <input
          type="date"
          value={date}
          onChange={e => setDate(e.target.value)}
          title="Dal giorno (incluso)"
          className="border border-line rounded-ctl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
        />
        <input
          type="date"
          value={dateTo}
          onChange={e => setDateTo(e.target.value)}
          title="Fino al giorno (incluso) — vuoto = nessun limite"
          className="border border-line rounded-ctl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
        />
        <button onClick={load}
          className="border border-line rounded-ctl px-3 py-2 text-sm hover:bg-stone-50 transition-colors">
          Aggiorna
        </button>
      </div>

      {error && (
        <div className="mb-4 p-3 bg-danger-soft text-danger rounded-ctl text-sm">{error}</div>
      )}

      {loading ? (
        <SkeletonTable rows={8} cols={(categories.length || 4) + 3} />
      ) : rows.length === 0 ? (
        <div className="bg-white rounded-ctl border border-line p-12 text-center text-muted">
          {lineId || date
            ? 'Nessun dato per i filtri selezionati'
            : 'Seleziona una linea o una data, oppure importa un file Excel'}
        </div>
      ) : (
        <div className="bg-white rounded-ctl shadow-sm border border-line overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line bg-stone-50 text-muted">
                <th className="py-3 px-4 text-left font-medium">Commessa</th>
                <th className="py-3 px-4 text-left font-medium">Modello</th>
                <th className="py-3 px-4 text-left font-medium">Ingresso</th>
                {categories.map(cat => (
                  <th key={cat.id} className="py-3 px-3 text-center font-medium whitespace-nowrap">
                    {cat.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.commessa_id} className="border-b border-line hover:bg-stone-50">
                  <td className="py-2 px-4 font-mono font-medium">{row.commessa_code}</td>
                  <td className="py-2 px-4 text-muted">{row.model_code || '–'}</td>
                  <td className="py-2 px-4 text-muted whitespace-nowrap">
                    {row.line_entry_ts ? fmtDatetime(row.line_entry_ts) : '–'}
                  </td>
                  {row.cells.map(cell => (
                    <StatusCell
                      key={cell.component_category_id}
                      status={cell.status}
                      plannedTs={cell.planned_ts}
                      currentFase={cell.current_fase}
                    />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Legend */}
      {rows.length > 0 && (
        <div className="mt-4 flex gap-3 text-xs text-muted flex-wrap">
          {Object.entries(STATUS_LABEL).filter(([k]) => k !== 'NA').map(([k, v]) => (
            <span key={k} className={`px-2 py-0.5 rounded ${STATUS_COLORS[k]}`}>{v}</span>
          ))}
        </div>
      )}
    </div>
  );
}
