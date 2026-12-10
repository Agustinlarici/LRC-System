'use client';

import { useState } from 'react';
import type { ImportIssue } from '@/components/ui/ImportExcelButton';

interface Props { voci: ImportIssue[]; onChoice: (scelte: Set<number> | null) => void }

const daImpostare = (v: ImportIssue) => v.type.startsWith('Impostata');

// Anteprima dell'import date di cessazione: tutte le persone del file, filtrabili per situazione,
// prima di scrivere. «Applica» imposta solo le righe «Impostata · …».
export function CessazioniAnteprimaModal({ voci, onChoice }: Props) {
  const [tipo, setTipo] = useState('');
  const [sel, setSel] = useState<Set<number>>(() => new Set(voci.flatMap((v, i) => daImpostare(v) ? [i] : [])));
  const toggle = (i: number) => setSel(s => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const tipi = Array.from(new Set(voci.map(v => v.type))).sort();
  const lista = voci.map((v, i) => ({ v, i })).filter(x => !tipo || x.v.type === tipo);
  const visibili = lista.filter(x => daImpostare(x.v));
  const tuttiVisibili = visibili.length > 0 && visibili.every(x => sel.has(x.i));
  const toggleVisibili = () => setSel(s => { const n = new Set(s); visibili.forEach(x => tuttiVisibili ? n.delete(x.i) : n.add(x.i)); return n; });
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-[100] p-4" onClick={() => onChoice(null)}>
      <div className="bg-white rounded-card shadow-xl w-full max-w-4xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-line">
          <h2 className="text-base font-medium text-ink-900">Importa date di cessazione: anteprima</h2>
          <p className="text-sm text-muted">Nessuna scheda è stata ancora modificata. Spunta le persone «Impostata · …» da aggiornare (tutte spuntate all&apos;inizio); le altre restano come sono.</p>
          <select value={tipo} onChange={e => setTipo(e.target.value)} className="input text-sm mt-3 max-w-sm">
            <option value="">Tutte le situazioni ({voci.length})</option>
            {tipi.map(t => <option key={t} value={t}>{t} ({voci.filter(v => v.type === t).length})</option>)}
          </select>
        </div>
        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-stone-50 text-left text-xs font-medium text-muted uppercase tracking-wide">
              <tr><th className="px-5 py-2 w-8"><input type="checkbox" aria-label="Seleziona le righe visibili" disabled={visibili.length === 0} checked={tuttiVisibili} onChange={toggleVisibili} /></th><th className="px-3 py-2">Persona</th><th className="px-3 py-2">Situazione</th><th className="px-3 py-2">Dettaglio</th></tr>
            </thead>
            <tbody>
              {lista.map(({ v, i }) => (
                <tr key={i} className="border-t border-line">
                  <td className="px-5 py-2">{daImpostare(v) && <input type="checkbox" aria-label={`Aggiorna ${v.name}`} checked={sel.has(i)} onChange={() => toggle(i)} />}</td>
                  <td className="px-3 py-2">{v.name}</td>
                  <td className="px-3 py-2">{v.type}</td>
                  <td className="px-3 py-2 text-muted">{v.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
          <button type="button" onClick={() => onChoice(null)} className="btn-secondary text-sm">Annulla</button>
          <button type="button" disabled={sel.size === 0} onClick={() => onChoice(sel)} className="btn-primary text-sm">Applica ({sel.size})</button>
        </div>
      </div>
    </div>
  );
}
