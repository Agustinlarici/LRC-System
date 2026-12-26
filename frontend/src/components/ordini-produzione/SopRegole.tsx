'use client';

import { useCallback, useEffect, useState } from 'react';
import { Errore } from '@/components/ferrari/Comuni';
import { IconaOk } from '@/components/ferrari/Icone';
import { catalogoApi } from '@/lib/ferrari-catalogo';
import { sopApi, type RegolaSop } from '@/lib/ordini-sop';
import { EmptyState } from '@/components/ui/EmptyState';

interface Bozza { colonna: string; tipo: RegolaSop['tipo']; sigle: string; base: string; unisci: string; codici: string; extra: string; componente: string; mappa: string }
const CODICI_COLORE = 'PNCC, PNT1, PNTE, PNTN, PNT0, PNTH, PNMT, PNTD, PNTI';
const righe = (t: string) => t.split(/[\n,;]+/).map(x => x.trim()).filter(Boolean);

const daRegola = (r: RegolaSop): Bozza => ({
  colonna: r.colonna, tipo: r.tipo,
  sigle: r.tipo === 'sigle' ? r.sigle.join(', ') : '', unisci: r.tipo === 'sigle' ? r.unisci : '/',
  base: r.tipo === 'sigle' || r.tipo === 'componente' ? r.base : '',
  codici: r.tipo === 'colore' ? r.codici.join(', ') : CODICI_COLORE, extra: r.tipo === 'colore' ? r.extra : 'EXTRACAMPIONARIO',
  componente: r.tipo === 'componente' ? r.componente : '',
  mappa: r.tipo === 'mercato' ? Object.entries(r.mappa).map(([k, v]) => `${k} = ${v}`).join('\n') : '',
});
const aRegola = (b: Bozza): RegolaSop => {
  const colonna = b.colonna.trim();
  if (b.tipo === 'colore') return { colonna, tipo: 'colore', codici: righe(b.codici), extra: b.extra.trim() };
  if (b.tipo === 'mercato') {
    const mappa: Record<string, string> = {};
    for (const riga of b.mappa.split('\n')) { const [k, ...v] = riga.split('='); if (k?.trim() && v.length) mappa[k.trim()] = v.join('=').trim(); }
    return { colonna, tipo: 'mercato', mappa };
  }
  if (b.tipo === 'componente') return { colonna, tipo: 'componente', componente: b.componente.trim(), base: b.base.trim() };
  return { colonna, tipo: 'sigle', sigle: righe(b.sigle), base: b.base.trim(), unisci: b.unisci || '/' };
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
    setBozze(b => [...b!, daRegola({ colonna: c, tipo: 'sigle', sigle: [], base: '', unisci: '/' })]); setNuovaCol('');
  };

  if (!bozze) return <Errore messaggio={errore} />;
  const senza = colonneSop.filter(c => !bozze.some(b => b.colonna.toUpperCase() === c.toUpperCase()));
  return (
    <div>
      <details className="mb-3 text-sm text-muted">
        <summary className="cursor-pointer font-medium text-accent-ink">Che tipi di regola ci sono?</summary>
        <p className="mt-2">
          <b>Sigle</b>: se la scheda ha una di queste sigle il valore è la sigla (o l&apos;etichetta, se scrivi <code>SURR=SV</code>; con <code>CEMP se SPCF</code> la sigla conta solo se c&apos;è anche SPCF);
          se non ne ha nessuna, il <b>valore base</b> (es. CODINI = EXAT quando non c&apos;è EXAB). <b>Colore</b>: il colore del SOP deve coincidere con il valore di una delle sigle di colore della scheda.
          <b>Mercato</b>: traduce il valore di MRKT. <b>Componente</b>: il valore che le regole di «Regole» leggono per quel componente (più valori uniti con «/»). Le colonne senza regola non si controllano.
        </p>
      </details>
      <Errore messaggio={errore} />
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-card border border-line bg-white px-4 py-3">
        <input className="input !w-56 !py-1" list="colonne-sop" placeholder="Colonna del SOP" value={nuovaCol} onChange={e => setNuovaCol(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') aggiungi(); }} />
        <datalist id="colonne-sop">{senza.map(c => <option key={c} value={c} />)}</datalist>
        <button className="btn-secondary !py-1" disabled={!nuovaCol.trim()} onClick={aggiungi}>Aggiungi regola</button>
        <button className="btn-secondary !py-1" disabled={occupato} onClick={suggerite} title="Le regole suggerite del vecchio SOP per le colonne che non ne hanno, e «componente» per le colonne con il nome di un componente del catalogo">Aggiungi le regole suggerite</button>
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
                <option value="sigle">Sigle e valore base</option><option value="colore">Colore (valore di una sigla di colore)</option>
                <option value="mercato">Mercato (MRKT)</option><option value="componente">Componente (dalle regole di Ordini produzione)</option>
              </select>
              <button className="btn-secondary ml-auto !py-1" onClick={() => setBozze(x => x!.filter((_, j) => j !== i))}>Elimina</button>
            </div>
            {b.tipo === 'sigle' && (
              <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                <textarea className="input w-full font-mono text-xs" rows={Math.min(5, Math.max(2, Math.ceil(b.sigle.length / 80)))} value={b.sigle} placeholder="PACF, SURR=SV…"
                  aria-label="Sigle" onChange={e => cambia(i, { sigle: e.target.value })} />
                <label className="text-xs text-muted">Valore base<input className="input mt-1 !w-32 !py-1" value={b.base} placeholder="(vuoto)" maxLength={40} onChange={e => cambia(i, { base: e.target.value })} /></label>
                <label className="text-xs text-muted">Unisci con<input className="input mt-1 !w-16 !py-1" value={b.unisci} maxLength={3} onChange={e => cambia(i, { unisci: e.target.value })} /></label>
              </div>
            )}
            {b.tipo === 'colore' && (
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="text-xs text-muted">Sigle di colore: il colore del SOP deve coincidere con il valore di una di queste (non mettere EXTC)
                  <textarea className="input mt-1 w-full font-mono text-xs" rows={2} value={b.codici} onChange={e => cambia(i, { codici: e.target.value })} /></label>
                <label className="text-xs text-muted">Se il SOP dice questo, basta che il valore di una sigla lo contenga (es. «EXTRACAMPIONARIO-NOT STANDARD»)<input className="input mt-1 w-full !py-1" value={b.extra} maxLength={40} onChange={e => cambia(i, { extra: e.target.value })} /></label>
              </div>
            )}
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
        {bozze.length === 0 && <EmptyState title="Nessuna regola" hint="Prova con quelle suggerite o aggiungi una colonna."
          action={<button type="button" className="btn-secondary" disabled={occupato} onClick={suggerite}>Aggiungi le regole suggerite</button>} />}
      </div>
    </div>
  );
}
