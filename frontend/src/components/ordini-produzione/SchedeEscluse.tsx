'use client';

import { useState } from 'react';
import type { SchedaEsclusa } from '@/lib/ordini-produzione';

const data = (iso: string) => new Date(iso).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** «Ordini produzione» → Commesse: le schede escluse, con il motivo, e il pulsante per ripristinarle. */
export function SchedeEscluse({ escluse, puoGestire, onRipristina }: { escluse: SchedaEsclusa[]; puoGestire: boolean; onRipristina: (s: SchedaEsclusa) => Promise<void> }) {
  const [occupato, setOccupato] = useState<number | null>(null);
  if (escluse.length === 0) return null;
  return (
    <details className="mt-6 rounded-card border border-line bg-white px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold text-ink-700">Schede escluse ({escluse.length})</summary>
      <p className="mt-2 text-xs text-muted">Non compaiono in Ordini produzione (commesse, componenti, SOP, associazioni). In «Programma produzione (schede)» restano come prima.</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line text-left text-muted">
            <th className="px-3 py-1.5 font-medium">Commessa</th><th className="px-3 py-1.5 font-medium">Modello</th><th className="px-3 py-1.5 font-medium">Motivo</th>
            <th className="px-3 py-1.5 font-medium">Esclusa</th>{puoGestire && <th className="px-3 py-1.5" />}
          </tr></thead>
          <tbody className="divide-y divide-line">
            {escluse.map(s => (
              <tr key={s.id}>
                <td className="px-3 py-1.5 font-semibold">{s.commessa ?? '—'}</td>
                <td className="px-3 py-1.5">{s.modello ?? '—'}</td>
                <td className="px-3 py-1.5 whitespace-pre-wrap break-words">{s.motivo ?? '—'}</td>
                <td className="px-3 py-1.5 text-xs text-muted">{s.escluso_da ? `${s.escluso_da} · ` : ''}{data(s.escluso_at)}</td>
                {puoGestire && (
                  <td className="px-3 py-1.5 text-right">
                    <button className="btn-secondary !py-0.5 text-xs" disabled={occupato === s.id} onClick={async () => { setOccupato(s.id); try { await onRipristina(s); } finally { setOccupato(null); } }}>Ripristina</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
