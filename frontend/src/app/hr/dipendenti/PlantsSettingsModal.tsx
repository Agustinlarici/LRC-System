'use client';

import { useState } from 'react';
import type { HrPlant } from '@/types';
import { useToast } from '@/components/ui/Toast';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

interface Props {
  plants: HrPlant[];
  onClose: () => void;
  onChanged: () => void;
}

// Elenco dei plant: quelli disattivati non compaiono più nei moduli Nuovo/Modifica dipendente
// (restano però sulle schede che li hanno già). Nessuna cancellazione dal database.
export function PlantsSettingsModal({ plants, onClose, onChanged }: Props) {
  const toast = useToast();
  const [busyId, setBusyId] = useState<number | null>(null);

  async function toggleActive(p: HrPlant) {
    setBusyId(p.id);
    const res = await fetch(`${BACKEND}/api/hr/plants/${p.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
      body: JSON.stringify({ is_active: !p.is_active }),
    });
    setBusyId(null);
    if (res.ok) onChanged();
    else {
      const b = await res.json().catch(() => ({}));
      toast.error(b.message ?? 'Errore durante il salvataggio');
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-card shadow-xl w-full max-w-lg max-h-[90vh] overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="max-h-[90vh] overflow-y-auto p-6">
          <h2 className="text-base font-medium text-ink-900 mb-1">Plant</h2>
          <p className="text-sm text-muted mb-4">I plant disattivati non si possono scegliere per i nuovi dipendenti; chi li ha già li mantiene.</p>
          <div className="space-y-2">
            {plants.length === 0 && <p className="text-sm text-muted">Nessun plant.</p>}
            {plants.map(p => (
              <div key={p.id} className={`flex items-center gap-2.5 px-3 py-2 rounded-ctl border border-line ${p.is_active ? '' : 'opacity-50'}`}>
                <p className="text-sm text-ink-800 truncate flex-1 min-w-0">{p.name}</p>
                <button type="button" disabled={busyId === p.id} onClick={() => toggleActive(p)} className="text-xs text-accent-ink hover:underline shrink-0 disabled:opacity-50">
                  {p.is_active ? 'Disattiva' : 'Riattiva'}
                </button>
              </div>
            ))}
          </div>
          <div className="flex justify-end mt-5">
            <button type="button" onClick={onClose} className="btn-secondary text-sm">Chiudi</button>
          </div>
        </div>
      </div>
    </div>
  );
}
