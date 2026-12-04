'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { letturaApi, MAX_PASSI, type Passo, type RegolaLettura } from '@/lib/ferrari-lettura';
import { Errore } from '@/components/ferrari/Comuni';
import { SkeletonTable } from '@/components/ui/Skeleton';

// Regole di lettura: una riga = una regola. CERCA: fino a 3 parole una dopo l'altra, ognuna con la sua distanza (come in fatturazione).
// ALLORA (se si trova): aggiungi ai componenti la parola letta o un testo fisso. ALTRIMENTI (se non c'e' la prima parola): un testo fisso.
// Le stesse regole leggono la scheda e la descrizione degli ordini:
// «Scheda» e «Ordine» dicono dove vale ognuna. Nella scheda, se la prima parola e' la sigla di una riga, il resto si legge nelle celle
// di quella riga (senza distanza); la distanza vale per il testo libero e per la descrizione degli ordini.

interface Forma {
  nome: string; modello: string; c: string[]; d: string[];
  aComp: string; cosa: string; testo: string;              // cosa: 'ultima' | '1' | '2' | '3' | 'fisso'
  elseComp: string; elseTesto: string;
  su_scheda: boolean; su_ordine: boolean;
}
const VUOTA: Forma = { nome: '', modello: '*', c: ['', '', ''], d: ['', '', ''], aComp: '', cosa: 'ultima', testo: '', elseComp: '', elseTesto: '', su_scheda: true, su_ordine: true };
type Riga = RegolaLettura & { k: number };
let contatore = 0;

const parole = (t: string) => t.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
const distanza = (t: string): number | null => { const n = parseInt(t, 10); return Number.isInteger(n) && n > 0 ? Math.min(n, 1000) : null; };
const impronta = (rs: Riga[]) => JSON.stringify(rs.map(r => ({ ...r, k: undefined, id: undefined })));

function formaDa(r: RegolaLettura): Forma {
  const c = (i: number) => r.passi[i]?.cerca.join(', ') ?? '';
  const d = (i: number) => (r.passi[i]?.finestra != null ? String(r.passi[i]!.finestra) : '');
  const v = r.allora.valore;
  return {
    nome: r.nome, modello: r.modello, c: [c(0), c(1), c(2)], d: [d(0), d(1), d(2)],
    aComp: r.allora.componenti.join(', '), cosa: v.tipo === 'fisso' ? 'fisso' : v.passo ? String(v.passo) : 'ultima', testo: v.tipo === 'fisso' ? v.testo : '',
    elseComp: r.altrimenti?.componenti.join(', ') ?? '', elseTesto: r.altrimenti?.testo ?? '', su_scheda: r.su_scheda, su_ordine: r.su_ordine,
  };
}

const elenco = (t: string) => [...new Set(t.split(',').map(x => x.trim()).filter(Boolean))];

/** La regola da salvare, o un messaggio d'errore. Le colonne vuote si compattano: ogni parola porta con se' la sua distanza. */
function regolaDa(f: Forma, attiva: boolean): { regola: RegolaLettura } | { errore: string } {
  const colonne = Array.from({ length: MAX_PASSI }, (_, i) => i).filter(i => parole(f.c[i]!).length > 0);
  if (colonne.length === 0) return { errore: 'Indica almeno una parola da cercare' };
  if (!f.nome.trim()) return { errore: 'Dai un nome alla regola' };
  const aComp = elenco(f.aComp);
  if (aComp.length === 0) return { errore: 'ALLORA: indica almeno un componente' };
  if (!f.su_scheda && !f.su_ordine) return { errore: 'La regola deve valere per la scheda o per l\'ordine' };
  let valore: RegolaLettura['allora']['valore'];
  if (f.cosa === 'fisso') {
    if (!f.testo.trim()) return { errore: 'ALLORA: scrivi il testo da aggiungere' };
    valore = { tipo: 'fisso', testo: f.testo.trim() };
  } else if (f.cosa === 'ultima') valore = { tipo: 'letta', passo: null };
  else {
    const pos = colonne.indexOf(parseInt(f.cosa, 10) - 1);
    if (pos < 0) return { errore: 'La parola da leggere deve essere una colonna compilata' };
    valore = { tipo: 'letta', passo: pos + 1 };
  }
  const eComp = elenco(f.elseComp);
  if ((eComp.length > 0) !== (f.elseTesto.trim() !== '')) return { errore: 'ALTRIMENTI: servono il componente e il testo (o lasciali vuoti)' };
  const passi: Passo[] = colonne.map(i => ({ cerca: parole(f.c[i]!), finestra: distanza(f.d[i]!) }));
  return {
    regola: {
      nome: f.nome.trim(), attiva, modello: f.modello || '*', passi, allora: { componenti: aComp, valore },
      altrimenti: eComp.length > 0 ? { componenti: eComp, testo: f.elseTesto.trim() } : null, su_scheda: f.su_scheda, su_ordine: f.su_ordine,
    },
  };
}

const descriviValore = (r: RegolaLettura) => {
  const v = r.allora.valore;
  return v.tipo === 'fisso' ? `«${v.testo}»` : v.passo ? `la parola di Cerca ${v.passo}` : 'la parola letta (l\'ultima)';
};
const testoPasso = (p?: Passo) => (p ? `${p.finestra != null ? `≤${p.finestra} · ` : ''}${p.cerca.join(', ')}` : '');

export function LetturaRegole({ puoModificare }: { puoModificare: boolean }) {
  const [righe, setRighe] = useState<Riga[] | null>(null);
  const [salvate, setSalvate] = useState('');
  const [modelli, setModelli] = useState<string[]>([]);
  const [componenti, setComponenti] = useState<string[]>([]);
  const [nuova, setNuova] = useState<Forma>(VUOTA);
  const [edit, setEdit] = useState<{ k: number; f: Forma } | null>(null);
  const [erroreForm, setErroreForm] = useState<string | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [occupato, setOccupato] = useState(false);
  const [fTesto, setFTesto] = useState('');
  const [conAltrimenti, setConAltrimenti] = useState(false);          // «Altrimenti» e' facoltativo: si mostra solo se serve

  const imposta = useCallback((rs: RegolaLettura[]) => {
    const r = rs.map(x => ({ ...x, k: ++contatore }));
    setRighe(r); setSalvate(impronta(r));
  }, []);
  useEffect(() => {
    letturaApi.elenco().then(r => imposta(r.regole)).catch(e => setErrore((e as Error).message));
    api.get<{ modelli: { modello: string }[]; componenti: { nome: string }[] }>('/api/ferrari/componenti')
      .then(r => { setModelli(r.modelli.map(m => m.modello)); setComponenti(r.componenti.map(c => c.nome)); }).catch(() => {});
  }, [imposta]);

  const sporca = righe !== null && impronta(righe) !== salvate;
  const nomiComp = useMemo(() => [...new Set([...componenti, ...(righe ?? []).flatMap(r => [...r.allora.componenti, ...(r.altrimenti?.componenti ?? [])])])], [componenti, righe]);
  const visibili = useMemo(() => {
    const t = fTesto.trim().toLowerCase();
    return (righe ?? []).filter(r => !t || `${r.nome} ${r.passi.flatMap(p => p.cerca).join(' ')} ${r.allora.componenti.join(' ')} ${r.altrimenti?.componenti.join(' ') ?? ''}`.toLowerCase().includes(t));
  }, [righe, fTesto]);

  const set = (p: Partial<Forma>) => setNuova(f => ({ ...f, ...p }));
  const setE = (p: Partial<Forma>) => setEdit(e => (e ? { ...e, f: { ...e.f, ...p } } : e));
  const setCol = (campo: 'c' | 'd', i: number, v: string, nel: 'nuova' | 'edit') => {
    const agg = (f: Forma): Forma => ({ ...f, [campo]: f[campo].map((x, j) => (j === i ? v : x)) });
    if (nel === 'nuova') setNuova(agg); else setEdit(e => (e ? { ...e, f: agg(e.f) } : e));
  };
  const cambia = (k: number, f: (r: Riga) => Riga) => { setRighe(rs => rs && rs.map(r => (r.k === k ? f(r) : r))); setMsg(''); };

  function aggiungi() {
    const x = regolaDa(nuova, true);
    if ('errore' in x) { setErroreForm(x.errore); return; }
    setErroreForm(null); setRighe(rs => [...(rs ?? []), { ...x.regola, k: ++contatore }]); setMsg('');
    setNuova(f => ({ ...VUOTA, modello: f.modello }));
  }
  function applica(r: Riga) {
    if (!edit) return;
    const x = regolaDa(edit.f, r.attiva);
    if ('errore' in x) { setErroreForm(x.errore); return; }
    setErroreForm(null); cambia(r.k, y => ({ ...x.regola, id: y.id, k: y.k })); setEdit(null);
  }
  async function salva() {
    if (!righe) return;
    setOccupato(true); setErrore(null);
    try { imposta((await letturaApi.salva(righe)).regole); setEdit(null); setMsg('Salvate'); } catch (e) { setErrore((e as Error).message); } finally { setOccupato(false); }
  }

  const cell = 'input !px-1.5 !py-1 !text-xs';
  const nd = <span className="text-stone-300">–</span>;
  const colonne = Array.from({ length: MAX_PASSI }, (_, i) => i);
  const selCosa = (v: string, on: (v: string) => void, cls: string) => (
    <select className={cls} value={v} onChange={e => on(e.target.value)} aria-label="Cosa aggiungere" title="Cosa si aggiunge al componente se la sequenza si trova">
      <option value="ultima">la parola letta (l&apos;ultima)</option>
      {colonne.map(i => <option key={i} value={String(i + 1)}>la parola di Cerca {i + 1}</option>)}
      <option value="fisso">un testo fisso</option>
    </select>
  );
  const dove = (su_scheda: boolean, su_ordine: boolean, on: (p: { su_scheda?: boolean; su_ordine?: boolean }) => void) => (
    <span className="flex items-center gap-3 text-xs">
      <label className="flex items-center gap-1"><input type="checkbox" checked={su_scheda} onChange={e => on({ su_scheda: e.target.checked })} />Scheda</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={su_ordine} onChange={e => on({ su_ordine: e.target.checked })} />Ordine</label>
    </span>
  );

  if (righe === null) return errore ? <Errore messaggio={errore} /> : <SkeletonTable rows={4} cols={6} />;
  return (
    <section className="space-y-3">
      <datalist id="componenti-lettura">{nomiComp.map(n => <option key={n} value={n} />)}</datalist>
      <Errore messaggio={errore} />

      {puoModificare && (
        <div className="space-y-3 rounded-card border border-line bg-white p-4">
          <details className="text-xs text-muted">
            <summary className="cursor-pointer font-semibold text-accent-ink">Come funziona</summary>
          <p className="mt-2 text-xs text-muted">
            <b>Cerca</b>: fino a 3 parole una dopo l&apos;altra (parole separate da virgola = alternative; <span className="font-mono">@COLORI</span> = tutti i modi di scrivere di quel gruppo, pagina Valori).
            <b> Allora</b>: se la sequenza si trova, aggiungi ai componenti la parola letta o un testo fisso.
            <b> Altrimenti</b>: se la <u>prima</u> parola non c&apos;è, aggiungi un testo fisso. Se la prima c&apos;è ma il resto non si legge non scatta niente: lo guarda una persona.
            Nella scheda, se la prima parola è la sigla di una riga, il resto si legge nelle celle di quella riga. La distanza (entro quanti caratteri) vale per il testo libero e per gli ordini; vuota = ovunque.
          </p>
          </details>
          <div className="grid gap-2 md:grid-cols-3">
            {(['Cerca (es. PPE1)', 'Poi cerca (es. @COLORI)', 'Poi cerca (es. OPACO)'] as const).map((ph, i) => (
              <div key={i} className="flex gap-2">
                <input className="input min-w-0 flex-1" value={nuova.c[i]} onChange={e => setCol('c', i, e.target.value, 'nuova')} placeholder={ph} aria-label={ph} />
                <input className="input !w-24 shrink-0" type="number" min={1} value={nuova.d[i]} onChange={e => setCol('d', i, e.target.value, 'nuova')}
                  placeholder="Distanza" title="Entro quanti caratteri deve stare questa parola (vuoto = ovunque)" aria-label={`Distanza di: ${ph}`} />
              </div>
            ))}
          </div>
          <div className="grid gap-2 md:grid-cols-[4rem_2fr_2fr_2fr] md:items-center">
            <span className="text-xs font-semibold text-ink-700">Allora</span>
            <input className="input" list="componenti-lettura" value={nuova.aComp} onChange={e => set({ aComp: e.target.value })} placeholder="Aggiungi a (componenti, separati da virgola)" aria-label="Allora: componenti" />
            {selCosa(nuova.cosa, v => set({ cosa: v }), 'input')}
            {nuova.cosa === 'fisso'
              ? <input className="input" value={nuova.testo} onChange={e => set({ testo: e.target.value })} placeholder="Testo da aggiungere" aria-label="Allora: testo" />
              : <span className="text-xs text-muted">se la sequenza si trova</span>}
          </div>
          {conAltrimenti || nuova.elseComp || nuova.elseTesto ? (
          <div className="grid gap-2 md:grid-cols-[4rem_2fr_2fr_2fr] md:items-center">
              <span className="text-xs font-semibold text-ink-700">Altrimenti</span>
              <input className="input" list="componenti-lettura" value={nuova.elseComp} onChange={e => set({ elseComp: e.target.value })} placeholder="Aggiungi a (vuoto = niente)" aria-label="Altrimenti: componenti" />
              <input className="input" value={nuova.elseTesto} onChange={e => set({ elseTesto: e.target.value })} placeholder="Testo da aggiungere (es. Standard)" aria-label="Altrimenti: testo" />
              <span className="text-xs text-muted">se la prima parola non c&apos;è</span>
            </div>
          ) : (
            <button type="button" className="text-xs font-semibold text-accent-ink hover:underline" onClick={() => setConAltrimenti(true)}>+ Altrimenti (se la prima parola non c&apos;è)</button>
          )}
          <div className="grid gap-2 md:grid-cols-[2fr_1fr]">
            <input className="input" value={nuova.nome} onChange={e => set({ nome: e.target.value })} placeholder="Nome (es. Colore paraurti)" aria-label="Nome" />
            <select className="input" value={nuova.modello} onChange={e => set({ modello: e.target.value })} aria-label="Modello">
              <option value="*">Tutti i modelli</option>
              {modelli.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-xs text-muted">Vale per</span>{dove(nuova.su_scheda, nuova.su_ordine, set)}
            <button className="btn-secondary ml-auto" onClick={aggiungi}>Aggiungi regola</button>
            {erroreForm && <span className="text-sm text-danger">{erroreForm}</span>}
          </div>
        </div>
      )}

      <div className="d-print-none flex flex-wrap items-center gap-3">
        <input className="input !w-60 !py-1.5 !text-xs" placeholder="Cerca nome, parola o componente…" value={fTesto} onChange={e => setFTesto(e.target.value)} aria-label="Cerca nelle regole di lettura" />
        <span className="text-sm text-muted">{fTesto.trim() ? `${visibili.length} di ${righe.length}` : righe.length} {righe.length === 1 ? 'regola' : 'regole'}{msg && !sporca ? ` · ${msg}` : ''}</span>
        {puoModificare && (
          <span className="ml-auto flex gap-2">
            {sporca && <button className="btn-secondary" onClick={() => { imposta(JSON.parse(salvate) as RegolaLettura[]); setEdit(null); }}>Annulla</button>}
            <button className="btn-primary" disabled={!sporca || occupato} onClick={salva}>{occupato ? 'Salvataggio…' : 'Salva'}</button>
          </span>
        )}
      </div>

      <div className="overflow-x-auto rounded-card bg-white shadow-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wider text-muted">
              <th className="px-4 py-2.5 text-left font-medium">Nome</th>
              {colonne.map(i => <th key={i} className="px-4 py-2.5 text-left font-medium">Cerca {i + 1}</th>)}
              <th className="px-4 py-2.5 text-left font-medium">Allora</th>
              <th className="px-4 py-2.5 text-left font-medium">Altrimenti</th>
              <th className="px-4 py-2.5 text-left font-medium">Vale per</th>
              <th className="px-4 py-2.5 text-center font-medium">Attiva</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {visibili.length === 0 && <tr><td colSpan={9} className="py-6 text-center text-muted">{righe.length === 0 ? 'Nessuna regola di lettura' : 'Nessuna regola corrisponde'}</td></tr>}
            {visibili.map(r => {
              if (edit && edit.k === r.k) {
                return (
                  <tr key={r.k} className="border-b border-stone-100 bg-accent-soft align-top">
                    <td className="px-2 py-2">
                      <input className={cell} value={edit.f.nome} onChange={e => setE({ nome: e.target.value })} aria-label="Nome" />
                      <select className={`${cell} mt-1`} value={edit.f.modello} onChange={e => setE({ modello: e.target.value })} aria-label="Modello">
                        <option value="*">Tutti i modelli</option>
                        {[...new Set([...modelli, ...(edit.f.modello !== '*' ? [edit.f.modello] : [])])].map(m => <option key={m} value={m}>{m}</option>)}
                      </select>
                    </td>
                    {colonne.map(i => (
                      <td key={i} className="px-2 py-2">
                        <input className={cell} value={edit.f.c[i]} onChange={e => setCol('c', i, e.target.value, 'edit')} aria-label={`Cerca ${i + 1}`} />
                        <input className={`${cell} mt-1 !w-20`} type="number" min={1} placeholder="Distanza" value={edit.f.d[i]} onChange={e => setCol('d', i, e.target.value, 'edit')} aria-label={`Distanza ${i + 1}`} />
                      </td>
                    ))}
                    <td className="px-2 py-2">
                      <input className={cell} list="componenti-lettura" value={edit.f.aComp} onChange={e => setE({ aComp: e.target.value })} aria-label="Allora: componenti" />
                      {selCosa(edit.f.cosa, v => setE({ cosa: v }), `${cell} mt-1`)}
                      {edit.f.cosa === 'fisso' && <input className={`${cell} mt-1`} value={edit.f.testo} onChange={e => setE({ testo: e.target.value })} placeholder="Testo" aria-label="Allora: testo" />}
                    </td>
                    <td className="px-2 py-2">
                      <input className={cell} list="componenti-lettura" value={edit.f.elseComp} onChange={e => setE({ elseComp: e.target.value })} placeholder="vuoto = niente" aria-label="Altrimenti: componenti" />
                      <input className={`${cell} mt-1`} value={edit.f.elseTesto} onChange={e => setE({ elseTesto: e.target.value })} placeholder="Testo" aria-label="Altrimenti: testo" />
                    </td>
                    <td className="px-2 py-2">{dove(edit.f.su_scheda, edit.f.su_ordine, setE)}</td>
                    <td className="px-4 py-2 text-center"><input type="checkbox" checked={r.attiva} disabled aria-label="Attiva" /></td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      <button onClick={() => applica(r)} className="btn-primary mr-2 !px-3 !py-1 !text-xs">Applica</button>
                      <button onClick={() => { setEdit(null); setErroreForm(null); }} className="text-xs text-muted hover:text-ink-700">Annulla</button>
                    </td>
                  </tr>
                );
              }
              return (
                <tr key={r.k} className={`border-b border-stone-100 hover:bg-accent-soft/50 ${r.attiva ? '' : 'opacity-60'}`}>
                  <td className="max-w-[220px] px-4 py-2">
                    <span className="block truncate font-medium" title={r.nome}>{r.nome}</span>
                    {r.modello !== '*' && <span className="text-xs text-muted">solo {r.modello}</span>}
                  </td>
                  {colonne.map(i => <td key={i} className="px-4 py-2 font-mono text-xs text-muted">{r.passi[i] ? testoPasso(r.passi[i]) : nd}</td>)}
                  <td className="px-4 py-2 text-xs">{r.allora.componenti.join(', ')}<span className="block text-muted">{descriviValore(r)}</span></td>
                  <td className="px-4 py-2 text-xs">{r.altrimenti ? <>{r.altrimenti.componenti.join(', ')}<span className="block text-muted">«{r.altrimenti.testo}»</span></> : nd}</td>
                  <td className="px-4 py-2 text-xs">{[r.su_scheda && 'Scheda', r.su_ordine && 'Ordine'].filter(Boolean).join(' + ')}</td>
                  <td className="px-4 py-2 text-center">
                    <input type="checkbox" checked={r.attiva} disabled={!puoModificare} aria-label="Regola attiva" onChange={e => cambia(r.k, x => ({ ...x, attiva: e.target.checked }))} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right">
                    {puoModificare && (
                      <>
                        <button onClick={() => { setEdit({ k: r.k, f: formaDa(r) }); setErroreForm(null); }} className="mr-3 text-xs text-accent-ink">Modifica</button>
                        <button onClick={() => { if (confirm('Eliminare questa regola?')) { setRighe(rs => rs && rs.filter(x => x.k !== r.k)); setMsg(''); } }} className="text-xs text-danger">Elimina</button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">«≤N» = entro N caratteri. Le modifiche si salvano con il pulsante <b>Salva</b>.</p>
    </section>
  );
}
