'use client';

import React from 'react';

// Selettore a segmenti: cambia il dato mostrato (Attivi/Cessati, periodo…) senza cambiare vista.
export function Segmented<T extends string>({ options, value, onChange, label }: {
  options:  readonly { value: T; label: React.ReactNode }[];
  value:    T;
  onChange: (v: T) => void;
  /** Nome del gruppo per i lettori di schermo */
  label:    string;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex gap-0.5 rounded-ctl bg-stone-200/70 p-[3px]">
      {options.map(o => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}
          className={`whitespace-nowrap rounded-[9px] px-3.5 py-[5px] text-sm transition-colors ${
            o.value === value ? 'bg-white font-semibold text-ink-900 shadow-card' : 'text-muted hover:text-ink-900'
          }`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
