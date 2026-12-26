import React from 'react';

// Barra dei filtri uguale in tutte le pagine: campi su una griglia (stessa altezza e larghezza),
// «Azzera» compare solo se c'è un filtro attivo. Sta nella stessa card della tabella.
export function FilterBar({ children, active = 0, onReset, className = '' }: {
  children:   React.ReactNode;
  /** Numero di filtri attivi */
  active?:    number;
  onReset?:   () => void;
  className?: string;
}) {
  return (
    <div className={`d-print-none px-4 py-3 ${className}`}>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3 [&>*]:min-w-0">
        {children}
      </div>
      {active > 0 && onReset && (
        <div className="mt-2 flex justify-end">
          <button type="button" onClick={onReset} className="text-xs font-medium text-accent-ink hover:underline">
            Azzera filtri ({active})
          </button>
        </div>
      )}
    </div>
  );
}
