import React from 'react';
import Link from 'next/link';

interface Props {
  title:        string;
  description?: React.ReactNode;
  /** Percorso di ritorno mostrato sopra il titolo, es. { label: 'Programma Produzione', href: '/produzione' } */
  back?:        { label: string; href: string; onClick?: (e: React.MouseEvent) => void };
  /** Badge o altro accanto al titolo */
  badge?:       React.ReactNode;
  /** Azioni, sempre allineate a destra: l'azione principale per ultima */
  actions?:     React.ReactNode;
}

// Intestazione standard di ogni pagina: stesso titolo, stessa posizione delle azioni.
export function PageHeader({ title, description, back, badge, actions }: Props) {
  return (
    <header className="d-print-none mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3">
        {back && (
          // Freccia accanto al titolo: non aggiunge altezza; il nome della destinazione resta per mouse e lettori di schermo
          <Link href={back.href} onClick={back.onClick} title={`Torna a ${back.label}`} aria-label={`Torna a ${back.label}`} className="btn-secondary h-9 w-9 shrink-0 !p-0">
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
              <path d="M12 4l-6 6 6 6" />
            </svg>
          </Link>
        )}
        <div className="min-w-0">
          <div className="flex min-h-9 flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-ink-900">{title}</h1>
            {badge}
          </div>
          {description && <div className="mt-1 text-sm text-muted">{description}</div>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
