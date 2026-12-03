'use client';

// Pulsante per aprire/chiudere il corpo di una card (chiusa di default, così la pagina occupa poco).
export function ToggleCard({ open, onToggle, label, controls }: { open: boolean; onToggle: () => void; label: string; controls: string }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={controls} aria-label={`${open ? 'Chiudi' : 'Apri'} ${label}`}
            className="inline-flex items-center gap-1 rounded-ctl px-2 py-1 text-sm text-muted hover:bg-stone-100 hover:text-ink-900">
      {open ? 'Chiudi' : 'Apri'}
      <svg aria-hidden="true" viewBox="0 0 20 20" className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 8l5 5 5-5" /></svg>
    </button>
  );
}
