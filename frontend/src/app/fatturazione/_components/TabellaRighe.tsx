'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { eur } from './TabellaDespacho';

type StatoFatt = 'coincide' | 'differisce' | 'non_fatturato' | 'parziale' | 'non_letto';
interface RigaT {
  shipment_id: string; shipment_date: string | null; customer_account: string; line_no: number; article_code: string;
  descrizione_articolo: string; lsa_model: string; commessa: string; descrizione: string; quantity: number;
  regole: { nome: string; prezzo: number }[]; prezzo_str: number; totale_riga: number;
  fatturato: { stato: StatoFatt; importo: number | null; differenza: number | null };
}
interface Riepilogo {
  righe: number; senza_regola: number; totale_str: number; coincide: number; differisce: number; non_fatturato: number; parziale: number; non_letto: number;
  totale_fatturato_confrontabili: number; totale_str_confrontabili: number; differenza_confrontabili: number; troncato: boolean;
}
const PAGINA = 100;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const conSegno = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${eur(Math.abs(n))}`;

const STATI: { v: '' | StatoFatt; l: string }[] = [
  { v: '', l: 'Tutti' }, { v: 'coincide', l: 'Coincide' }, { v: 'differisce', l: 'Differisce' },
  { v: 'non_fatturato', l: 'Non fatturato' }, { v: 'parziale', l: 'Parziale' }, { v: 'non_letto', l: 'Non letto da BC' },
];

function StatoCella({ f }: { f: RigaT['fatturato'] }) {
  switch (f.stato) {
    case 'coincide': return <StatusBadge tone="success">Coincide</StatusBadge>;
    case 'differisce': return (
      <span className="inline-flex items-center gap-2"><StatusBadge tone="danger">Differisce</StatusBadge>
        <span className="font-medium text-danger" title="Fatturato − totale STR">{conSegno(f.differenza ?? 0)}</span></span>);
    case 'non_fatturato': return <StatusBadge tone="neutral">Non fatturato</StatusBadge>;
    case 'parziale': return (
      <span title="Più spedizioni sulla stessa riga d'ordine, oppure quantità fatturata diversa da quella spedita: l'importo è dell'intera riga d'ordine e non si può confrontare">
        <StatusBadge tone="warning">Parziale</StatusBadge></span>);
    default: return (
      <span title="Righe sincronizzate prima di questa funzione, o BC non ha risposto: rileggere il periodo da BC">
        <StatusBadge tone="neutral">Non letto</StatusBadge></span>);
  }
}

/** Tutte le righe di tutte le spedizioni in una tabella sola, con il fatturato letto da BC e il confronto col totale STR stimato. */
export function TabellaRighe() {
  const [f, setF] = useState({ from: '', to: '', search: '', articolo: '', descart: '', model: '', commessa: '', testo: '', stato: '' as '' | StatoFatt, senza: false });
  const [pagina, setPagina] = useState(0);
  const [righe, setRighe] = useState<RigaT[]>([]);
  const [r, setR] = useState<Riepilogo | null>(null);
  const [loading, setLoading] = useState(true);
  const [errore, setErrore] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { setF(p => ({ ...p, [k]: v })); setPagina(0); };

  const carica = useCallback(async () => {
    setLoading(true); setErrore(null);
    const q = new URLSearchParams({ limit: String(PAGINA), offset: String(pagina * PAGINA) });
    for (const k of ['from', 'to', 'search', 'articolo', 'descart', 'model', 'commessa', 'testo', 'stato'] as const) { const v = f[k].trim(); if (v) q.set(k, v); }
    if (f.senza) q.set('senza_regola', '1');
    try {
      const d = await api.get<{ riepilogo: Riepilogo; righe: RigaT[] }>(`/api/fatturazione/righe?${q}`, 120000);
      setR(d.riepilogo); setRighe(d.righe);
    } catch (e) { setErrore(errMsg(e)); }
    finally { setLoading(false); }
  }, [f, pagina]);
  // Con migliaia di righe il calcolo si fa sul server: si aspetta che l'utente smetta di scrivere.
  useEffect(() => { const t = setTimeout(carica, 400); return () => clearTimeout(t); }, [carica]);

  const pagine = r ? Math.max(1, Math.ceil(r.righe / PAGINA)) : 1;

  return (
    <div className="card !p-0 overflow-hidden">
      <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
        <div><label className="label">Da</label><input type="date" className="input" value={f.from} onChange={e => set('from', e.target.value)} /></div>
        <div><label className="label">A</label><input type="date" className="input" value={f.to} onChange={e => set('to', e.target.value)} /></div>
        <div><label className="label">N. spedizione</label><input className="input" placeholder="Cerca…" value={f.search} onChange={e => set('search', e.target.value)} /></div>
        <div><label className="label">Codice</label><input className="input" placeholder="Cerca…" value={f.articolo} onChange={e => set('articolo', e.target.value)} /></div>
        <div><label className="label">Descrizione articolo</label><input className="input" placeholder="Cerca…" value={f.descart} onChange={e => set('descart', e.target.value)} /></div>
        <div><label className="label">LSA Model</label><input className="input" placeholder="Cerca…" value={f.model} onChange={e => set('model', e.target.value)} /></div>
        <div><label className="label">Commessa</label><input className="input" placeholder="Cerca…" value={f.commessa} onChange={e => set('commessa', e.target.value)} /></div>
        <div><label className="label">Descrizione ordine</label><input className="input" placeholder="Cerca…" value={f.testo} onChange={e => set('testo', e.target.value)} /></div>
        <div><label className="label">Fatturato</label>
          <select className="input" value={f.stato} onChange={e => set('stato', e.target.value as '' | StatoFatt)}>
            {STATI.map(s => <option key={s.v} value={s.v}>{s.l}</option>)}
          </select></div>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={f.senza} onChange={e => set('senza', e.target.checked)} />Solo righe senza regola</label>
      </div>

      {errore && <div className="m-4 rounded-ctl bg-danger-soft p-3 text-sm text-danger">{errore}</div>}
      {r?.troncato && <div className="m-4 rounded-ctl bg-warning-soft p-3 text-sm text-warning">Ci sono più di 20.000 righe con questi filtri: si mostrano solo le più recenti. Restringi il periodo.</div>}

      {r && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-line px-4 py-2 text-sm text-muted">
          <span><span className="font-semibold text-ink-900">{r.righe}</span> righe</span>
          <span>Totale STR stimato: <span className="font-semibold text-ink-900">{eur(r.totale_str)}</span></span>
          <span>Coincide <span className="font-semibold text-success">{r.coincide}</span></span>
          <span>Differisce <span className="font-semibold text-danger">{r.differisce}</span></span>
          <span>Non fatturato <span className="font-semibold text-ink-900">{r.non_fatturato}</span></span>
          <span>Parziale <span className="font-semibold text-warning">{r.parziale}</span></span>
          <span>Non letto <span className="font-semibold text-ink-900">{r.non_letto}</span></span>
          <span title="Solo le righe confrontabili: unica spedizione e quantità fatturata uguale a quella spedita">
            Confrontabili: STR {eur(r.totale_str_confrontabili)} · fatturato {eur(r.totale_fatturato_confrontabili)} · differenza{' '}
            <span className={`font-semibold ${Math.abs(r.differenza_confrontabili) < 0.005 ? 'text-ink-900' : 'text-danger'}`}>{conSegno(r.differenza_confrontabili)}</span>
          </span>
        </div>
      )}

      {loading && !r ? <div className="p-4"><SkeletonTable rows={6} cols={8} /></div>
        : righe.length === 0 && !loading ? <EmptyState title="Nessuna riga con questi filtri" />
        : (
          <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`}>
            <table className="sheet-compact w-full text-sm">
              <thead>
                <tr>
                  <th className="sheet-th">Spedizione</th><th className="sheet-th">Codice</th>
                  <th className="sheet-th">Descrizione articolo</th><th className="sheet-th">LSA Model</th><th className="sheet-th">Commessa</th>
                  <th className="sheet-th">Descrizione ordine</th><th className="sheet-th text-right">Q.tà</th><th className="sheet-th">Regole applicate</th>
                  <th className="sheet-th text-right">Unitario</th><th className="sheet-th text-right">Totale STR</th>
                  <th className="sheet-th text-right">Fatturato</th><th className="sheet-th">Confronto</th>
                </tr>
              </thead>
              <tbody>
                {righe.map(l => (
                  <tr key={`${l.shipment_id}/${l.line_no}`} className="align-top">
                    <td className="sheet-td whitespace-nowrap">
                      <Link href={`/fatturazione/${encodeURIComponent(l.shipment_id)}`} className="font-mono hover:underline">{l.shipment_id}</Link>
                      <div className="text-xs text-muted">{l.shipment_date ?? '–'}</div>
                    </td>
                    <td className="sheet-td font-mono">{l.article_code}</td>
                    <td className="sheet-td">{l.descrizione_articolo || <span className="text-muted">–</span>}</td>
                    <td className="sheet-td">{l.lsa_model || <span className="text-muted">–</span>}</td>
                    <td className="sheet-td font-mono">{l.commessa || <span className="text-muted">–</span>}</td>
                    <td className="sheet-td">{l.descrizione || <span className="text-muted">vuota</span>}</td>
                    <td className="sheet-td text-right">{l.quantity}</td>
                    <td className="sheet-td">
                      {l.regole.length === 0 ? <StatusBadge tone="warning">Nessuna regola</StatusBadge>
                        : l.regole.map((g, i) => <div key={i} className="whitespace-nowrap">{g.nome.trim() || '(senza nome)'}: <span className="font-medium">{eur(g.prezzo)}</span></div>)}
                    </td>
                    <td className="sheet-td text-right">{eur(l.prezzo_str)}</td>
                    <td className="sheet-td text-right font-semibold">{eur(l.totale_riga)}</td>
                    <td className="sheet-td text-right">
                      {l.fatturato.importo == null ? <span className="text-stone-300">–</span>
                        : l.fatturato.stato === 'parziale'
                          ? <span className="italic text-muted" title="Importo dell'intera riga d'ordine, non di questa spedizione">{eur(l.fatturato.importo)}</span>
                          : <span className="font-semibold text-ink-900">{eur(l.fatturato.importo)}</span>}
                    </td>
                    <td className="sheet-td whitespace-nowrap"><StatoCella f={l.fatturato} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

      {r && pagine > 1 && (
        <div className="flex items-center justify-between border-t border-line px-4 py-2 text-sm text-muted">
          <span>Pagina {pagina + 1} di {pagine}</span>
          <span className="flex gap-2">
            <Button disabled={pagina === 0 || loading} onClick={() => setPagina(p => p - 1)}>Precedente</Button>
            <Button disabled={pagina + 1 >= pagine || loading} onClick={() => setPagina(p => p + 1)}>Successiva</Button>
          </span>
        </div>
      )}
    </div>
  );
}
