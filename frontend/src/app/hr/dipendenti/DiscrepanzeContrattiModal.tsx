'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

interface Riga {
  id: number; cognome: string; nome: string; matricola: string | null; stato: string;
  data_cessazione: string | null; data_cessazione_bloccata: boolean;
  contratto_inizio: string; contratto_fine: string | null; contratto_tipo: string | null;
}

const dmy = (d: string | null) => d ? d.slice(0, 10).split('-').reverse().join('/') : '—';

// Solo lettura: schede dove «Fine contratto / cessazione» non coincide con la fine dell'ultimo contratto.
export function DiscrepanzeContrattiModal({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<Riga[] | null>(null);
  const [errore, setErrore] = useState('');

  useEffect(() => {
    fetch(`${BACKEND}/api/hr/employees/discrepanze-contratti`, { credentials: 'include' })
      .then(async r => { if (!r.ok) throw new Error(); setRows(await r.json()); })
      .catch(() => setErrore('Impossibile caricare la verifica.'));
  }, []);

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-card shadow-xl w-full max-w-4xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-line">
          <div>
            <h2 className="text-base font-medium text-ink-900">Date non coerenti con i contratti{rows ? ` (${rows.length})` : ''}</h2>
            <p className="text-sm text-muted">La fine contratto / cessazione della scheda dovrebbe coincidere con la fine dell&apos;ultimo contratto (il più recente per data di inizio). Se il contratto è senza fine, la scheda non dovrebbe avere data di cessazione.</p>
          </div>
          <button type="button" onClick={onClose} className="btn-secondary text-sm shrink-0">Chiudi</button>
        </div>
        <div className="overflow-auto">
          {errore && <p className="p-5 text-sm text-danger">{errore}</p>}
          {!errore && !rows && <p className="p-5 text-sm text-muted">Caricamento…</p>}
          {rows && rows.length === 0 && <p className="p-5 text-sm text-muted">Tutte le schede con contratti sono coerenti.</p>}
          {rows && rows.length > 0 && (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-stone-50 text-left text-xs font-medium text-muted uppercase tracking-wide">
                <tr>
                  <th className="px-5 py-2">Dipendente</th><th className="px-3 py-2">Stato</th>
                  <th className="px-3 py-2">Ultimo contratto</th><th className="px-3 py-2">Fine contratto</th>
                  <th className="px-3 py-2">Cessazione scheda</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="px-5 py-2">
                      <Link href={`/hr/dipendenti/${r.id}`} className="text-accent-ink hover:underline">{r.cognome} {r.nome}</Link>
                      {r.data_cessazione_bloccata && <span className="ml-2 text-xs text-muted">(data bloccata)</span>}
                    </td>
                    <td className="px-3 py-2">{r.stato}</td>
                    <td className="px-3 py-2">{dmy(r.contratto_inizio)}{r.contratto_tipo ? ` · ${r.contratto_tipo}` : ''}</td>
                    <td className="px-3 py-2">{r.contratto_fine ? dmy(r.contratto_fine) : 'senza fine'}</td>
                    <td className="px-3 py-2">{dmy(r.data_cessazione)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
