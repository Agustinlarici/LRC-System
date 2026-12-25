'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { TicketStatus, TicketPriority, TH, TD, TR_LINK } from '../shared';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

type Ticket = {
  id: number;
  ticket_number: string;
  title: string;
  category: string | null;
  subcategory: string | null;
  status: string;
  priority: string;
  assigned_to_name: string | null;
  created_at: string;
};

function fmt(iso: string) {
  return new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
}

async function apiFetch(path: string, opts?: RequestInit) {
  return fetch(`${BACKEND}${path}`, { credentials: 'include', ...opts });
}

export default function StatoTicketSearchPage() {
  const router  = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [number, setNumber] = useState('');

  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(true);
  const [ticketsError,   setTicketsError]   = useState(false);

  const loadMine = useCallback(() => {
    if (authLoading) return;
    if (!user || user.role === 'guest') { setTicketsLoading(false); return; }
    setTicketsLoading(true);
    setTicketsError(false);
    apiFetch('/api/tickets/mine')
      .then(r => r.ok ? r.json() : Promise.reject(new Error('load failed')))
      .then(data => setTickets(Array.isArray(data) ? data : []))
      .catch(() => setTicketsError(true))
      .finally(() => setTicketsLoading(false));
  }, [authLoading, user]);

  useEffect(() => { loadMine(); }, [loadMine]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Strip leading # so URL is clean: /tickets/stato/TK-2026-0001
    const clean = number.trim().toUpperCase().replace(/^#/, '');
    router.push(`/tickets/stato/${clean}`);
  }

  return (
    <div>
      <PageHeader
        title="Controlla stato ticket"
        description="Inserisci il numero del ticket ricevuto al momento della segnalazione"
        back={{ label: 'Ticket IT', href: '/tickets' }}
      />

      <form onSubmit={handleSubmit} className="card flex max-w-xl items-end gap-3">
        <div className="flex-1">
          <label htmlFor="numero-ticket" className="label">Numero ticket</label>
          <input
            id="numero-ticket"
            type="text"
            value={number}
            onChange={e => setNumber(e.target.value)}
            required
            placeholder="#TK-2025-0001"
            className="input font-mono"
          />
        </div>
        <button type="submit" className="btn-primary">Cerca</button>
      </form>

      {!authLoading && user && user.role !== 'guest' && (
        <div className="mt-8">
          <div className="mb-4">
            <h2 className="text-lg font-semibold text-ink-900">I miei ticket</h2>
            <p className="text-sm text-muted">Tutte le segnalazioni di {user.display_name}, con quelle aperte in cima</p>
          </div>

          <div className="card !p-0 overflow-hidden">
            {ticketsLoading ? (
              <div className="p-5"><SkeletonTable /></div>
            ) : ticketsError ? (
              <ErrorState title="Errore nel caricamento dei tuoi ticket" onRetry={loadMine} />
            ) : tickets.length === 0 ? (
              <EmptyState
                title="Non hai ancora aperto nessun ticket"
                action={<Link href="/tickets/nuovo" className="btn-primary">Apri un ticket</Link>}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      {['Numero', 'Titolo', 'Categoria', 'Stato', 'Priorità', 'Assegnato', 'Data'].map(h => (
                        <th key={h} className={TH}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {tickets.map(t => (
                      <tr
                        key={t.id}
                        onClick={() => router.push(`/tickets/stato/${t.ticket_number.replace(/^#/, '')}`)}
                        className={TR_LINK}
                      >
                        <td className={`${TD} font-mono text-muted whitespace-nowrap`}>{t.ticket_number}</td>
                        <td className={`${TD} max-w-64`}><span className="block truncate text-ink-900">{t.title}</span></td>
                        <td className={`${TD} text-muted`}>
                          {t.category ? `${t.category}${t.subcategory ? ` / ${t.subcategory}` : ''}` : '—'}
                        </td>
                        <td className={TD}><TicketStatus status={t.status} /></td>
                        <td className={TD}><TicketPriority priority={t.priority} /></td>
                        <td className={`${TD} text-muted`}>{t.assigned_to_name ?? '—'}</td>
                        <td className={`${TD} text-muted whitespace-nowrap`}>{fmt(t.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
