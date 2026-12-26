import React from 'react';
import { Button } from './Button';

// Stato di errore uniforme: un caricamento fallito non deve mai sembrare un elenco vuoto.
export function ErrorState({ title = 'Dati non disponibili', hint = 'Controlla la connessione e riprova.', onRetry }: {
  title?: string; hint?: string; onRetry?: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-danger-soft text-danger">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className="h-6 w-6" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.3 4.3 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.700 4.3a2 2 0 0 0-3.400 0Z" />
        </svg>
      </span>
      <p className="font-medium text-ink-900">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-muted">{hint}</p>
      {onRetry && <Button className="mt-4" onClick={onRetry}>Riprova</Button>}
    </div>
  );
}
