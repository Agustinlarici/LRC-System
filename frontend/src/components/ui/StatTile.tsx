import React from 'react';

type Tone = 'success' | 'warning' | 'danger';

const TONE: Record<Tone, string> = { success: 'text-success', warning: 'text-warning', danger: 'text-danger' };

// Riquadro numerico basso: etichetta 12px, numero 24px. Con onClick diventa un pulsante (filtro).
export function StatTile({ label, value, hint, tone, onClick, active, title, className = '' }: {
  label:      React.ReactNode;
  value:      React.ReactNode;
  hint?:      React.ReactNode;
  tone?:      Tone;
  onClick?:   () => void;
  /** Filtro attivo (solo se cliccabile) */
  active?:    boolean;
  title?:     string;
  className?: string;
}) {
  const cls = `min-w-0 rounded-card bg-white px-4 py-2.5 text-left shadow-card ${className}`;
  const body = (
    <>
      <span className="block text-xs text-muted">{label}</span>
      <span className={`block text-2xl font-semibold leading-8 tabular-nums ${tone ? TONE[tone] : 'text-ink-900'}`}>{value}</span>
      {hint && <span className="block text-xs text-muted">{hint}</span>}
    </>
  );
  if (!onClick) return <div className={cls} title={title}>{body}</div>;
  return (
    <button type="button" onClick={onClick} aria-pressed={active} title={title}
      className={`${cls} transition-shadow hover:shadow-float ${active ? 'ring-2 ring-accent' : ''}`}>
      {body}
    </button>
  );
}
