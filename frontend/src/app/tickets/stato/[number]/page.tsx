'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { TicketStatus, TicketPriority } from '../../shared';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

const ACTION_LABELS: Record<string, string> = {
  creato:            'Ticket creato',
  assegnato:         'Assegnato',
  stato_cambiato:    'Stato aggiornato',
  priorita_cambiata: 'Priorità aggiornata',
  commentato:        'Commento',
  risolto:           'Risolto',
  chiuso:            'Chiuso',
  riaperto:          'Riaperto',
  allegato_aggiunto: 'Allegato aggiunto',
  approvato:         'Approvato',
  categoria_cambiata: 'Categoria aggiornata',
};

type Ticket = {
  id: number;
  ticket_number: string;
  title: string;
  description: string;
  caller_name: string;
  caller_email: string | null;
  department_name: string | null;
  category: string | null;
  subcategory: string | null;
  blocca_lavoro: boolean;
  status: string;
  priority: string;
  assigned_to_name: string | null;
  resolution_note: string | null;
  reopen_count: number;
  created_at: string;
  sla_response_due: string | null;
  sla_resolution_due: string | null;
};
type HistoryEntry = {
  action: string;
  changed_by_name: string | null;
  old_value: string | null;
  new_value: string | null;
  note: string | null;
  created_at: string;
};

type PublicProject = {
  name: string; status: string; due_date: string | null; progress_pct: number;
  news: { body: string; created_at: string }[];
};

function fmt(iso: string) {
  return new Date(iso).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function TicketStatoPage() {
  const { number } = useParams<{ number: string }>();
  const [ticket,  setTicket]  = useState<Ticket | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [project, setProject] = useState<PublicProject | null>(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState<'' | 'notfound' | 'load'>('');

  const load = useCallback(() => {
    if (!number) return;
    setLoading(true);
    setError('');
    // Pass number without # — backend accepts both forms
    const ticketNum = number.replace(/^#/, '');
    fetch(`${BACKEND}/api/tickets/numero/${ticketNum}`)
      .then(async r => {
        if (!r.ok) { setError(r.status >= 500 || r.status === 429 ? 'load' : 'notfound'); return; }
        const data = await r.json();
        setTicket(data);
        setHistory(data.history ?? []);
        setProject(data.project ?? null);
      })
      .catch(() => setError('load'))
      .finally(() => setLoading(false));
  }, [number]);

  useEffect(() => { load(); }, [load]);

  const back = { label: 'Controlla stato ticket', href: '/tickets/stato' };

  if (loading) return <div className="card"><SkeletonTable /></div>;
  if (error) return (
    <div>
      <PageHeader title="Stato ticket" back={back} />
      <div className="card">
        {error === 'load'
          ? <ErrorState onRetry={load} />
          : <EmptyState title="Ticket non trovato" hint="Controlla il numero e riprova."
              action={<Link href="/tickets/stato" className="btn-secondary">Cerca un altro ticket</Link>} />}
      </div>
    </div>
  );
  if (!ticket) return null;

  return (
    <div>
      <PageHeader
        title={ticket.ticket_number}
        back={back}
        badge={<>
          <TicketStatus status={ticket.status} />
          <TicketPriority priority={ticket.priority} />
          {ticket.blocca_lavoro && <StatusBadge tone="danger">Blocca lavoro</StatusBadge>}
        </>}
        description={<>
          <p className="text-base text-ink-900">{ticket.title}</p>
          <p className="text-xs">Aperto il {fmt(ticket.created_at)} da {ticket.caller_name}</p>
        </>}
      />

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
      <div className="space-y-6">
      {/* Details */}
      <div className="card space-y-3">
        <h2 className="font-semibold text-ink-900">Dettagli</h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          {ticket.department_name && (
            <><dt className="text-muted">Reparto</dt><dd className="text-ink-900">{ticket.department_name}</dd></>
          )}
          {ticket.category && (
            <><dt className="text-muted">Categoria</dt><dd className="text-ink-900">{ticket.category}{ticket.subcategory ? ` / ${ticket.subcategory}` : ''}</dd></>
          )}
          {ticket.assigned_to_name && (
            <><dt className="text-muted">Assegnato a</dt><dd className="text-ink-900">{ticket.assigned_to_name}</dd></>
          )}
          {ticket.sla_resolution_due && (
            <><dt className="text-muted">Scadenza SLA</dt><dd className="text-ink-900">{fmt(ticket.sla_resolution_due)}</dd></>
          )}
        </dl>
        <div className="pt-2 border-t border-stone-100">
          <p className="text-sm text-muted font-medium mb-1">Descrizione</p>
          <p className="text-sm text-ink-900 whitespace-pre-wrap">{ticket.description}</p>
        </div>
        {ticket.resolution_note && (
          <div className="pt-2 border-t border-stone-100">
            <p className="text-sm text-success font-medium mb-1">Nota di risoluzione</p>
            <p className="text-sm text-ink-900 whitespace-pre-wrap">{ticket.resolution_note}</p>
          </div>
        )}
      </div>

      {/* Progetto collegato: solo avanzamento generale e novità segnate come visibili */}
      {project && (
        <div className="card space-y-4">
          <h2 className="font-semibold text-ink-900">Progetto</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Nome</dt><dd className="text-ink-900">{project.name}</dd>
            {project.due_date && (
              <><dt className="text-muted">Scadenza prevista</dt>
              <dd className="text-ink-900">{new Date(`${project.due_date}T12:00:00Z`).toLocaleDateString('it-IT', { dateStyle: 'medium' })}</dd></>
            )}
            <dt className="text-muted">Avanzamento</dt>
            <dd className="flex items-center gap-3">
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-stone-100">
                <span className="block h-full rounded-full bg-accent-ink" style={{ width: `${project.progress_pct}%` }} />
              </span>
              <span className="text-xs tabular-nums text-muted">{project.progress_pct}%</span>
            </dd>
          </dl>
          {project.news.length > 0 && (
            <div>
              <p className="text-sm font-medium text-ink-900 mb-3">Novità</p>
              <ol className="relative border-l border-line space-y-4 ml-2">
                {project.news.map((n, i) => (
                  <li key={i} className="ml-4">
                    <div className="absolute w-2.5 h-2.5 bg-accent rounded-full -left-1.5 border-2 border-white" />
                    <p className="text-xs text-muted">{fmt(n.created_at)}</p>
                    <p className="text-sm text-ink-800 whitespace-pre-wrap">{n.body}</p>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}

      </div>

      {/* History */}
      {history.length > 0 && (
        <div className="card">
          <h2 className="font-semibold text-ink-900 mb-4">Storico</h2>
          <ol className="relative border-l border-line space-y-4 ml-2">
            {history.map((h, i) => (
              <li key={i} className="ml-4">
                <div className="absolute w-2.5 h-2.5 bg-stone-300 rounded-full -left-1.5 border-2 border-white" />
                <p className="text-xs text-muted">{fmt(h.created_at)}</p>
                <p className="text-sm font-medium text-ink-900">
                  {h.action === 'assegnato' && h.new_value
                    ? `Assegnato a ${h.new_value}`
                    : ACTION_LABELS[h.action] ?? h.action}
                </p>
                {h.note && <p className="text-sm text-muted mt-0.5">{h.note}</p>}
                {h.action !== 'assegnato' && h.old_value && h.new_value && (
                  <p className="text-xs text-muted mt-0.5">
                    <span className="line-through">{h.old_value}</span> → <span>{h.new_value}</span>
                  </p>
                )}
                {h.changed_by_name && <p className="text-xs text-muted mt-0.5">— {h.changed_by_name}</p>}
              </li>
            ))}
          </ol>
        </div>
      )}

      </div>
    </div>
  );
}
