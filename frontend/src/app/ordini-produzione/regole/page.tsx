'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { catalogoApi } from '@/lib/ferrari-catalogo';
import { ETICHETTA_ORIGINE, regoleApi, type ComponentiCommessa, type Regola, type RegolaInput, type Valore } from '@/lib/ordini-regole';
import { Errore } from '@/components/ferrari/Comuni';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusBadge } from '@/components/ui/StatusBadge';

// «Ordini produzione» → Regole: una regola si scrive UNA volta e si assegna a uno o piu' componenti.
// «Nella scheda»: quali sigle leggere e cosa (valore / descrizione / presenza), niente distanza in caratteri.
// «Nella nota»: da 1 a 3 passi con distanza in caratteri; «@COLORI» = gruppo di valori; «PAROL*» = prefisso.
// Il prezzo non e' qui: le regole di fatturazione sono un passo a parte.

const VUOTA: RegolaInput = {
  nome: '', attiva: true, modello: '*', etichetta: '', componenti: [], scheda: null, nota: null, se_no: null,
};
const lista = (t: string): string[] => t.split(/\s*(?:,|;|\bo\b|\|)\s*/i).map(x => x.trim()).filter(Boolean);
const testoLista = (v: string[]): string => v.join(' o ');

function Editor({ regola, nomiComponenti, puoModificare, onSalva, onElimina }: {
  regola: Regola | null; nomiComponenti: string[]; puoModificare: boolean;
  onSalva: (r: RegolaInput) => Promise<void>; onElimina?: () => Promise<void>;
}) {
  const [r, setR] = useState<RegolaInput>(regola ? { ...regola } : VUOTA);
  const [commessa, setCommessa] = useState('');
  const [prova, setProva] = useState<ComponentiCommessa | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [occupato, setOccupato] = useState(false);
  const set = (x: Partial<RegolaInput>) => setR(v => ({ ...v, ...x }));
  const sigle = r.scheda ? testoLista(r.scheda.sigle) : '';
  const passi = r.nota?.passi ?? [];
  const setPasso = (i: number, p: Partial<{ cerca: string[]; finestra: number | null }>) =>
    set({ nota: { tutti: r.nota?.tutti ?? false, passi: passi.map((x, j) => (j === i ? { ...x, ...p } : x)) } });

  const esegui = async (f: () => Promise<void>) => {
    setOccupato(true); setErrore(null);
    try { await f(); } catch (e) { setErrore((e as Error).message); } finally { setOccupato(false); }
  };
  const input = 'input';
  return (
    <div className="space-y-4 border-t border-line bg-stone-50 p-4 text-sm">
      <Errore messaggio={errore} />
      <div className="grid gap-3 md:grid-cols-3">
        <label>Nome della regola<input className={input} value={r.nome} disabled={!puoModificare} onChange={e => set({ nome: e.target.value })} placeholder="Colore spoiler" /></label>
        <label>Come si chiama nel componente<input className={input} value={r.etichetta} disabled={!puoModificare} onChange={e => set({ etichetta: e.target.value })} placeholder="Colore" /></label>
        <label>Modello («*» = tutti)<input className={input} value={r.modello} disabled={!puoModificare} onChange={e => set({ modello: e.target.value.trim() || '*' })} /></label>
      </div>

      <div>
        <div className="mb-1 font-semibold">Va in questi componenti</div>
        <div className="flex flex-wrap gap-2">
          {[...new Set([...nomiComponenti, ...r.componenti])].map(n => {
            const on = r.componenti.some(x => x.toLowerCase() === n.toLowerCase());
            return (
              <button key={n} type="button" disabled={!puoModificare}
                className={`rounded-full border px-3 py-1 ${on ? 'border-ink-800 bg-ink-800 text-white' : 'border-line bg-white text-muted hover:bg-stone-100'}`}
                onClick={() => set({ componenti: on ? r.componenti.filter(x => x.toLowerCase() !== n.toLowerCase()) : [...r.componenti, n] })}>{n}</button>
            );
          })}
          {nomiComponenti.length === 0 && <span className="text-muted">Nessun componente approvato: crealo nel Catalogo componenti.</span>}
        </div>
      </div>

      <div className="rounded-ctl border border-line bg-white p-3">
        <label className="flex items-center gap-2 font-semibold">
          <input type="checkbox" checked={!!r.scheda} disabled={!puoModificare} onChange={e => set({ scheda: e.target.checked ? { sigle: [], leggi: 'valore' } : null })} /> Nella scheda
        </label>
        {r.scheda && (
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            <label>Sigle (separate da «o»)<input className={input} value={sigle} disabled={!puoModificare} placeholder="BIC1 o BIC2"
              onChange={e => set({ scheda: { ...r.scheda!, sigle: lista(e.target.value.toUpperCase()) } })} /></label>
            <label>Cosa leggere
              <select className={input} value={r.scheda.leggi} disabled={!puoModificare} onChange={e => set({ scheda: { ...r.scheda!, leggi: e.target.value as 'valore' } })}>
                <option value="valore">Il valore (e il testo libero)</option>
                <option value="descrizione">La descrizione della sigla</option>
                <option value="presenza">Solo se c&apos;è (Sì)</option>
              </select>
            </label>
          </div>
        )}
      </div>

      <div className="rounded-ctl border border-line bg-white p-3">
        <label className="flex items-center gap-2 font-semibold">
          <input type="checkbox" checked={!!r.nota} disabled={!puoModificare}
            onChange={e => set({ nota: e.target.checked ? { tutti: false, passi: [{ cerca: [], finestra: null }] } : null })} /> Nella nota
        </label>
        {r.nota && (
          <div className="mt-2 space-y-2">
            {passi.map((p, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <span className="w-16 text-muted">{i === 0 ? 'Cerca' : 'Poi'}</span>
                <label className="min-w-64 flex-1">Parole (separate da «o»; @COLORI = gruppo; PAROL* = prefisso)
                  <input className={input} value={testoLista(p.cerca)} disabled={!puoModificare} onChange={e => setPasso(i, { cerca: lista(e.target.value) })} /></label>
                <label className="w-40">{i === 0 ? 'Entro (caratteri)' : 'A non più di (caratteri)'}
                  <input className={input} inputMode="numeric" value={p.finestra ?? ''} disabled={!puoModificare} placeholder="ovunque"
                    onChange={e => setPasso(i, { finestra: /^\d+$/.test(e.target.value) ? Number(e.target.value) : null })} /></label>
                {passi.length > 1 && puoModificare && <button type="button" className="btn-secondary" onClick={() => set({ nota: { ...r.nota!, passi: passi.filter((_, j) => j !== i) } })}>Togli</button>}
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-4">
              {passi.length < 3 && !r.nota.tutti && puoModificare && <button type="button" className="btn-secondary" onClick={() => set({ nota: { ...r.nota!, passi: [...passi, { cerca: [], finestra: 10 }] } })}>+ Aggiungi passo</button>}
              <label className="flex items-center gap-2"><input type="checkbox" checked={r.nota.tutti} disabled={!puoModificare || passi.length > 1}
                onChange={e => set({ nota: { ...r.nota!, tutti: e.target.checked } })} /> Tutti i valori trovati (es. i colori di una livrea; solo con 1 passo)</label>
            </div>
          </div>
        )}
      </div>

      <label className="block">Se non lo trova, metti (facoltativo)
        <input className={`${input} md:w-72`} value={r.se_no ?? ''} disabled={!puoModificare} onChange={e => set({ se_no: e.target.value || null })} placeholder="Standard" /></label>

      <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
        <label>Prova su una commessa<input className={`${input} !w-40`} value={commessa} onChange={e => setCommessa(e.target.value)} placeholder="307177" /></label>
        <button type="button" className="btn-secondary" disabled={occupato || !commessa.trim()}
          onClick={() => void esegui(async () => setProva(await regoleApi.prova(r, commessa.trim())))}>Prova</button>
        <div className="flex-1" />
        {puoModificare && onElimina && <button type="button" className="btn-secondary" disabled={occupato} onClick={() => { if (window.confirm('Eliminare la regola?')) void esegui(onElimina); }}>Elimina</button>}
        {puoModificare && <button type="button" className="btn-primary" disabled={occupato} onClick={() => void esegui(() => onSalva(r))}>Salva</button>}
      </div>
      {prova && (
        <div className="rounded-ctl border border-line bg-white p-3">
          {!prova.ha_scheda && <p className="text-muted">Nessuna scheda per questa commessa.</p>}
          {prova.componenti.length === 0 && <p className="text-muted">Niente trovato (controlla componenti, sigle e parole; la commessa ha {prova.n_ordini} articoli d&apos;ordine).</p>}
          {prova.componenti.map(k => (
            <div key={k.componente}><b>{k.componente}</b>{k.voci.map((v, i) => (
              <div key={i} className="ml-4 flex flex-wrap gap-2">{v.etichetta}: scheda «{v.scheda.join(' + ') || '—'}» · nota «{v.nota.join(' + ') || '—'}» <StatusBadge tone={v.origine === 'non coincide' ? 'danger' : v.origine === 'scheda+nota' ? 'success' : 'neutral'}>{ETICHETTA_ORIGINE[v.origine]}</StatusBadge></div>
            ))}</div>
          ))}
        </div>
      )}
    </div>
  );
}

/** «Colori e varianti»: una riga «GRUPPO: come si scrive = valore unico». Le regole li usano con @GRUPPO. */
function Valori({ puoModificare }: { puoModificare: boolean }) {
  const [testo, setTesto] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  useEffect(() => { regoleApi.valori().then(v => setTesto(v.map(x => `${x.gruppo}: ${x.alias} = ${x.valore}`).join('\n'))).catch(e => setErrore((e as Error).message)); }, []);
  async function salva() {
    setErrore(null); setMsg(null);
    const valori: Valore[] = [];
    for (const [i, riga] of (testo ?? '').split('\n').entries()) {
      if (!riga.trim()) continue;
      const m = /^\s*([^:=]+?)\s*:\s*([^=]+?)\s*=\s*(.+?)\s*$/.exec(riga);
      if (!m) { setErrore(`Riga ${i + 1} non valida: scrivi «COLORI: ROSSO CORSA = ROSSO»`); return; }
      valori.push({ gruppo: m[1]!, alias: m[2]!, valore: m[3]! });
    }
    try { await regoleApi.salvaValori(valori); setMsg(`${valori.length} valori salvati.`); } catch (e) { setErrore((e as Error).message); }
  }
  return (
    <div className="card mt-6">
      <h2 className="mb-1 font-semibold">Colori e varianti</h2>
      <p className="mb-2 text-sm text-muted">Una riga per ogni modo di scrivere: <code>COLORI: ROSSO CORSA = ROSSO</code>. Nelle regole si usa <code>@COLORI</code>: scheda e nota, scritte in modo diverso, danno lo stesso valore.</p>
      <Errore messaggio={errore} />
      {testo === null ? <p className="text-muted">Carico…</p> : (
        <textarea className="input h-40 font-mono text-xs" value={testo} disabled={!puoModificare} onChange={e => setTesto(e.target.value)} />
      )}
      <div className="mt-2 flex items-center gap-3">
        {puoModificare && <button className="btn-primary" onClick={() => void salva()}>Salva valori</button>}
        {msg && <span className="text-sm text-success">{msg}</span>}
      </div>
    </div>
  );
}

export default function RegolePage() {
  const { canManage } = useAuth();
  const puoModificare = canManage('ferrari_schede');
  const [regole, setRegole] = useState<Regola[] | null>(null);
  const [nomi, setNomi] = useState<string[]>([]);
  const [aperta, setAperta] = useState<number | 'nuova' | null>(null);
  const [q, setQ] = useState('');
  const [errore, setErrore] = useState<string | null>(null);

  const carica = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([regoleApi.elenco(), catalogoApi.elenco()]);
      setRegole(r);
      setNomi([...new Set(c.voci.filter(v => v.stato === 'approvata').map(v => v.nome))].sort((a, b) => a.localeCompare(b)));
      setErrore(null);
    } catch (e) { setErrore((e as Error).message); }
  }, []);
  useEffect(() => { void carica(); }, [carica]);

  const filtrate = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (regole ?? []).filter(r => !t || [r.nome, r.etichetta, ...r.componenti, ...(r.scheda?.sigle ?? []), ...(r.nota?.passi.flatMap(p => p.cerca) ?? [])].join(' ').toLowerCase().includes(t));
  }, [regole, q]);

  const riga = (r: Regola) => (
    <div key={r.id} className="border-t border-line first:border-t-0">
      <button type="button" className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left hover:bg-stone-50" onClick={() => setAperta(aperta === r.id ? null : r.id)}>
        <span className="font-semibold">{r.nome}</span>
        <span className="text-muted">{r.etichetta}</span>
        <span className="flex flex-wrap gap-1">{r.componenti.map(c => <span key={c} className="rounded-full bg-stone-100 px-2 py-0.5 text-xs">{c}</span>)}</span>
        <span className="flex-1" />
        {r.scheda && <StatusBadge tone="neutral">scheda</StatusBadge>}
        {r.nota && <StatusBadge tone="neutral">nota</StatusBadge>}
        <StatusBadge tone={r.attiva ? 'success' : 'neutral'}>{r.attiva ? 'attiva' : 'spenta'}</StatusBadge>
      </button>
      {aperta === r.id && (
        <Editor regola={r} nomiComponenti={nomi} puoModificare={puoModificare}
          onSalva={async v => { await regoleApi.salva(r.id, v); await carica(); }}
          onElimina={async () => { await regoleApi.elimina(r.id); setAperta(null); await carica(); }} />
      )}
    </div>
  );

  return (
    <div>
      <PageHeader title="Ordini produzione" description="Regole: si scrivono una volta e si assegnano ai componenti"
        actions={puoModificare && <button className="btn-primary" onClick={() => setAperta('nuova')}>Nuova regola</button>} />
      <Errore messaggio={errore} />
      <OrdiniNav />
      <div className="d-print-none mb-4"><input className="input !w-72" placeholder="Cerca (sigla, parola, componente)…" value={q} onChange={e => setQ(e.target.value)} /></div>
      {aperta === 'nuova' && (
        <div className="card mb-4 overflow-hidden !p-0">
          <Editor regola={null} nomiComponenti={nomi} puoModificare={puoModificare}
            onSalva={async v => { await regoleApi.crea(v); setAperta(null); await carica(); }} />
        </div>
      )}
      {!regole ? <div className="card"><EmptyState title="Carico…" /></div>
        : filtrate.length === 0 ? <div className="card"><EmptyState title="Nessuna regola" hint={puoModificare ? 'Crea la prima con «Nuova regola».' : undefined} /></div>
          : <div className="card overflow-hidden !p-0">{filtrate.map(riga)}</div>}
      <Valori puoModificare={puoModificare} />
    </div>
  );
}
