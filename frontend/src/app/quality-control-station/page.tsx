'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/components/ui/Toast';
import { PageHeader } from '@/components/ui/PageHeader';
import { Button } from '@/components/ui/Button';
import { StatusBadge, type Tone } from '@/components/ui/StatusBadge';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { IknowCalls } from './IknowCalls';
import { StationRules, type Rule } from './StationRules';
import { ToggleCard } from './ToggleCard';
import { Modal } from '@/components/ui/Modal';
import { useConfirmDialog } from '@/components/ui/PromptDialog';

type Job = {
  id: number; commessa: string | null; phase: string; source: string; status: string; attempts: number;
  capture_status: string | null; capture_errors: { camera: string; error: string }[]; error: string | null;
  ia_status: IaStatus | null; ia_origin: 'auto' | 'manual' | null; ia_error: string | null; ia_done_at: string | null; ia_result?: IaResult | null;
  created_by: string | null; seriale: string | null; componente: string | null; versione: string | null; modello: string | null; linea: string | null; created_at: string; finished_at: string | null; station_name: string | null; photos: number;
};
type IaStatus = 'pending' | 'analyzing' | 'done' | 'error';
// Risposta della PC IA (STR-AISystem, docs/VISION.md): una PROPOSTA, mai un dato confermato. Campi facoltativi: si mostra solo ciò che c'è.
type IaResult = {
  modelo_paraurti?: { modelo?: string | null; parte?: string | null; confianza?: number | null; seguro?: boolean | null } | null;
  commessa?: { propuesta?: string | null; confianza?: number | null } | null;
  commessa_indicada_por_vm?: string | null;
  componentes?: unknown[]; versiones?: Record<string, unknown>; checklist?: unknown; estado_validacion?: string | null;
};
type IaConfig = { enabled: boolean; url_configured: boolean; secret_configured: boolean };
type FileRow = { id: number; camera: string; bytes: number };
type Phase = { key: string; label: string; iknow_fase: string | null; active: boolean };
type Iknow = { configured: boolean; updated_at: string | null; last_call_at: string | null };
type Mode = 'off' | 'db' | 'api';
type Feed = { mode: Mode; ignored_api_calls: { count: number; last_at: string | null }; esiti_ok: string[]; enabled_since: string | null; esiti_visti: string[]; last_run: { at: string | null; created: number; error: string | null } };
type Station = { id: number; name: string; phases: string[]; rules: Rule[]; ia_rules: Rule[]; last_seen_at: string | null; revoked_at: string | null; online: boolean };

const STATUS: Record<string, { label: string; tone: Tone }> = {
  pending:   { label: 'In coda',     tone: 'neutral' },
  claimed:   { label: 'In corso',    tone: 'info' },
  captured:  { label: 'Foto pronte', tone: 'success' },
  analyzing: { label: 'In analisi',  tone: 'info' },
  done:      { label: 'Completato',  tone: 'success' },
  failed:    { label: 'Fallito',     tone: 'danger' },
  cancelled: { label: 'Annullato',   tone: 'neutral' },
};

const IA_STATUS: Record<IaStatus, { label: string; tone: Tone }> = {
  pending:   { label: 'IA: in coda',      tone: 'neutral' },
  analyzing: { label: 'IA: in analisi',   tone: 'info' },
  done:      { label: 'IA: analizzato',   tone: 'success' },
  error:     { label: 'IA: errore',       tone: 'danger' },
};
const pct = (n: number | null | undefined) => (typeof n === 'number' ? `${Math.round(n * 100)}%` : '—');

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:${window.location.protocol === 'https:' ? 3444 : 3001}`
  : '';

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');

export default function QualityControlStationPage() {
  const { canManage } = useAuth();
  const manage = canManage('photo_station');
  const toast = useToast();
  const { confirm, dialog } = useConfirmDialog();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [unrouted, setUnrouted] = useState(0);
  const [stations, setStations] = useState<Station[]>([]);
  const [phases, setPhases] = useState<Phase[]>([]);
  const [phase, setPhase] = useState('');
  const [newPhase, setNewPhase] = useState({ key: '', label: '', iknow_fase: '' });
  const [iknow, setIknow] = useState<Iknow | null>(null);
  const [feed, setFeed] = useState<Feed | null>(null);
  const [iaCfg, setIaCfg] = useState<IaConfig | null>(null);
  const [iknowToken, setIknowToken] = useState('');
  const [esitiOk, setEsitiOk] = useState<string[] | null>(null);
  const [stationPhases, setStationPhases] = useState<string[]>([]);
  const [commessa, setCommessa] = useState('');
  const [stationName, setStationName] = useState('');
  const [newToken, setNewToken] = useState<string | null>(null);
  const [open, setOpen] = useState<{ job: Job; files: FileRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ordiniAperti, setOrdiniAperti] = useState(false);

  const load = useCallback(async () => {
    try {
      const [j, s, f, ik, fd, ic] = await Promise.all([
        api.get<{ jobs: Job[]; pending_count: number; unrouted_count?: number }>('/api/quality-control-station/jobs?limit=50'),
        api.get<{ stations: Station[] }>('/api/quality-control-station/stations'),
        api.get<{ phases: Phase[] }>('/api/quality-control-station/phases'),
        api.get<Iknow>('/api/quality-control-station/iknow'),
        api.get<Feed>('/api/quality-control-station/feed'),
        api.get<IaConfig>('/api/quality-control-station/ia-config'),
      ]);
      setIknow(ik); setFeed(fd); setIaCfg(ic);
      setJobs(j.jobs); setPendingCount(j.pending_count ?? 0); setUnrouted(j.unrouted_count ?? 0); setStations(s.stations); setPhases(f.phases);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Errore di caricamento'); }
  }, [toast]);

  useEffect(() => {
    load();
    const t = setInterval(load, 3000);   // l'elenco si aggiorna da solo mentre la stazione lavora
    return () => clearInterval(t);
  }, [load]);

  async function act(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); await load(); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Errore'); }
    finally { setBusy(false); }
  }

  const createJob = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commessa.trim() || !activePhase) return;
    act(async () => { await api.post('/api/quality-control-station/jobs', { commessa, phase: activePhase }); setCommessa(''); }, 'Ordine creato');
  };
  const activePhases = phases.filter(f => f.active);
  const activePhase = phase || activePhases[0]?.key || '';
  const phaseLabel = (k: string) => phases.find(f => f.key === k)?.label ?? k;
  const createPhase = (e: React.FormEvent) => {
    e.preventDefault();
    act(async () => { await api.post('/api/quality-control-station/phases', { ...newPhase, iknow_fase: newPhase.iknow_fase.trim() || undefined }); setNewPhase({ key: '', label: '', iknow_fase: '' }); }, 'Fase creata');
  };
  const togglePhase = (st: Station, key: string) => act(() => api.put(`/api/quality-control-station/stations/${st.id}/phases`, {
    phases: st.phases.includes(key) ? st.phases.filter(k => k !== key) : [...st.phases, key],
  }));
  const createStation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stationName.trim()) return;
    act(async () => {
      const r = await api.post<{ token: string }>('/api/quality-control-station/stations', { name: stationName, phases: stationPhases });
      setNewToken(r.token); setStationName(''); setStationPhases([]);
    });
  };
  const show = (job: Job) => act(async () => {
    const r = await api.get<{ job: Job; files: FileRow[] }>(`/api/quality-control-station/jobs/${job.id}`);
    setOpen(r);
  });

  return (
    <div>
      <PageHeader
        title="Quality Control Station"
        description="Ordini di foto per la PC Camere. Ora si creano a mano; la chiamata iKnow userà la stessa coda."
        badge={stations.some(s => s.online) ? <StatusBadge tone="success">Stazione collegata</StatusBadge> : <StatusBadge tone="warning">Nessuna stazione collegata</StatusBadge>}
      />

      {manage && (
        <form onSubmit={createJob} className="card mb-6 flex flex-wrap items-end gap-3 p-5">
          <div className="min-w-[16rem] flex-1">
            <label className="label" htmlFor="commessa">Commessa</label>
            <input id="commessa" className="input w-full" value={commessa} maxLength={64} autoComplete="off"
                   onChange={e => setCommessa(e.target.value)} placeholder="es. 123456" />
          </div>
          <div>
            <label className="label" htmlFor="fase">Fase</label>
            <select id="fase" className="input" value={activePhase} onChange={e => setPhase(e.target.value)}>
              {activePhases.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
            </select>
          </div>
          <Button variant="primary" type="submit" disabled={busy || !commessa.trim() || !activePhase}>Scatta foto</Button>
        </form>
      )}

      {unrouted > 0 && (
        <div className="mb-3 rounded-ctl bg-warning-soft px-4 py-3 text-sm text-warning" role="alert">
          {unrouted} {unrouted === 1 ? 'ordine in coda non è accettato' : 'ordini in coda non sono accettati'} da nessuna stazione: i filtri delle stazioni
          li escludono tutti (o la stazione è revocata). Restano fermi finché non cambi un filtro in «Stazioni».
        </div>
      )}

      {manage && pendingCount > 0 && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-ctl bg-warning-soft px-4 py-3 text-sm">
          <span className="text-warning">
            {pendingCount} {pendingCount === 1 ? 'ordine in coda' : 'ordini in coda'}: la stazione li farà appena si collega.
          </span>
          <Button variant="danger" disabled={busy}
                  onClick={async () => {
                    if (!(await confirm({ title: `Annullare tutti i ${pendingCount} ordini in coda?`, message: 'La stazione non li farà. Quelli già presi dalla stazione e quelli finiti non cambiano; gli annullati si possono rilanciare con «Riprova».', confirmLabel: 'Annulla gli ordini', cancelLabel: 'Indietro', danger: true }))) return;
                    act(async () => {
                      const r = await api.post<{ cancelled: number }>('/api/quality-control-station/jobs/cancel-pending', {});
                      toast.success(`${r.cancelled} ordini annullati`);
                    });
                  }}>
            Annulla tutti i pendenti ({pendingCount})
          </Button>
        </div>
      )}

      <div className="card mb-6">
        <div className="flex items-center justify-between gap-2 p-4">
          <h3 id="ordini-title" className="font-medium text-ink-900">Ordini{jobs ? ` (${jobs.length})` : ''}</h3>
          <ToggleCard open={ordiniAperti} onToggle={() => setOrdiniAperti(o => !o)} label="gli ordini" controls="ordini-body" />
        </div>
        {ordiniAperti && <div id="ordini-body" className="overflow-x-auto">
        {jobs === null ? <SkeletonTable rows={5} cols={7} /> : jobs.length === 0 ? (
          <EmptyState title="Nessun ordine" hint="Inserisci una commessa: la PC Camere la prende e scatta le foto." />
        ) : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted">
              <th className="px-4 py-3">#</th><th className="px-4 py-3">Commessa</th><th className="px-4 py-3">Fase</th><th className="px-4 py-3">Stato</th>
              <th className="px-4 py-3">Foto</th><th className="px-4 py-3">Stazione</th><th className="px-4 py-3">Creato</th><th className="px-4 py-3" />
            </tr></thead>
            <tbody>
              {jobs.map(j => {
                const st = STATUS[j.status] ?? { label: j.status, tone: 'neutral' as Tone };
                return (
                  <tr key={j.id} className="border-t border-line align-top">
                    <td className="px-4 py-3 tabular-nums text-muted">{j.id}</td>
                    <td className="px-4 py-3 font-medium text-ink-900">
                      {j.commessa ?? <span className="text-muted">senza commessa</span>}
                      {(j.modello || j.linea) && <div className="text-xs font-normal text-muted">{[j.modello, j.linea].filter(Boolean).join(' · ')}</div>}
                      {j.seriale && <div className="text-xs font-normal text-muted">{j.seriale} · {j.componente} {j.versione}</div>}
                    </td>
                    <td className="px-4 py-3 text-muted">{phaseLabel(j.phase)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge tone={j.capture_status === 'partial' && j.status === 'captured' ? 'warning' : st.tone}>
                        {j.capture_status === 'partial' && j.status === 'captured' ? 'Parziale' : st.label}
                      </StatusBadge>
                      {j.ia_status && (
                        <div className="mt-1">
                          <StatusBadge tone={IA_STATUS[j.ia_status].tone}>{IA_STATUS[j.ia_status].label}</StatusBadge>
                          {j.ia_origin === 'manual' && <span className="ml-1 text-xs text-muted">a mano</span>}
                          {j.ia_error && <div className={`mt-1 max-w-xs text-xs ${j.ia_status === 'error' ? 'text-danger' : 'text-warning'}`}>{j.ia_error}</div>}
                        </div>
                      )}
                      {(j.error || j.capture_errors.length > 0) && (
                        <div className="mt-1 max-w-xs text-xs text-danger">
                          {j.error ?? j.capture_errors.map(e => `${e.camera}: ${e.error}`).join('; ')}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{j.photos}</td>
                    <td className="px-4 py-3 text-muted">{j.station_name ?? '—'}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-muted">{fmt(j.created_at)}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {j.photos > 0 && <Button variant="ghost" onClick={() => show(j)}>Vedi foto</Button>}
                      {manage && iaCfg?.enabled && j.status === 'captured' && j.photos > 0 && j.ia_status !== 'pending' && j.ia_status !== 'analyzing' &&
                        <Button variant="ghost" disabled={busy} onClick={() => act(() => api.post(`/api/quality-control-station/jobs/${j.id}/send-ia`), 'Foto mandate all\u2019IA')}>
                          {j.ia_status ? 'Rimanda all\u2019IA' : 'Manda all\u2019IA'}
                        </Button>}
                      {manage && (j.status === 'pending' || j.status === 'claimed') &&
                        <Button variant="ghost" disabled={busy} onClick={() => act(() => api.post(`/api/quality-control-station/jobs/${j.id}/cancel`))}>Annulla</Button>}
                      {manage && (j.status === 'failed' || j.status === 'cancelled') &&
                        <Button variant="ghost" disabled={busy} onClick={() => act(() => api.post(`/api/quality-control-station/jobs/${j.id}/retry`), 'Ordine rimesso in coda')}>Riprova</Button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        </div>}
      </div>

      <h2 className="mb-3 text-lg font-semibold text-ink-900">Collegamento iKnow</h2>
      <div className="card mb-4 p-5">
        <span className="label">Da dove arrivano gli ordini di iKnow (una sola origine alla volta)</span>
        <div className="mt-1 flex flex-wrap gap-2" role="radiogroup" aria-label="Origine degli ordini">
          {([['off', 'Spento'], ['db', 'Database (copia)'], ['api', 'Chiamata API']] as [Mode, string][]).map(([m, label]) => {
            const needsEsiti = m === 'db' && (esitiOk ?? feed?.esiti_ok ?? []).length === 0;
            const needsToken = m === 'api' && !iknow?.configured;
            return (
              <button key={m} type="button" role="radio" aria-checked={feed?.mode === m}
                      disabled={!manage || busy || !feed || needsEsiti || needsToken}
                      title={needsEsiti ? 'Scegli prima gli esiti che valgono come accettata' : needsToken ? 'Salva prima il token di iKnow' : undefined}
                      onClick={() => feed?.mode !== m && act(async () => { await api.put('/api/quality-control-station/feed', { mode: m, esiti_ok: esitiOk ?? feed?.esiti_ok ?? [] }); setEsitiOk(null); }, m === 'off' ? 'Origine spenta' : `Origine: ${label}`)}
                      className={`rounded-ctl px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50 ${feed?.mode === m ? 'bg-ink-900 text-white' : 'bg-stone-100 text-ink-800 hover:bg-stone-200'}`}>
                {label}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-muted">
          Gli ordini manuali da questa pagina funzionano sempre. Con «Database» si usa la copia locale (provvisorio); con «Chiamata API» solo la chiamata di iKnow, e la copia si ferma.
        </p>
        {feed && feed.mode !== 'api' && feed.ignored_api_calls.count > 0 && (
          <p className="mt-2 text-sm text-warning">
            iKnow ha chiamato {feed.ignored_api_calls.count} volte ({fmt(feed.ignored_api_calls.last_at)}) ma l&apos;origine non è «Chiamata API»: ignorate.
          </p>
        )}
      </div>
      <div className="mb-6 grid gap-4 md:grid-cols-2">
        <div className="card p-5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-medium text-ink-900">Chiamata API</h3>
            <StatusBadge tone={feed?.mode === 'api' ? 'success' : iknow?.configured ? 'neutral' : 'warning'}>{feed?.mode === 'api' ? 'Origine attiva' : iknow?.configured ? 'Token impostato · non in uso' : 'Token mancante'}</StatusBadge>
          </div>
          <p className="text-sm text-muted">iKnow chiama <code className="break-all">POST {typeof window !== 'undefined' ? window.location.origin : ''}/api/delibere/accettate</code> con <code>Authorization: Bearer &lt;token&gt;</code>.</p>
          <p className="mt-1 text-xs text-muted">Ultima chiamata: {fmt(iknow?.last_call_at ?? null)}</p>
          {manage && (
            <form className="mt-3 flex items-end gap-2" onSubmit={e => { e.preventDefault(); act(async () => { await api.put('/api/quality-control-station/iknow-token', { token: iknowToken }); setIknowToken(''); }, 'Token salvato'); }}>
              <div className="flex-1">
                <label className="label" htmlFor="ikt">{iknow?.configured ? 'Nuovo token' : 'Token ricevuto da iKnow'}</label>
                <input id="ikt" type="password" autoComplete="off" className="input w-full" value={iknowToken} onChange={e => setIknowToken(e.target.value)} />
              </div>
              <Button type="submit" disabled={busy || iknowToken.length < 16}>Salva</Button>
            </form>
          )}
        </div>
        <div className="card p-5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-medium text-ink-900">Copia del database di iKnow</h3>
            <StatusBadge tone={feed?.mode === 'db' ? 'success' : 'neutral'}>{feed?.mode === 'db' ? 'Origine attiva' : 'Non in uso'}</StatusBadge>
          </div>
          <p className="text-sm text-muted">Provvisorio: legge la copia locale e crea un ordine per ogni delibera accettata delle fasi qui sotto. Non guarda mai prima del momento in cui la accendi.</p>
          <div className="mt-3">
            <span className="label">Esiti che valgono come «accettata»</span>
            <div className="flex flex-wrap gap-3 py-1 text-sm">
              {(feed?.esiti_visti ?? []).map(x => {
                const sel = esitiOk ?? feed?.esiti_ok ?? [];
                return (
                  <label key={x} className="inline-flex items-center gap-1.5">
                    <input type="checkbox" disabled={!manage} checked={sel.includes(x)} onChange={e => setEsitiOk(e.target.checked ? [...sel, x] : sel.filter(k => k !== x))} />
                    {x}
                  </label>
                );
              })}
              {(feed?.esiti_visti ?? []).length === 0 && <span className="text-muted">Nessun esito visto negli ultimi 7 giorni per le fasi configurate.</span>}
            </div>
          </div>
          <p className="mt-1 text-xs text-muted">
            {feed?.enabled_since ? `Attiva da ${fmt(feed.enabled_since)}. ` : ''}
            {feed?.last_run?.at ? `Ultimo controllo ${fmt(feed.last_run.at)}${feed.last_run.error ? ` — errore: ${feed.last_run.error}` : ''}.` : ''}
          </p>
          {manage && feed?.mode === 'db' && esitiOk && (
            <div className="mt-3">
              <Button disabled={busy} onClick={() => act(async () => { await api.put('/api/quality-control-station/feed', { mode: 'db', esiti_ok: esitiOk }); setEsitiOk(null); }, 'Esiti salvati')}>Salva esiti</Button>
            </div>
          )}
        </div>
      </div>

      <IknowCalls />

      <h2 className="mb-3 text-lg font-semibold text-ink-900">Invio all&apos;IA</h2>
      <div className="card mb-6 p-5">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="font-medium text-ink-900">Foto verso la PC IA</h3>
          <StatusBadge tone={iaCfg?.enabled ? 'success' : 'neutral'}>{iaCfg?.enabled ? 'Acceso' : 'Spento'}</StatusBadge>
        </div>
        <p className="text-sm text-muted">
          Scattate le foto, la VM le manda alla PC IA se i filtri «Verso l&apos;IA» della stazione lo dicono, oppure col pulsante «Manda all&apos;IA» di un ordine.
          Il risultato è una proposta dell&apos;IA: si mostra, non decide niente. Con l&apos;interruttore spento nessuna foto esce dalla VM.
        </p>
        {iaCfg && !iaCfg.url_configured && <p className="mt-2 text-sm text-warning">Manca l&apos;indirizzo della PC IA (lo stesso della pagina Ferrari → IA).</p>}
        {iaCfg && !iaCfg.secret_configured && <p className="mt-2 text-sm text-warning">Manca il segreto condiviso con la PC IA (<code>IA_VM_SECRET</code> nel .env del server).</p>}
        {manage && iaCfg && (
          <div className="mt-3">
            <Button variant={iaCfg.enabled ? 'ghost' : 'primary'} disabled={busy || (!iaCfg.enabled && !(iaCfg.url_configured && iaCfg.secret_configured))}
                    onClick={() => act(() => api.put('/api/quality-control-station/ia-config', { enabled: !iaCfg.enabled }), iaCfg.enabled ? 'Invio all\u2019IA spento' : 'Invio all\u2019IA acceso')}>
              {iaCfg.enabled ? 'Spegni invio all\u2019IA' : 'Accendi invio all\u2019IA'}
            </Button>
          </div>
        )}
      </div>

      <h2 className="mb-3 text-lg font-semibold text-ink-900">Stazioni</h2>
      <div className="card p-5">
        {newToken && (
          <div className="mb-4 rounded-ctl bg-warning-soft p-4 text-sm">
            <p className="font-medium text-warning">Copia il token adesso: non si potrà rivedere.</p>
            <code className="mt-2 block break-all rounded-ctl bg-white p-2 text-xs text-ink-900">{newToken}</code>
            <p className="mt-2 text-muted">Va in <code>vm_token</code> nelle impostazioni di Quality Control Station.</p>
            <Button className="mt-2" onClick={() => setNewToken(null)}>Fatto</Button>
          </div>
        )}
        <ul className="divide-y divide-line">
          {stations.map(s => (
            <li key={s.id} className="py-2 text-sm">
             <div className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="font-medium text-ink-900">{s.name}</span>
                <span className="mt-1 flex flex-wrap gap-1.5">
                  {phases.map(f => (
                    <button key={f.key} type="button" disabled={!manage || busy || !!s.revoked_at} onClick={() => togglePhase(s, f.key)}
                            className={`rounded-full px-2 py-0.5 text-xs ${s.phases.includes(f.key) ? 'bg-accent-soft text-accent-ink' : 'bg-stone-100 text-muted line-through'}`}>
                      {f.label}
                    </button>
                  ))}
                  {s.phases.length === 0 && <span className="text-xs text-warning">Nessuna fase: non riceve ordini</span>}
                </span>
              </span>
              <span className="flex items-center gap-3">
                <span className="text-muted">ultimo contatto {fmt(s.last_seen_at)}</span>
                {s.revoked_at ? <StatusBadge tone="neutral">Revocata</StatusBadge>
                  : <StatusBadge tone={s.online ? 'success' : 'warning'}>{s.online ? 'Online' : 'Offline'}</StatusBadge>}
                {manage && !s.revoked_at &&
                  <Button variant="ghost" disabled={busy} onClick={async () => { if (await confirm({ title: `Revocare la stazione "${s.name}"?`, message: 'Smette di funzionare subito.', confirmLabel: 'Revoca', danger: true })) act(() => api.post(`/api/quality-control-station/stations/${s.id}/revoke`)); }}>Revoca</Button>}
              </span>
             </div>
             {!s.revoked_at && <StationRules stationId={s.id} rules={s.rules ?? []} canEdit={manage && !busy} onSaved={load} />}
             {!s.revoked_at && <StationRules kind="ia" stationId={s.id} rules={s.ia_rules ?? []} canEdit={manage && !busy} onSaved={load} />}
            </li>
          ))}
          {stations.length === 0 && <li className="py-2 text-sm text-muted">Nessuna stazione. Creane una per ottenere il token.</li>}
        </ul>
        {manage && (
          <form onSubmit={createStation} className="mt-4 flex flex-wrap items-end gap-3">
            <div className="min-w-[14rem]">
              <label className="label" htmlFor="stname">Nuova stazione</label>
              <input id="stname" className="input w-full" value={stationName} maxLength={60} onChange={e => setStationName(e.target.value)} placeholder="es. PC Camere" />
            </div>
            <div>
              <span className="label">Fasi servite</span>
              <div className="flex flex-wrap gap-3 py-2 text-sm">
                {phases.map(f => (
                  <label key={f.key} className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={stationPhases.includes(f.key)}
                           onChange={e => setStationPhases(e.target.checked ? [...stationPhases, f.key] : stationPhases.filter(k => k !== f.key))} />
                    {f.label}
                  </label>
                ))}
              </div>
            </div>
            <Button type="submit" disabled={busy || !stationName.trim()}>Crea e mostra token</Button>
          </form>
        )}
      </div>

      <h2 className="mb-3 mt-6 text-lg font-semibold text-ink-900">Fasi</h2>
      <div className="card p-5">
        <ul className="divide-y divide-line">
          {phases.map(f => (
            <li key={f.key} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span><span className="font-medium text-ink-900">{f.label}</span> <code className="text-xs text-muted">{f.key}</code>{f.iknow_fase && <span className="ml-2 text-xs text-muted">iKnow: {f.iknow_fase}</span>}</span>
              <span className="flex items-center gap-3">
                <StatusBadge tone={f.active ? 'success' : 'neutral'}>{f.active ? 'Attiva' : 'Disattivata'}</StatusBadge>
                {manage && <Button variant="ghost" disabled={busy} onClick={() => act(() => api.put(`/api/quality-control-station/phases/${f.key}`, { active: !f.active }))}>{f.active ? 'Disattiva' : 'Attiva'}</Button>}
              </span>
            </li>
          ))}
          {phases.length === 0 && <li className="py-2 text-sm text-muted">Nessuna fase. Creane una con il nome che arriva da iKnow.</li>}
        </ul>
        {manage && (
          <form onSubmit={createPhase} className="mt-4 flex flex-wrap items-end gap-3">
            <div className="min-w-[14rem]">
              <label className="label" htmlFor="fkey">Codice (come da iKnow)</label>
              <input id="fkey" className="input w-full" value={newPhase.key} maxLength={40} onChange={e => setNewPhase({ ...newPhase, key: e.target.value })} placeholder="delibera_finale" />
            </div>
            <div className="min-w-[14rem]">
              <label className="label" htmlFor="flabel">Nome</label>
              <input id="flabel" className="input w-full" value={newPhase.label} maxLength={80} onChange={e => setNewPhase({ ...newPhase, label: e.target.value })} placeholder="Delibera finale" />
            </div>
            <div className="min-w-[14rem]">
              <label className="label" htmlFor="fik">Nome in iKnow (se diverso)</label>
              <input id="fik" className="input w-full" value={newPhase.iknow_fase} maxLength={80} onChange={e => setNewPhase({ ...newPhase, iknow_fase: e.target.value })} placeholder="DELIBERA FINALE PROX" />
            </div>
            <Button type="submit" disabled={busy || !newPhase.key.trim() || !newPhase.label.trim()}>Crea fase</Button>
          </form>
        )}
      </div>

      {open && (
        <Modal onClose={() => setOpen(null)} className="max-w-4xl">
          <div className="max-h-[90vh] overflow-auto rounded-card bg-white p-5 shadow-float">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold text-ink-900">{open.job.commessa ? `Commessa ${open.job.commessa}` : `Seriale ${open.job.seriale ?? open.job.id}`}</h2>
              <Button variant="ghost" onClick={() => setOpen(null)}>Chiudi</Button>
            </div>
            {open.job.ia_status && <IaBlock job={open.job} />}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              {open.files.map(f => (
                <figure key={f.id}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`${BACKEND}/api/quality-control-station/jobs/${open.job.id}/files/${f.id}`} alt={f.camera} className="w-full rounded-ctl bg-stone-100" />
                  <figcaption className="mt-1 text-xs text-muted">{f.camera} · {(f.bytes / 1e6).toFixed(1)} MB</figcaption>
                </figure>
              ))}
            </div>
          </div>
        </Modal>
      )}
      {dialog}
    </div>
  );
}

/** Risultato dell'IA per un ordine: sempre etichettato come proposta da confermare. */
function IaBlock({ job }: { job: Job }) {
  const st = IA_STATUS[job.ia_status!];
  const r = job.ia_result;
  const m = r?.modelo_paraurti;
  const cm = r?.commessa;
  return (
    <div className="mb-4 rounded-ctl border border-line p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
        <span className="text-xs text-muted">Proposta dell&apos;IA: da controllare, non è un dato confermato.</span>
      </div>
      {job.ia_error && <p className={`mt-2 text-xs ${job.ia_status === 'error' ? 'text-danger' : 'text-warning'}`}>{job.ia_error}</p>}
      {job.ia_status === 'done' && r && (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted">Modello</dt>
          <dd className="text-ink-900">{m?.modelo ?? '—'}{m?.parte ? ` · ${m.parte}` : ''}{m ? ` (affidabilità ${pct(m.confianza)}${m.seguro === false ? ', incerto' : ''})` : ''}</dd>
          <dt className="text-muted">Commessa letta</dt>
          <dd className="text-ink-900">{cm?.propuesta ?? '—'}{cm ? ` (${pct(cm.confianza)})` : ''}{job.commessa && cm?.propuesta && cm.propuesta !== job.commessa ? <span className="ml-1 text-warning">≠ ordine {job.commessa}</span> : null}</dd>
          <dt className="text-muted">Componenti</dt>
          <dd className="text-ink-900">{Array.isArray(r.componentes) ? r.componentes.length : 0} trovati</dd>
        </dl>
      )}
      {job.ia_status === 'done' && r && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-accent-ink">Dettagli completi (tecnico)</summary>
          <pre className="mt-1 max-h-64 overflow-auto rounded-ctl bg-stone-100 p-2 text-xs">{JSON.stringify(r, null, 2)}</pre>
        </details>
      )}
    </div>
  );
}
