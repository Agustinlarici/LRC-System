'use client';

import React, { useEffect, useRef } from 'react';

interface Props {
  onClose:    () => void;
  /** Classi del pannello (larghezza, altezza, spaziatura) */
  className?: string;
  /** Livello dello sfondo, per finestre aperte sopra un'altra */
  z?:         string;
  children:   React.ReactNode;
}

// Finestra di dialogo unica: chiusura con Esc o clic sullo sfondo, fuoco dentro la finestra
// e restituito a chi l'aveva aperta.
export function Modal({ onClose, className = '', z = 'z-50', children }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prima = document.activeElement as HTMLElement | null;
    const panel = ref.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus();
    const titolo = panel?.querySelector('h2');
    if (panel && titolo) {
      titolo.id ||= `dialogo-${Math.random().toString(36).slice(2, 8)}`;
      panel.setAttribute('aria-labelledby', titolo.id);
    }
    return () => prima?.focus?.();
  }, []);

  return (
    <div className={`fixed inset-0 ${z} flex items-center justify-center bg-ink-950/40 p-4`} onClick={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        className={`w-full outline-none ${className}`}
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      >
        {children}
      </div>
    </div>
  );
}
