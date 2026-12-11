'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

interface Riga {
  id: number; cognome: string; nome: string; stato: string;
  inizio: string | null; fine: string | null; tipo: string; problema: string | null;
}
interface Esito { creati: number; saltati: { id: number; nome: string; motivo: string }[] }

const dmy = (d: string | null) => d ? d.slice(0, 10).split('-').reverse().join('/') : '—';

// Ogni persona deve avere almeno un contratto: elenco di chi non ne ha, con il contratto che si creerebbe
// dalla scheda (assunzione → cessazione). Si spunta chi creare; chi ha dati incoerenti si corregge a mano nella scheda.
export function ContrattiMancantiModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [rows, setRows] = useState<Riga[] | null>(null);
  const [errore, setErrore] = useState('');
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [filtro, setFiltro] = useState<'' | 'creare' | 'controllare'>('');
  const [busy, setBusy] = useState(false);
  const [esito, setEsito] = useState<Esito | null>(null);

  useEffect(() => {
    fetch(`${BACKEND}/api/hr/contracts/mancanti`, { credentials: 'include' })
      .then(async r => {
        if (!r.ok) throw new Error();
        const d: Riga[] = await r.json();
        setRows(d);
        setSel(new Set(d.filter(x => !x.problema).map(x => x.id)));
      })
      .catch(() => setErrore('Impossibile caricare l\'elenco.'));
  }, []);

  const lista = (rows ?? []).filter(r => filtro === '' || (filtro === 'creare' ? !r.problema : !!r.problema));
  const visibili = lista.filter(r => !r.problema);
  const tuttiVisibili = visibili.length > 0 && visibili.every(r => sel.has(r.id));
  const toggle = (id: number) => setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleVisibili = () => setSel(s => { const n = new Set(s); visibili.forEach(r => tuttiVisibili ? n.delete(r.id) : n.add(r.id)); return n; });

  async function crea() {
    setBusy(true); setErrore('');
    try {
      const res = await fetch(`${BACKEND}/api/hr/contracts/mancanti`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ ids: Array.from(sel) }),
      });
      if (!res.ok) throw new Error();
      setEsito(await res.json());
      onDone();
    } catch { setErrore('Operazione non riuscita: nessuna certezza su cosa sia stato creato, ricarica l\'elenco.'); }
    finally { setBusy(false); }
  }

  const nControllare = (rows ?? []).filter(r => r.problema).length;
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-card shadow-xl w-full max-w-4xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-line">
          <h2 className="text-base font-medium text-ink-900">Persone senza contratti{rows ? ` (${rows.length})` : ''}</h2>
          <p className="text-sm text-muted">Ogni persona deve avere almeno un contratto. Si crea dalla scheda: inizio = data di assunzione, fine = data di cessazione (aperto se manca). Il tipo si ricava da «Tipologia contratto» (interinale, esterno, altrimenti STR); si può correggere poi dalla scheda.</p>
          {rows && (
            <select value={filtro} onChange={e => setFiltro(e.target.value as typeof filtro)} className="input text-sm mt-3 max-w-xs">
              <option value="">Tutti ({rows.length})</option>
              <option value="creare">Da creare ({rows.length - nControllare})</option>
              <option value="controllare">Da controllare ({nControllare})</option>
            </select>
          )}
        </div>
        <div className="overflow-auto">
          {errore && <p className="p-5 text-sm text-danger">{errore}</p>}
          {!errore && !rows && <p className="p-5 text-sm text-muted">Caricamento…</p>}
          {esito && (
            <div className="p-5 text-sm border-b border-line">
              <p className="font-medium text-ink-900">Creati {esito.creati} contratti.</p>
              {esito.saltati.length > 0 && <p className="text-muted mt-1">Non creati: {esito.saltati.map(s => `${s.nome} (${s.motivo})`).join('; ')}.</p>}
            </div>
          )}
          {rows && rows.length === 0 && <p className="p-5 text-sm text-muted">Tutte le persone hanno almeno un contratto.</p>}
          {rows && rows.length > 0 && (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-stone-50 text-left text-xs font-medium text-muted uppercase tracking-wide">
                <tr>
                  <th className="px-5 py-2 w-8"><input type="checkbox" aria-label="Seleziona le righe visibili" disabled={visibili.length === 0 || !!esito} checked={tuttiVisibili} onChange={toggleVisibili} /></th>
                  <th className="px-3 py-2">Persona</th><th className="px-3 py-2">Stato</th>
                  <th className="px-3 py-2">Inizio</th><th className="px-3 py-2">Fine</th><th className="px-3 py-2">Tipo</th><th className="px-3 py-2">Nota</th>
                </tr>
              </thead>
              <tbody>
                {lista.map(r => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="px-5 py-2">{!r.problema && <input type="checkbox" aria-label={`Crea il contratto di ${r.cognome} ${r.nome}`} disabled={!!esito} checked={sel.has(r.id)} onChange={() => toggle(r.id)} />}</td>
                    <td className="px-3 py-2"><Link href={`/hr/dipendenti/${r.id}`} className="text-accent-ink hover:underline">{r.cognome} {r.nome}</Link></td>
                    <td className="px-3 py-2">{r.stato}</td>
                    <td className="px-3 py-2">{dmy(r.inizio)}</td>
                    <td className="px-3 py-2">{r.fine ? dmy(r.fine) : 'aperto'}</td>
                    <td className="px-3 py-2">{r.tipo}</td>
                    <td className="px-3 py-2 text-muted">{r.problema ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
          <button type="button" onClick={onClose} className="btn-secondary text-sm">{esito ? 'Chiudi' : 'Annulla'}</button>
          {!esito && <button type="button" disabled={busy || sel.size === 0} onClick={crea} className="btn-primary text-sm">{busy ? 'Creo…' : `Crea contratti (${sel.size})`}</button>}
        </div>
      </div>
    </div>
  );
}
