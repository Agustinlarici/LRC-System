'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

interface Riga {
  id: number; cognome: string; nome: string; matricola: string | null; stato: string;
  data_cessazione: string | null; data_cessazione_bloccata: boolean;
  contratto_inizio: string; contratto_fine: string | null; contratto_tipo: string | null;
  azione: 'contratto' | 'scheda' | null; dopo: string | null; motivo: string | null;
}
interface Esito { aggiornati: number; saltati: { id: number; nome: string; motivo: string }[] }

const dmy = (d: string | null) => d ? d.slice(0, 10).split('-').reverse().join('/') : '—';

// Schede dove «Fine contratto / cessazione» non coincide con la fine dell'ultimo contratto.
// «Aggiorna» tiene la data più avanti (solo se ci sono entrambe le date; il resto si corregge a mano dalla scheda).
export function DiscrepanzeContrattiModal({ onClose, onDone }: { onClose: () => void; onDone?: () => void }) {
  const [rows, setRows] = useState<Riga[] | null>(null);
  const [errore, setErrore] = useState('');
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [filtro, setFiltro] = useState<'' | 'aggiornabili' | 'manuali'>('');
  const [busy, setBusy] = useState(false);
  const [esito, setEsito] = useState<Esito | null>(null);

  const carica = useCallback(() => {
    setRows(null); setErrore('');
    fetch(`${BACKEND}/api/hr/employees/discrepanze-contratti`, { credentials: 'include' })
      .then(async r => {
        if (!r.ok) throw new Error();
        const d: Riga[] = await r.json();
        setRows(d);
        setSel(new Set(d.filter(x => x.azione).map(x => x.id)));
      })
      .catch(() => setErrore('Impossibile caricare la verifica.'));
  }, []);
  useEffect(() => { carica(); }, [carica]);

  const lista = (rows ?? []).filter(r => filtro === '' || (filtro === 'aggiornabili' ? !!r.azione : !r.azione));
  const visibili = lista.filter(r => r.azione);
  const tuttiVisibili = visibili.length > 0 && visibili.every(r => sel.has(r.id));
  const toggle = (id: number) => setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleVisibili = () => setSel(s => { const n = new Set(s); visibili.forEach(r => tuttiVisibili ? n.delete(r.id) : n.add(r.id)); return n; });

  async function aggiorna() {
    setBusy(true); setErrore('');
    try {
      const res = await fetch(`${BACKEND}/api/hr/employees/discrepanze-contratti/allinea`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ ids: Array.from(sel) }),
      });
      if (!res.ok) throw new Error();
      setEsito(await res.json());
      onDone?.();
      carica();
    } catch { setErrore('Operazione non riuscita: ricarica l\'elenco per vedere cosa è stato aggiornato.'); }
    finally { setBusy(false); }
  }

  const nAggiornabili = (rows ?? []).filter(r => r.azione).length;
  const nSel = Array.from(sel).filter(id => rows?.some(r => r.id === id && r.azione)).length;
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-card shadow-xl w-full max-w-5xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-line">
          <div>
            <h2 className="text-base font-medium text-ink-900">Date non coerenti con i contratti{rows ? ` (${rows.length})` : ''}</h2>
            <p className="text-sm text-muted">La fine contratto / cessazione della scheda dovrebbe coincidere con la fine dell&apos;ultimo contratto. «Aggiorna» tiene la <strong>data più avanti</strong>: se è quella della scheda cambia il contratto, se è quella del contratto cambia la scheda. Senza una delle due date (contratto aperto, scheda senza cessazione) o con la data bloccata non si tocca nulla.</p>
            {rows && (
              <select value={filtro} onChange={e => setFiltro(e.target.value as typeof filtro)} className="input text-sm mt-3 max-w-xs">
                <option value="">Tutti ({rows.length})</option>
                <option value="aggiornabili">Aggiornabili ({nAggiornabili})</option>
                <option value="manuali">Da controllare a mano ({rows.length - nAggiornabili})</option>
              </select>
            )}
          </div>
          <button type="button" onClick={onClose} className="btn-secondary text-sm shrink-0">Chiudi</button>
        </div>
        <div className="overflow-auto">
          {errore && <p className="p-5 text-sm text-danger">{errore}</p>}
          {!errore && !rows && <p className="p-5 text-sm text-muted">Caricamento…</p>}
          {esito && (
            <div className="p-5 text-sm border-b border-line">
              <p className="font-medium text-ink-900">Aggiornate {esito.aggiornati} schede.</p>
              {esito.saltati.length > 0 && <p className="text-muted mt-1">Non aggiornate: {esito.saltati.map(s => `${s.nome} (${s.motivo})`).join('; ')}.</p>}
            </div>
          )}
          {rows && rows.length === 0 && <p className="p-5 text-sm text-muted">Tutte le schede con contratti sono coerenti.</p>}
          {rows && rows.length > 0 && (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-stone-50 text-left text-xs font-medium text-muted uppercase tracking-wide">
                <tr>
                  <th className="px-5 py-2 w-8"><input type="checkbox" aria-label="Seleziona le righe visibili" disabled={visibili.length === 0} checked={tuttiVisibili} onChange={toggleVisibili} /></th>
                  <th className="px-3 py-2">Dipendente</th><th className="px-3 py-2">Stato</th>
                  <th className="px-3 py-2">Ultimo contratto</th><th className="px-3 py-2">Fine contratto</th>
                  <th className="px-3 py-2">Cessazione scheda</th><th className="px-3 py-2">Dopo «Aggiorna»</th>
                </tr>
              </thead>
              <tbody>
                {lista.map(r => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="px-5 py-2">{r.azione && <input type="checkbox" aria-label={`Aggiorna ${r.cognome} ${r.nome}`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} />}</td>
                    <td className="px-3 py-2">
                      <Link href={`/hr/dipendenti/${r.id}`} className="text-accent-ink hover:underline">{r.cognome} {r.nome}</Link>
                      {r.data_cessazione_bloccata && <span className="ml-2 text-xs text-muted">(data bloccata)</span>}
                    </td>
                    <td className="px-3 py-2">{r.stato}</td>
                    <td className="px-3 py-2">{dmy(r.contratto_inizio)}{r.contratto_tipo ? ` · ${r.contratto_tipo}` : ''}</td>
                    <td className="px-3 py-2">{r.contratto_fine ? dmy(r.contratto_fine) : 'senza fine'}</td>
                    <td className="px-3 py-2">{dmy(r.data_cessazione)}</td>
                    <td className="px-3 py-2">{r.azione
                      ? <span>{dmy(r.dopo)} <span className="text-muted">({r.azione === 'contratto' ? 'cambia il contratto' : 'cambia la scheda'})</span></span>
                      : <span className="text-muted">{r.motivo}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {rows && nAggiornabili > 0 && (
          <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
            <button type="button" disabled={busy || nSel === 0} onClick={aggiorna} className="btn-primary text-sm">{busy ? 'Aggiorno…' : `Aggiorna (${nSel})`}</button>
          </div>
        )}
      </div>
    </div>
  );
}
