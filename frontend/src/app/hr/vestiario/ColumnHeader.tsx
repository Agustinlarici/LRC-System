'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type SortDir = 'asc' | 'desc';
export interface ColOption { value: string; label: string; }

// Intestazione di colonna: clic sul nome = ordina (crescente → decrescente → nessuno),
// icona imbuto = filtra per valori (come i filtri a colonna dei fogli di calcolo).
// Il menu sta in un portal con position:fixed perché la tabella è dentro un contenitore con overflow.
export function ColumnHeader({ label, sub, align = 'left', className = '', sortDir, onSort, options, selected, onChange }: {
  label: string;
  sub?: ReactNode;
  align?: 'left' | 'right';
  className?: string;
  sortDir: SortDir | null;
  onSort: () => void;
  options?: ColOption[];
  selected?: string[];
  onChange?: (values: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null);
  const filterable = !!options && !!onChange;
  const sel = selected ?? [];
  const active = sel.length > 0;

  function place() {
    const r = btn?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - 232)) });
  }

  useEffect(() => {
    if (!open) return;
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, btn]);

  // Selezione vuota = nessun filtro; se si spuntano tutte le voci si torna a vuoto
  function toggle(v: string) {
    const base = active ? sel : (options ?? []).map(o => o.value);   // con «Tutti» attivo, togliere una voce lascia le altre
    const next = base.includes(v) ? base.filter(x => x !== v) : [...base, v];
    onChange?.(options && next.length === options.length ? [] : next);
  }

  const arrow = sortDir === 'asc' ? 'M8 3l4 5H4z' : sortDir === 'desc' ? 'M8 13l-4-5h8z' : null;

  return (
    <th
      className={`group px-3 py-2 font-medium ${align === 'right' ? 'text-right' : ''} ${className}`}
      aria-sort={sortDir === 'asc' ? 'ascending' : sortDir === 'desc' ? 'descending' : 'none'}
    >
      <div className={`flex items-center gap-1 ${align === 'right' ? 'justify-end' : ''}`}>
        <button
          type="button" onClick={onSort} title="Ordina"
          className={`flex items-center gap-1 uppercase tracking-wide hover:text-ink-900 ${sortDir ? 'text-ink-900' : ''}`}
        >
          <span className="text-left">{label}{sub}</span>
          <svg viewBox="0 0 16 16" className={`h-3 w-3 shrink-0 transition-opacity ${sortDir ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`} fill="currentColor" aria-hidden>
            {arrow ? <path d={arrow} /> : <path d="M8 2l3.5 4.5h-7zM8 14l-3.5-4.5h7z" opacity=".3" />}
          </svg>
        </button>
        {filterable && (
          <button
            ref={setBtn} type="button" title="Filtra" aria-label={`Filtra ${label}`}
            onClick={() => { place(); setOpen(o => !o); }}
            className={`relative rounded-ctl p-1 transition-opacity hover:bg-stone-100 focus-visible:opacity-100 ${active || open ? 'text-accent-ink' : 'text-muted opacity-0 group-hover:opacity-100'}`}
          >
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="currentColor" aria-hidden><path d="M1.5 2.5h13L9.5 8.5V14l-3-1.5V8.5z" /></svg>
            {active && <span className="absolute right-0 top-0 h-1.5 w-1.5 rounded-full bg-accent" />}
          </button>
        )}
      </div>
      {open && pos && filterable && createPortal(
        <>
          <div className="fixed inset-0 z-[60]" onClick={() => setOpen(false)} />
          <div
            style={{ top: pos.top, left: pos.left }}
            className="fixed z-[70] max-h-64 w-56 overflow-y-auto rounded-ctl border border-line bg-white py-1 text-sm font-normal normal-case tracking-normal text-stone-800 shadow-float"
          >
            <label className="mb-1 flex cursor-pointer items-center gap-2 border-b border-line px-3 py-1.5 font-medium hover:bg-stone-50">
              <input type="checkbox" checked={!active} onChange={() => onChange?.([])} />
              Tutti
            </label>
            {options!.length === 0 && <div className="px-3 py-1.5 text-muted">Nessun valore</div>}
            {options!.map(o => (
              <label key={o.value} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 hover:bg-stone-50">
                <input type="checkbox" checked={!active || sel.includes(o.value)} onChange={() => toggle(o.value)} />
                <span className="truncate">{o.label}</span>
              </label>
            ))}
          </div>
        </>,
        document.body,
      )}
    </th>
  );
}
