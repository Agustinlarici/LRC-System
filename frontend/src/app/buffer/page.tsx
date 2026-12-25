'use client';

import { useEffect, useState, useCallback } from 'react';
import { api } from '@/lib/api';
import { Skeleton } from '@/components/ui/Skeleton';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { StatusBadge, type Tone } from '@/components/ui/StatusBadge';
import { IconSettings } from '@/components/icons/ModuleIcons';
import type { BufferLinea, BufferStato } from '@/types';

// Lo stato non è solo un colore: c'è sempre anche la parola.
const STATO: Record<BufferStato['colore'], { tone: Tone; label: string; count: string }> = {
  verde:  { tone: 'success', label: 'Regolare', count: 'text-success' },
  giallo: { tone: 'warning', label: 'Basso',    count: 'text-warning' },
  rosso:  { tone: 'danger',  label: 'Critico',  count: 'text-danger'  },
};

// ─── Single buffer card ───────────────────────────────────────────────────────

function BufferCard({ linea }: { linea: BufferLinea }) {
  const [stato, setStato] = useState<BufferStato | null>(null);
  const [errore, setErrore] = useState(false);
  const [aggiornato, setAggiornato] = useState<Date | null>(null);

  const fetchStato = useCallback(async () => {
    try {
      const data = await api.get<BufferStato>(`/api/buffer/${linea.id}/stato`);
      setStato(data);
      setAggiornato(new Date());
      setErrore(false);
    } catch {
      setErrore(true);   // il dato precedente resta, ma segnalato come non aggiornato
    }
  }, [linea.id]);

  useEffect(() => {
    fetchStato();
    const interval = setInterval(fetchStato, 60_000);
    return () => clearInterval(interval);
  }, [fetchStato]);

  const info = stato ? STATO[stato.colore] : null;
  const commesse = stato?.commesse ?? [];

  return (
    <article className="card flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold text-ink-900">{linea.nome}</h2>
          <p className="mt-0.5 text-xs text-muted">Fasi: {linea.fasi.join(', ')}</p>
        </div>
        {info && <StatusBadge tone={info.tone}>{info.label}</StatusBadge>}
      </div>

      <div className="my-4 flex-1">
        {stato && info ? (
          <>
            <p className={`text-5xl font-semibold tabular-nums ${info.count}`}>{stato.count}</p>
            <p className="text-xs text-muted">seriali in buffer</p>
          </>
        ) : errore ? (
          <p role="alert" className="text-sm font-medium text-danger">Dato non disponibile</p>
        ) : (
          <Skeleton className="h-12 w-20" />
        )}
        {commesse.length > 0 && (
          <p className="mt-3 text-sm text-ink-700">
            <span className="text-muted">Commesse:</span> {commesse.slice(0, 5).join(', ')}
            {commesse.length > 5 && ` +${commesse.length - 5}`}
          </p>
        )}
        {errore && stato && aggiornato && (
          <p role="alert" className="mt-3 text-xs font-medium text-danger">
            Non aggiornato: ultimo dato delle {aggiornato.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}
          </p>
        )}
      </div>

      <a href={`/buffer/${linea.id}`} target="_blank" rel="noreferrer" className="btn-secondary self-start">
        Apri a schermo intero
      </a>
    </article>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function BufferPage() {
  const [linee, setLinee] = useState<BufferLinea[] | null>(null);
  const [errore, setErrore] = useState(false);

  useEffect(() => { document.title = 'Buffer — STR'; }, []);

  const carica = useCallback(() => {
    setErrore(false);
    api.get<BufferLinea[]>('/api/buffer').then(setLinee).catch(() => setErrore(true));
  }, []);

  useEffect(() => { carica(); }, [carica]);

  const attive = linee?.filter(l => l.attivo) ?? [];
  const griglia = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4';

  return (
    <div>
      <PageHeader
        title="Buffer"
        description="Seriali in attesa nelle pre-aree di produzione"
        actions={
          <Button href="/buffer/impostazioni" className="group-gear">
            <IconSettings className="gear h-4 w-4" /> Impostazioni
          </Button>
        }
      />

      {errore ? (
        <div className="card"><ErrorState onRetry={carica} /></div>
      ) : linee === null ? (
        <div className={griglia} aria-busy="true">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="card space-y-3">
              <Skeleton className="h-5 w-28" />
              <Skeleton className="h-12 w-20" />
              <Skeleton className="h-4 w-40" />
            </div>
          ))}
        </div>
      ) : attive.length === 0 ? (
        <div className="card">
          <EmptyState
            title={linee.length === 0 ? 'Nessun buffer configurato' : 'Nessun buffer attivo'}
            hint="Configura un buffer per controllare le pre-aree di produzione."
            action={<Button variant="primary" href="/buffer/impostazioni">Vai alle impostazioni</Button>}
          />
        </div>
      ) : (
        <div className={griglia}>
          {attive.map(linea => <BufferCard key={linea.id} linea={linea} />)}
        </div>
      )}
    </div>
  );
}
