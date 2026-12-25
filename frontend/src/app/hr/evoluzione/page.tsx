'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, AreaChart, Area,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from 'recharts';
import type { HrEvolutionPoint } from '@/types';
import { PageHeader } from '@/components/ui/PageHeader';
import { SkeletonTable } from '@/components/ui/Skeleton';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

const PALETTE = ['#C896E4', '#8FB4EC', '#F2C879', '#8ED1B2', '#F2A6C8', '#8FD3E0', '#F5B58A', '#A7A9EA', '#BCDC84', '#EE9B98'];
type Period = '6' | '12' | '60' | '120' | 'all' | 'custom';
const PERIOD_OPTIONS: { key: Period; label: string }[] = [
  { key: '6', label: '6 mesi' }, { key: '12', label: '12 mesi' }, { key: '60', label: '5 anni' },
  { key: '120', label: '10 anni' }, { key: 'all', label: 'Tutto' }, { key: 'custom', label: 'Personalizzato' },
];

interface DeptEvolutionRow { month: string; funzione_name: string; count: number; }

function fmtMonth(m: string): string {
  return new Date(`${m.slice(0, 10)}T12:00:00Z`).toLocaleDateString('it-IT', { month: 'short', year: '2-digit' });
}

// Tooltip compatto per il grafico a aree con molte funzioni: solo i valori > 0, dal più grande,
// massimo 8 righe. Il tooltip standard elenca tutte le serie, sborda dalla pagina e fa comparire
// e sparire la barra di scorrimento (la pagina «trema» passando il mouse sul grafico).
function StackTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const rows = payload.filter((p: any) => p.value > 0).sort((a: any, b: any) => b.value - a.value);
  const total = rows.reduce((s: number, r: any) => s + r.value, 0);
  const shown = rows.slice(0, 8);
  const rest = rows.slice(8).reduce((s: number, r: any) => s + r.value, 0);
  return (
    <div className="bg-white border border-line rounded-ctl shadow-md px-3 py-2 text-xs w-56">
      <p className="font-medium text-ink-800 mb-1">{label} <span className="text-muted font-normal">· totale {total}</span></p>
      {shown.map((r: any) => (
        <div key={r.dataKey} className="flex items-center gap-2 py-0.5">
          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: r.color }} />
          <span className="truncate flex-1 text-muted">{r.name}</span>
          <span className="tabular-nums text-ink-800">{r.value}</span>
        </div>
      ))}
      {rest > 0 && <p className="text-muted mt-1">altre {rows.length - 8} funzioni · {rest}</p>}
    </div>
  );
}

export default function EvoluzioneAziendalePage() {
  const [period, setPeriod] = useState<Period>('12');
  // Periodo personalizzato: date scelte dall'utente (il calcolo lato server è mensile)
  const custom = period === 'custom';
  const todayIso = new Date().toISOString().slice(0, 10);
  const yearAgoIso = new Date(new Date().getFullYear() - 1, new Date().getMonth(), 1).toISOString().slice(0, 10);
  const [from, setFrom] = useState(yearAgoIso);
  const [to, setTo] = useState(todayIso);
  const [data, setData] = useState<HrEvolutionPoint[]>([]);
  const [deptData, setDeptData] = useState<DeptEvolutionRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (query: string) => {
    setLoading(true);
    try {
      const [res, deptRes] = await Promise.all([
        fetch(`${BACKEND}/api/hr/analytics/evolution?${query}`, { credentials: 'include' }),
        fetch(`${BACKEND}/api/hr/analytics/evolution/departments?${query}`, { credentials: 'include' }),
      ]);
      if (res.ok) setData(await res.json());
      if (deptRes.ok) setDeptData(await deptRes.json());
    } catch {
      // Server non raggiungibile (es. in riavvio): si mantengono i dati mostrati, si riprova cambiando periodo
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (period === 'custom') { if (from && to) load(`from=${from}&to=${to}`); }
    else if (period === 'all') load('all=1');
    else load(`months=${period}`);
  }, [load, period, from, to]);

  const chartData = useMemo(() => data.map(d => ({
    month: fmtMonth(d.month),
    'Totale dipendenti': d.total_employees,
    'Assunzioni': d.hires,
    'Cessazioni': -d.terminations,
    'Età media': d.avg_age,
    'Anzianità media': d.avg_seniority_years,
  })), [data]);

  const deptNames = useMemo(() => Array.from(new Set(deptData.map(r => r.funzione_name))).sort(), [deptData]);
  const deptChartData = useMemo(() => {
    const byMonth = new Map<string, Record<string, number | string>>();
    for (const row of deptData) {
      if (!byMonth.has(row.month)) byMonth.set(row.month, { month: fmtMonth(row.month) });
      byMonth.get(row.month)![row.funzione_name] = row.count;
    }
    return Array.from(byMonth.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
  }, [deptData]);

  const first = data[0];
  const last = data[data.length - 1];
  const netChange = first && last ? last.total_employees - first.total_employees : null;

  return (
    <div className="space-y-4">
      <PageHeader
        back={{ label: 'Risorse Umane', href: '/hr' }}
        title="Evoluzione Aziendale"
        description="Com&apos;è cambiata l&apos;azienda nel tempo"
        actions={<>
          <span className="text-xs text-muted">Periodo:</span>
          {PERIOD_OPTIONS.map(o => (
            <button key={o.key} onClick={() => setPeriod(o.key)}
              className={`px-2.5 py-1 text-xs rounded-ctl font-medium transition-colors ${period === o.key ? 'bg-ink-800 text-white' : 'bg-stone-100 text-muted hover:bg-stone-200'}`}
            >{o.label}</button>
          ))}
          {custom && (
            <>
              <label className="text-xs text-muted">Dal</label>
              <input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} className="input text-sm w-auto py-1" />
              <label className="text-xs text-muted">Al</label>
              <input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} className="input text-sm w-auto py-1" />
            </>
          )}
        </>}
      />

      {loading && data.length === 0 ? (
        <SkeletonTable rows={8} cols={6} />
      ) : (
        <>
          {netChange != null && (
            <div>
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                <div className="card p-3">
                  <p className="text-[10px] font-medium text-muted uppercase tracking-wide">Organico {custom ? 'a fine periodo' : 'oggi'}</p>
                  <p className="text-2xl font-semibold leading-none mt-1.5 text-ink-900">{last?.total_employees ?? '—'}</p>
                </div>
                <div className="card p-3">
                  <p className="text-[10px] font-medium text-muted uppercase tracking-wide">Variazione nel periodo</p>
                  <p className={`text-2xl font-semibold leading-none mt-1.5 ${netChange > 0 ? 'text-success' : netChange < 0 ? 'text-danger' : 'text-ink-900'}`}>
                    {netChange > 0 ? '+' : ''}{netChange}
                  </p>
                </div>
                <div className="card p-3">
                  <p className="text-[10px] font-medium text-muted uppercase tracking-wide">Anzianità media {custom ? 'a fine periodo' : 'oggi'}</p>
                  <p className="text-2xl font-semibold leading-none mt-1.5 text-ink-900">{last?.avg_seniority_years ?? '—'}</p>
                </div>
              </div>
            </div>
          )}

          <div className="card">
            <p className="text-base font-medium text-ink-800 mb-1">Organico nel tempo</p>
            <p className="text-xs text-muted mb-2">Numero totale di dipendenti attivi, mese per mese.</p>
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={chartData} margin={{ top: 8, right: 16, bottom: 0, left: -16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis dataKey="month" minTickGap={24} tick={{ fontSize: 12, fill: '#374151' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#374151' }} />
                <Tooltip />
                <Line type="monotone" dataKey="Totale dipendenti" stroke="#C896E4" strokeWidth={2.5} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="card">
              <p className="text-base font-medium text-ink-800 mb-1">Assunzioni e cessazioni</p>
              <p className="text-xs text-muted mb-2">Movimenti mensili di personale.</p>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={chartData} margin={{ top: 8, right: 16, bottom: 0, left: -16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="month" minTickGap={24} tick={{ fontSize: 11, fill: '#374151' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#374151' }} />
                  <Tooltip />
                  <Bar dataKey="Assunzioni" fill="#8ED1B2" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Cessazioni" fill="#EE9B98" radius={[0, 0, 3, 3]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="card">
              <p className="text-base font-medium text-ink-800 mb-1">Età e anzianità medie</p>
              <p className="text-xs text-muted mb-2">Evoluzione della composizione anagrafica dell&apos;organico.</p>
              <ResponsiveContainer width="100%" height={220}>
                <LineChart data={chartData} margin={{ top: 8, right: 16, bottom: 0, left: -16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="month" minTickGap={24} tick={{ fontSize: 11, fill: '#374151' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#374151' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey="Età media" stroke="#F2C879" strokeWidth={2} dot={false} isAnimationActive={false} />
                  <Line type="monotone" dataKey="Anzianità media" stroke="#8FB4EC" strokeWidth={2} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="card">
            <p className="text-base font-medium text-ink-800 mb-1">Struttura organizzativa nel tempo</p>
            <p className="text-xs text-muted mb-2">Come si è evoluta la distribuzione dell&apos;organico tra le funzioni aziendali.</p>
            {deptChartData.length === 0 ? (
              <p className="text-sm text-muted text-center py-12">Nessun dato disponibile</p>
            ) : (
              <ResponsiveContainer width="100%" height={280}>
                <AreaChart data={deptChartData} margin={{ top: 8, right: 16, bottom: 0, left: -16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="month" minTickGap={24} tick={{ fontSize: 11, fill: '#374151' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#374151' }} />
                  <Tooltip content={<StackTooltip />} wrapperStyle={{ pointerEvents: 'none', zIndex: 20 }} isAnimationActive={false} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {deptNames.map((name, i) => (
                    <Area key={name} type="monotone" dataKey={name} stackId="1" stroke={PALETTE[i % PALETTE.length]} fill={PALETTE[i % PALETTE.length]} fillOpacity={0.6} isAnimationActive={false} />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </>
      )}
    </div>
  );
}
