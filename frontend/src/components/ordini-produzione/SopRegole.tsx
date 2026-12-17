'use client';

import { useCallback, useEffect, useState } from 'react';
import { Errore } from '@/components/ferrari/Comuni';
import { IconaOk } from '@/components/ferrari/Icone';
import { catalogoApi } from '@/lib/ferrari-catalogo';
import { sopApi, type RegolaSop } from '@/lib/ordini-sop';

interface Bozza { colonna: string; tipo: RegolaSop['tipo']; componente: string; base: string; mappa: string }

const daRegola = (r: RegolaSop): Bozza => ({
  colonna: r.colonna, tipo: r.tipo,
  componente: r.tipo === 'componente' ? r.componente : '', base: r.tipo === 'componente' ? r.base : '',
  mappa: r.tipo === 'mercato' ? Object.entries(r.mappa).map(([k, v]) => `${k} = ${v}`).join('\n') : '',
});
const aRegola = (b: Bozza): RegolaSop => {
  const colonna = b.colonna.trim();
  if (b.tipo === 'mercato') {
    const mappa: Record<string, string> = {};
    for (const riga of b.mappa.split('\n')) { const [k, ...v] = riga.split('='); if (k?.trim() && v.length) mappa[k.trim()] = v.join('=').trim(); }
    return { colonna, tipo: 'mercato', mappa };
  }
  return { colonna, tipo: 'componente', componente: b.componente.trim(), base: b.base.trim() };
};

/** Controllo SOP, scheda Regole: da quale componente di «Ordini produzione» si ricava ogni colonna del SOP. */
export function SopRegole({ colonneSop, onCambia }: { colonneSop: string[]; onCambia: () => void }) {
  const [bozze, setBozze] = useState<Bozza[] | null>(null);
  const [componenti, setComponenti] = useState<string[]>([]);
  const [errore, setErrore] = useState<string | null>(null);
  const [occupato, setOccupato] = useState(false);
  const [salvato, setSalvato] = useState(false);
  const [nuovaCol, setNuovaCol] = useState('');

  const carica = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([sopApi.regole(), catalogoApi.elenco()]);
      setBozze(r.regole.map(daRegola));
      setComponenti([...new Set(c.voci.filter(v => v.stato === 'approvata').map(v => v.nome))].sort((a, b) => a.localeCompare(b)));
      setErrore(null);
    } catch (e) { setErrore((e as Error).message); }
  }, []);
  useEffect(() => { carica(); }, [carica]);

  async function esegui(f: () => Promise<unknown>) {
    setOccupato(true);
    try { await f(); setErrore(null); } catch (e) { setErrore((e as Error).message); } finally { setOccupato(false); }
  }
  const salva = () => esegui(async () => {
    await sopApi.salvaRegole((bozze ?? []).map(aRegola));
    setSalvato(true); setTimeout(() => setSalvato(false), 2500);
    onCambia();
  });
  const suggerite = () => esegui(async () => { await sopApi.suggerite(); await carica(); onCambia(); });
  const cambia = (i: number, patch: Partial<Bozza>) => setBozze(b => b!.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const aggiungi = () => {
    const c = nuovaCol.trim();
    if (!c || bozze!.some(b => b.colonna.toUpperCase() === c.toUpperCase())) return;
    setBozze(b => [...b!, daRegola({ colonna: c, tipo: 'componente', componente: '', base: '' })]); setNuovaCol('');
  };

  if (!bozze) return <Errore messaggio={errore} />;
  const senza = colonneSop.filter(c => !bozze.some(b => b.colonna.toUpperCase() === c.toUpperCase()));
  return (
    <div className="max-w-4xl">
      <p className="mb-3 text-sm text-muted">
        Per ogni colonna del SOP, da quale <b>componente</b> si ricava. Il valore è quello che le regole di «Regole» leggono dalla scheda per quel componente (se sono più di uno,
        uniti con «/»); se non c&apos;è niente, il <b>valore base</b> (es. CODINI = EXAT). <b>Mercato</b>: traduce il valore di MRKT della scheda. Le colonne senza regola non si controllano.
      </p>
      <Errore messaggio={errore} />
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-card border border-line bg-white px-4 py-3">
        <input className="input !w-56 !py-1" list="colonne-sop" placeholder="Colonna del SOP" value={nuovaCol} onChange={e => setNuovaCol(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') aggiungi(); }} />
        <datalist id="colonne-sop">{senza.map(c => <option key={c} value={c} />)}</datalist>
        <button className="btn-secondary !py-1" disabled={!nuovaCol.trim()} onClick={aggiungi}>Aggiungi regola</button>
        <button className="btn-secondary !py-1" disabled={occupato} onClick={suggerite} title="Per le colonne del SOP che hanno lo stesso nome di un componente del catalogo">Aggiungi le regole suggerite</button>
        <span className="ml-auto flex items-center gap-2">
          {salvato && <span className="inline-flex items-center gap-1 text-sm text-success"><IconaOk /> Salvato</span>}
          <button className="btn-primary !py-1" disabled={occupato} onClick={salva}>Salva le regole</button>
        </span>
      </div>
      {senza.length > 0 && <p className="mb-3 text-xs text-muted">Colonne del SOP senza regola: {senza.join(', ')}</p>}

      <div className="space-y-3">
        {bozze.map((b, i) => (
          <div key={`${b.colonna}-${i}`} className="rounded-card border border-line bg-white px-4 py-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <input className="input !w-48 !py-1 font-semibold" value={b.colonna} aria-label="Colonna del SOP" onChange={e => cambia(i, { colonna: e.target.value })} />
              <select className="input !w-auto !py-1" value={b.tipo} aria-label="Tipo di regola" onChange={e => cambia(i, { tipo: e.target.value as Bozza['tipo'] })}>
                <option value="componente">Componente e valore base</option><option value="mercato">Mercato (MRKT)</option>
              </select>
              <button className="btn-secondary ml-auto !py-1" onClick={() => setBozze(x => x!.filter((_, j) => j !== i))}>Elimina</button>
            </div>
            {b.tipo === 'componente' && (
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs text-muted">Componente
                  <input className="input mt-1 !w-64 !py-1" list="componenti-sop" value={b.componente} placeholder="Nome nel catalogo" onChange={e => cambia(i, { componente: e.target.value })} />
                </label>
                <label className="text-xs text-muted">Valore base
                  <input className="input mt-1 !w-32 !py-1" value={b.base} placeholder="(vuoto)" maxLength={40} onChange={e => cambia(i, { base: e.target.value })} />
                </label>
              </div>
            )}
            {b.tipo === 'mercato' && (
              <label className="block text-xs text-muted">Una riga per ogni traduzione: VALORE DELLA SCHEDA = VALORE DEL SOP
                <textarea className="input mt-1 w-full font-mono text-xs" rows={Math.min(8, Math.max(3, b.mappa.split('\n').length + 1))} value={b.mappa} placeholder={'GIAPPONE = EUROPA/GIAPPONE\nU.S.A. = USA'} onChange={e => cambia(i, { mappa: e.target.value })} />
              </label>
            )}
          </div>
        ))}
        <datalist id="componenti-sop">{componenti.map(c => <option key={c} value={c} />)}</datalist>
        {bozze.length === 0 && <p className="py-8 text-center text-sm text-muted">Nessuna regola. Prova con «Aggiungi le regole suggerite» o aggiungi una colonna.</p>}
      </div>
    </div>
  );
}
