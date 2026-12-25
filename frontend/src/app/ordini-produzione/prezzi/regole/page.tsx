'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import { catalogoApi } from '@/lib/ferrari-catalogo';
import { euro, prezziApi, type Condizione, type RegolaPrezzo, type RegolaPrezzoInput } from '@/lib/ordini-prezzi';
import { Errore } from '@/components/ferrari/Comuni';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useConfirmDialog } from '@/components/ui/PromptDialog';
import { FilterBar } from '@/components/ui/FilterBar';

// Regole di prezzo (prova): articolo + condizioni sui valori dei componenti (es. Colore = ROSSO) → prezzo. I prezzi di tutte le regole che
// coincidono si sommano, come nella fatturazione di oggi. Non c'è testo da cercare: si usano i valori che già leggono le regole di Ordini produzione.
const VUOTA: RegolaPrezzoInput = { nome: '', attiva: true, article_code: '*', componente: null, condizioni: [], prezzo: 0 };
const lista = (t: string): string[] => t.split(/\s*(?:,|;|\bo\b|\|)\s*/i).map(x => x.trim()).filter(Boolean);

function Editor({ regola, componenti, puoModificare, onSalva, onElimina }: {
  regola: RegolaPrezzo | null; componenti: string[]; puoModificare: boolean;
  onSalva: (r: RegolaPrezzoInput) => Promise<void>; onElimina?: () => Promise<void>;
}) {
  const [r, setR] = useState<RegolaPrezzoInput>(regola ? { ...regola } : VUOTA);
  const [prezzo, setPrezzo] = useState(regola ? String(regola.prezzo) : '');
  const [errore, setErrore] = useState<string | null>(null);
  const [occupato, setOccupato] = useState(false);
  const { confirm, dialog } = useConfirmDialog();
  const set = (x: Partial<RegolaPrezzoInput>) => setR(v => ({ ...v, ...x }));
  const setCond = (i: number, c: Partial<Condizione>) => set({ condizioni: r.condizioni.map((x, j) => (j === i ? { ...x, ...c } : x)) });
  const esegui = async (f: () => Promise<void>) => {
    setOccupato(true); setErrore(null);
    try { await f(); } catch (e) { setErrore((e as Error).message); } finally { setOccupato(false); }
  };
  const num = Number(prezzo.replace(',', '.'));
  const valido = prezzo.trim() !== '' && Number.isFinite(num);
  return (
    <div className="space-y-4 border-t border-line bg-stone-50 p-4 text-sm">
      <Errore messaggio={errore} />
      <div className="grid gap-3 md:grid-cols-4">
        <label>Nome<input className="input" value={r.nome} disabled={!puoModificare} onChange={e => set({ nome: e.target.value })} placeholder="Spoiler rosso" /></label>
        <label>Articolo («*» = tutti)<input className="input" value={r.article_code} disabled={!puoModificare} onChange={e => set({ article_code: e.target.value.toUpperCase() || '*' })} /></label>
        <label>Componente (facoltativo)
          <select className="input" value={r.componente ?? ''} disabled={!puoModificare} onChange={e => set({ componente: e.target.value || null })}>
            <option value="">quello dell&apos;articolo</option>
            {[...new Set([...componenti, ...(r.componente ? [r.componente] : [])])].map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label>Prezzo (€)<input className="input" inputMode="decimal" value={prezzo} disabled={!puoModificare} onChange={e => setPrezzo(e.target.value)} /></label>
      </div>
      <div className="rounded-ctl border border-line bg-white p-3">
        <div className="mb-2 font-semibold">Quando vale (tutte le condizioni insieme; nessuna = prezzo base)</div>
        {r.condizioni.map((c, i) => (
          <div key={i} className="mb-2 flex flex-wrap items-end gap-2">
            <label className="w-48">Come si chiama nel componente<input className="input" value={c.etichetta} disabled={!puoModificare} onChange={e => setCond(i, { etichetta: e.target.value })} placeholder="Colore" /></label>
            <label className="min-w-64 flex-1">Valori (separati da «o»)<input className="input" value={c.valori.join(' o ')} disabled={!puoModificare} onChange={e => setCond(i, { valori: lista(e.target.value) })} placeholder="ROSSO o NERO" /></label>
            {puoModificare && <button type="button" className="btn-secondary" onClick={() => set({ condizioni: r.condizioni.filter((_, j) => j !== i) })}>Togli</button>}
          </div>
        ))}
        {r.condizioni.length < 3 && puoModificare && <button type="button" className="btn-secondary" onClick={() => set({ condizioni: [...r.condizioni, { etichetta: '', valori: [] }] })}>+ Aggiungi condizione</button>}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
        <label className="flex items-center gap-2"><input type="checkbox" checked={r.attiva} disabled={!puoModificare} onChange={e => set({ attiva: e.target.checked })} /> Attiva</label>
        <div className="flex-1" />
        {puoModificare && onElimina && <button type="button" className="btn-secondary" disabled={occupato} onClick={async () => { if (await confirm({ title: 'Eliminare la regola?', confirmLabel: 'Elimina', danger: true })) void esegui(onElimina); }}>Elimina</button>}
        {puoModificare && <button type="button" className="btn-primary" disabled={occupato || !valido || !r.nome.trim()} onClick={() => void esegui(() => onSalva({ ...r, prezzo: num }))}>Salva</button>}
      </div>
      {dialog}
    </div>
  );
}

export default function RegolePrezzoPage() {
  const { canView, canManage } = useAuth();
  const puoModificare = canManage('fatturazione');
  const [regole, setRegole] = useState<RegolaPrezzo[] | null>(null);
  const [nomi, setNomi] = useState<string[]>([]);
  const [aperta, setAperta] = useState<number | 'nuova' | null>(null);
  const [q, setQ] = useState('');
  const [errore, setErrore] = useState<string | null>(null);

  const carica = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([prezziApi.regole(), catalogoApi.elenco()]);
      setRegole(r);
      setNomi([...new Set(c.voci.filter(v => v.stato === 'approvata').map(v => v.nome))].sort((a, b) => a.localeCompare(b)));
      setErrore(null);
    } catch (e) { setErrore((e as Error).message); }
  }, []);
  useEffect(() => { if (canView('fatturazione')) void carica(); }, [carica, canView]);

  const filtrate = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (regole ?? []).filter(r => !t || [r.nome, r.article_code, r.componente ?? '', ...r.condizioni.flatMap(c => [c.etichetta, ...c.valori])].join(' ').toLowerCase().includes(t));
  }, [regole, q]);

  if (!canView('fatturazione')) {
    return (
      <div>
        <PageHeader title="Regole di prezzo (prova)" />
        <OrdiniNav />
        <div className="card"><EmptyState title="Serve il permesso «Fatturazione»" hint="I prezzi si vedono solo con il permesso del modulo Fatturazione." /></div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Regole di prezzo (prova)" description="Valori dei componenti → prezzo"
        actions={(<>
          <Link href="/ordini-produzione/prezzi" className="btn-secondary">Confronto</Link>
          {puoModificare && <button className="btn-primary" onClick={() => setAperta('nuova')}>Nuova regola di prezzo</button>}
        </>)} />
      <Errore messaggio={errore} />
      <OrdiniNav />
      {aperta === 'nuova' && (
        <div className="card mb-4 overflow-hidden !p-0">
          <Editor regola={null} componenti={nomi} puoModificare={puoModificare} onSalva={async v => { await prezziApi.crea(v); setAperta(null); await carica(); }} />
        </div>
      )}
      <div className="card overflow-hidden !p-0">
        <FilterBar className="border-b border-line">
          <input className="input col-span-2" placeholder="Cerca (articolo, componente, valore)…" aria-label="Cerca nelle regole di prezzo" value={q} onChange={e => setQ(e.target.value)} />
        </FilterBar>
      {!regole ? <div><EmptyState title="Carico…" /></div>
        : filtrate.length === 0 ? <div><EmptyState title="Nessuna regola di prezzo" action={puoModificare && <button type="button" className="btn-primary" onClick={() => setAperta('nuova')}>Nuova regola di prezzo</button>} /></div>
          : (
            <div>
              {filtrate.map(r => (
                <div key={r.id} className="border-t border-line first:border-t-0">
                  <button type="button" className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left hover:bg-stone-50" onClick={() => setAperta(aperta === r.id ? null : r.id)}>
                    <span className="font-semibold">{r.nome}</span>
                    <span className="text-muted">{r.article_code}{r.componente ? ` · ${r.componente}` : ''}</span>
                    <span className="flex flex-wrap gap-1">{r.condizioni.map((c, i) => <span key={i} className="rounded-full bg-stone-100 px-2 py-0.5 text-xs">{c.etichetta}: {c.valori.join(' o ')}</span>)}</span>
                    <span className="flex-1" />
                    <b>{euro(r.prezzo)}</b>
                    <StatusBadge tone={r.attiva ? 'success' : 'neutral'}>{r.attiva ? 'attiva' : 'spenta'}</StatusBadge>
                  </button>
                  {aperta === r.id && (
                    <Editor regola={r} componenti={nomi} puoModificare={puoModificare}
                      onSalva={async v => { await prezziApi.salva(r.id, v); await carica(); }}
                      onElimina={async () => { await prezziApi.elimina(r.id); setAperta(null); await carica(); }} />
                  )}
                </div>
              ))}
            </div>
          )}
      </div>
    </div>
  );
}
