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
  regole: { nome: string; prezzo: number; listino?: boolean }[]; listino_stato: string | null; colore_stato: string | null; prezzo_str: number; totale_riga: number;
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

const VUOTI = { from: '', to: '', search: '', articolo: '', descart: '', model: '', commessa: '', testo: '', testo_vuoto: '' as '' | 'si' | 'no', commessa_vuota: '' as '' | 'si' | 'no', stato: '' as '' | StatoFatt, regole: '' as '' | 'con' | 'senza' };
// Filtri dentro «Più filtri» (quelli non sempre visibili)
const NASCOSTI = [
  { k: 'search', l: 'N. spedizione' }, { k: 'descart', l: 'Descrizione articolo' },
  { k: 'commessa', l: 'Commessa' }, { k: 'testo', l: 'Descrizione ordine' },
] as const;

function Tessera({ label, n, attiva, onClick, colore = 'text-ink-900' }: { label: string; n: number; attiva: boolean; onClick: () => void; colore?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={attiva}
      className={`rounded-ctl border px-3 py-1.5 text-left transition-colors ${attiva ? 'border-accent bg-accent-soft' : 'border-line hover:bg-stone-50'}`}>
      <span className={`block text-lg font-semibold leading-tight ${colore}`}>{n}</span>
      <span className="block text-xs text-muted">{label}</span>
    </button>
  );
}

/** Tutte le righe di tutte le spedizioni in una tabella sola, con il fatturato letto da BC e il confronto col totale STR stimato. */
export function TabellaRighe() {
  const [f, setF] = useState(VUOTI);
  const [piuFiltri, setPiuFiltri] = useState(false);
  const [pagina, setPagina] = useState(0);
  const [righe, setRighe] = useState<RigaT[]>([]);
  const [r, setR] = useState<Riepilogo | null>(null);
  const [loading, setLoading] = useState(true);
  const [errore, setErrore] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { setF(p => ({ ...p, [k]: v })); setPagina(0); };

  const carica = useCallback(async () => {
    setLoading(true); setErrore(null);
    const q = new URLSearchParams({ limit: String(PAGINA), offset: String(pagina * PAGINA) });
    for (const k of ['from', 'to', 'search', 'articolo', 'descart', 'model', 'commessa', 'testo', 'testo_vuoto', 'commessa_vuota', 'stato', 'regole'] as const) { const v = f[k].trim(); if (v) q.set(k, v); }
    try {
      const d = await api.get<{ riepilogo: Riepilogo; righe: RigaT[] }>(`/api/fatturazione/righe?${q}`, 120000);
      setR(d.riepilogo); setRighe(d.righe);
    } catch (e) { setErrore(errMsg(e)); }
    finally { setLoading(false); }
  }, [f, pagina]);
  // Con migliaia di righe il calcolo si fa sul server: si aspetta che l'utente smetta di scrivere.
  useEffect(() => { const t = setTimeout(carica, 400); return () => clearTimeout(t); }, [carica]);

  const pagine = r ? Math.max(1, Math.ceil(r.righe / PAGINA)) : 1;
  const nNascosti = NASCOSTI.filter(x => f[x.k].trim()).length + (f.testo_vuoto ? 1 : 0) + (f.commessa_vuota ? 1 : 0);
  const filtrato = Object.values(f).some(v => v.trim());
  const scegliStato = (v: StatoFatt) => set('stato', f.stato === v ? '' : v);

  return (
    <div className="card !p-0 overflow-hidden">
      <div className="space-y-3 border-b border-line p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div><label className="label">Da</label><input type="date" className="input" value={f.from} onChange={e => set('from', e.target.value)} /></div>
          <div><label className="label">A</label><input type="date" className="input" value={f.to} onChange={e => set('to', e.target.value)} /></div>
          <div><label className="label">Codice articolo</label><input className="input" placeholder="Cerca…" value={f.articolo} onChange={e => set('articolo', e.target.value)} /></div>
          <div><label className="label">Modello</label><input className="input" placeholder="LSA Model…" value={f.model} onChange={e => set('model', e.target.value)} /></div>
          <div className="w-48"><label className="label">Regole</label>
            <select className="input" value={f.regole} onChange={e => set('regole', e.target.value as '' | 'con' | 'senza')}>
              <option value="">Tutte</option><option value="senza">Righe senza regole</option><option value="con">Righe con regole</option>
            </select></div>
          <div className="w-44"><label className="label">Fatturato</label>
            <select className="input" value={f.stato} onChange={e => set('stato', e.target.value as '' | StatoFatt)}>
              {STATI.map(s => <option key={s.v} value={s.v}>{s.l}</option>)}
            </select></div>
          <button type="button" onClick={() => setPiuFiltri(v => !v)} aria-expanded={piuFiltri} className="btn-secondary text-sm">
            Più filtri{nNascosti > 0 && <span className="ml-1.5 rounded-full bg-accent-soft px-1.5 text-xs font-semibold text-accent-ink">{nNascosti}</span>}
          </button>
          {filtrato && <Button onClick={() => { setF(VUOTI); setPagina(0); }}>Azzera filtri</Button>}
        </div>
        {piuFiltri && (
          <div className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
            {NASCOSTI.map(x => (
              <div key={x.k}><label className="label">{x.l}</label><input className="input" placeholder="Cerca…" value={f[x.k]} onChange={e => set(x.k, e.target.value)} /></div>
            ))}
            <div><label className="label">Descrizione ordine: vuota?</label>
              <select className="input" value={f.testo_vuoto} onChange={e => set('testo_vuoto', e.target.value as '' | 'si' | 'no')}>
                <option value="">Tutte</option><option value="si">Solo vuote</option><option value="no">Solo compilate</option>
              </select></div>
            <div><label className="label">Commessa: vuota?</label>
              <select className="input" value={f.commessa_vuota} onChange={e => set('commessa_vuota', e.target.value as '' | 'si' | 'no')}>
                <option value="">Tutte</option><option value="si">Solo vuote</option><option value="no">Solo compilate</option>
              </select></div>
          </div>
        )}
      </div>

      {errore && <div className="m-4 rounded-ctl bg-danger-soft p-3 text-sm text-danger">{errore}</div>}
      {r?.troncato && <div className="m-4 rounded-ctl bg-warning-soft p-3 text-sm text-warning">Ci sono più di 20.000 righe con questi filtri: si mostrano solo le più recenti. Restringi il periodo.</div>}

      {r && (
        <div className="border-b border-line px-4 py-3">
          <div className="flex flex-wrap items-stretch gap-2">
            <Tessera label="Righe" n={r.coincide + r.differisce + r.non_fatturato + r.parziale + r.non_letto} attiva={!f.stato} onClick={() => set('stato', '')} />
            <Tessera label="Coincide" n={r.coincide} colore="text-success" attiva={f.stato === 'coincide'} onClick={() => scegliStato('coincide')} />
            <Tessera label="Differisce" n={r.differisce} colore="text-danger" attiva={f.stato === 'differisce'} onClick={() => scegliStato('differisce')} />
            <Tessera label="Non fatturato" n={r.non_fatturato} attiva={f.stato === 'non_fatturato'} onClick={() => scegliStato('non_fatturato')} />
            <Tessera label="Parziale" n={r.parziale} colore="text-warning" attiva={f.stato === 'parziale'} onClick={() => scegliStato('parziale')} />
            <Tessera label="Non letto" n={r.non_letto} attiva={f.stato === 'non_letto'} onClick={() => scegliStato('non_letto')} />
            <div className="ml-auto self-center text-right text-sm text-muted">
              <div>Totale STR stimato <span className="ml-1 text-lg font-semibold text-ink-900">{eur(r.totale_str)}</span></div>
              <div title="Solo le righe confrontabili: unica spedizione e quantità fatturata uguale a quella spedita">
                Confrontabili: STR {eur(r.totale_str_confrontabili)} · fatturato {eur(r.totale_fatturato_confrontabili)} · differenza{' '}
                <span className={`font-semibold ${Math.abs(r.differenza_confrontabili) < 0.005 ? 'text-ink-900' : 'text-danger'}`}>{conSegno(r.differenza_confrontabili)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {loading && !r ? <div className="p-4"><SkeletonTable rows={6} cols={9} /></div>
        : righe.length === 0 && !loading ? <EmptyState title="Nessuna riga con questi filtri" />
        : (
          <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="sheet-th">Spedizione</th><th className="sheet-th">Articolo</th><th className="sheet-th">Commessa</th>
                  <th className="sheet-th">Descrizione ordine</th><th className="sheet-th text-right">Q.tà</th><th className="sheet-th">Regole applicate</th>
                  <th className="sheet-th text-right">Totale STR</th><th className="sheet-th text-right">Fatturato</th><th className="sheet-th">Confronto</th>
                </tr>
              </thead>
              <tbody>
                {righe.map(l => (
                  <tr key={`${l.shipment_id}/${l.line_no}`} className="align-top hover:bg-stone-50">
                    <td className="sheet-td whitespace-nowrap">
                      <Link href={`/fatturazione/${encodeURIComponent(l.shipment_id)}`} className="font-medium text-ink-900 hover:underline">{l.shipment_id}</Link>
                      <div className="text-xs text-muted">{l.shipment_date ?? '–'}</div>
                    </td>
                    <td className="sheet-td">
                      <div className="font-medium text-ink-900">{l.article_code}</div>
                      {(l.descrizione_articolo || l.lsa_model) && <div className="text-xs text-muted">{[l.descrizione_articolo, l.lsa_model].filter(Boolean).join(' · ')}</div>}
                    </td>
                    <td className="sheet-td whitespace-nowrap">{l.commessa || <span className="text-stone-300">–</span>}</td>
                    <td className="sheet-td">{l.descrizione || <span className="text-stone-300">–</span>}</td>
                    <td className="sheet-td text-right">{l.quantity}</td>
                    <td className="sheet-td">
                      {l.regole.length === 0 ? <StatusBadge tone="warning">Nessuna regola</StatusBadge>
                        : l.regole.map((g, i) => <div key={i} className="whitespace-nowrap text-muted">{g.nome.trim() || '(senza nome)'} <span className="font-medium text-ink-900">{eur(g.prezzo)}</span>{g.listino && <span className="ml-1 text-xs" title="Prezzo letto da BC (listino o colore) alla data di spedizione">· BC</span>}</div>)}
                      {l.colore_stato === 'ambiguo' && <div title="BC dà più colori con la stessa priorità e importi diversi: vale la regola Colore"><StatusBadge tone="warning">Colore ambiguo</StatusBadge></div>}
                      {(l.listino_stato === 'scaduto' || l.listino_stato === 'ambiguo') && <div title={l.listino_stato === 'scaduto' ? 'Il listino BC ha prezzi per questo cliente ma nessuno valido alla data di spedizione: vale la regola' : 'Il listino BC ha più prezzi diversi validi alla stessa data: vale la regola'}><StatusBadge tone="warning">{l.listino_stato === 'scaduto' ? 'Listino scaduto' : 'Listino ambiguo'}</StatusBadge></div>}
                    </td>
                    <td className="sheet-td text-right whitespace-nowrap">
                      <div className="font-semibold text-ink-900">{eur(l.totale_riga)}</div>
                      {l.quantity !== 1 && <div className="text-xs text-muted">{eur(l.prezzo_str)} cad.</div>}
                    </td>
                    <td className="sheet-td text-right whitespace-nowrap">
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
