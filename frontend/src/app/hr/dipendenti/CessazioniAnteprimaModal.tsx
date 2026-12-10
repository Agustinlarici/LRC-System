'use client';

import { useState } from 'react';
import type { ImportIssue } from '@/components/ui/ImportExcelButton';

interface Props { voci: ImportIssue[]; nDaFare: number; onChoice: (applica: boolean) => void }

// Anteprima dell'import date di cessazione: tutte le persone del file, filtrabili per situazione,
// prima di scrivere. «Applica» imposta solo le righe «Impostata · …».
export function CessazioniAnteprimaModal({ voci, nDaFare, onChoice }: Props) {
  const [tipo, setTipo] = useState('');
  const tipi = Array.from(new Set(voci.map(v => v.type))).sort();
  const lista = voci.filter(v => !tipo || v.type === tipo);
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-[100] p-4" onClick={() => onChoice(false)}>
      <div className="bg-white rounded-card shadow-xl w-full max-w-4xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-line">
          <h2 className="text-base font-medium text-ink-900">Importa date di cessazione: anteprima</h2>
          <p className="text-sm text-muted">Nessuna scheda è stata ancora modificata. Con «Applica» si impostano le {nDaFare} righe «Impostata · …»; le altre restano come sono.</p>
          <select value={tipo} onChange={e => setTipo(e.target.value)} className="input text-sm mt-3 max-w-sm">
            <option value="">Tutte le situazioni ({voci.length})</option>
            {tipi.map(t => <option key={t} value={t}>{t} ({voci.filter(v => v.type === t).length})</option>)}
          </select>
        </div>
        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-stone-50 text-left text-xs font-medium text-muted uppercase tracking-wide">
              <tr><th className="px-5 py-2">Persona</th><th className="px-3 py-2">Situazione</th><th className="px-3 py-2">Dettaglio</th></tr>
            </thead>
            <tbody>
              {lista.map((v, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="px-5 py-2">{v.name}</td>
                  <td className="px-3 py-2">{v.type}</td>
                  <td className="px-3 py-2 text-muted">{v.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
          <button type="button" onClick={() => onChoice(false)} className="btn-secondary text-sm">Annulla</button>
          <button type="button" onClick={() => onChoice(true)} className="btn-primary text-sm">Applica ({nDaFare})</button>
        </div>
      </div>
    </div>
  );
}
