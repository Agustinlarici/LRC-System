'use client';

import React from 'react';

interface Props<T extends string> {
  tabs:     readonly T[];
  value:    T;
  onChange: (tab: T) => void;
  /** Testo da mostrare se diverso dall'id */
  labels?:  Partial<Record<T, string>>;
  /** Contatore rosso accanto alla solapa (es. cose da decidere); 0 = nascosto */
  badges?:  Partial<Record<T, number>>;
}

// Solapas standard per cambiare vista (per cambiare solo il dato si usa Segmented): stessa forma, stesso posto,
// sotto l'intestazione della pagina.
export function Tabs<T extends string>({ tabs, value, onChange, labels, badges }: Props<T>) {
  return (
    <div role="tablist" className="d-print-none mb-6 max-w-full overflow-x-auto">
      <div className="flex min-w-full gap-6 border-b border-line">
        {tabs.map(t => (
          <button
            key={t}
            role="tab"
            aria-selected={t === value}
            onClick={() => onChange(t)}
            className={`whitespace-nowrap border-b-2 -mb-px px-0.5 py-2 text-sm transition-colors ${
              t === value ? 'border-ink-900 font-semibold text-ink-900' : 'border-transparent font-medium text-muted hover:text-ink-900'
            }`}
          >
            {labels?.[t] ?? t}
            {!!badges?.[t] && (
              <span className="ml-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-brand px-1 text-[11px] font-semibold leading-[18px] text-white">
                {badges[t]}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
