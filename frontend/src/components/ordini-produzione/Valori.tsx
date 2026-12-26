'use client';

import { useEffect, useMemo, useState } from 'react';
import { regoleApi, type Valore } from '@/lib/ordini-regole';
import { Errore } from '@/components/ferrari/Comuni';

// «Colori e varianti»: un gruppo per volta (@COLORI, @TRANSITIONAL, @PIGMENTATI...), ognuno col suo testo che si apre e si chiude.
// Dentro, una riga per modo di scrivere: «ROSSO CORSA = ROSSO COR» (a sinistra come compare, a destra il valore unico).
// Una riga senza «=» vale come se stesse uguale a se stessa. Nelle regole si usa @GRUPPO.
type Testi = Record<string, string>;

function raggruppa(valori: Valore[]): Testi {
  const out: Testi = {};
  for (const v of valori) out[v.gruppo] = `${out[v.gruppo] ? `${out[v.gruppo]}\n` : ''}${v.alias} = ${v.valore}`;
  return out;
}

export function Valori({ puoModificare, onSalvati }: { puoModificare: boolean; onSalvati?: () => void }) {
  const [testi, setTesti] = useState<Testi | null>(null);
  const [aperti, setAperti] = useState<Set<string>>(new Set());
  const [nuovo, setNuovo] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  useEffect(() => { regoleApi.valori().then(v => setTesti(raggruppa(v))).catch(e => setErrore((e as Error).message)); }, []);

  const nomi = useMemo(() => Object.keys(testi ?? {}).sort((a, b) => a.localeCompare(b)), [testi]);
  const apri = (g: string) => setAperti(s => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n; });
  const conta = (t: string) => t.split('\n').filter(r => r.trim()).length;

  function aggiungiGruppo() {
    const g = nuovo.trim().replace(/^@/, '').toUpperCase();
    if (!g) return;
    if (!/^[A-Z0-9_-]{1,40}$/.test(g)) { setErrore('Nome del gruppo: lettere, numeri, trattino (es. COLORI)'); return; }
    setErrore(null);
    setTesti(x => ({ ...(x ?? {}), [g]: x?.[g] ?? '' }));
    setAperti(s => new Set(s).add(g)); setNuovo('');
  }

  async function salva() {
    setErrore(null); setMsg(null);
    const valori: Valore[] = [];
    for (const [g, testo] of Object.entries(testi ?? {})) {
      for (const [i, riga] of testo.split('\n').entries()) {
        if (!riga.trim()) continue;
        const m = /^\s*([^=]+?)\s*(?:=\s*(.+?))?\s*$/.exec(riga);
        if (!m) { setErrore(`Gruppo ${g}, riga ${i + 1} non valida: scrivi «ROSSO CORSA = ROSSO COR»`); return; }
        valori.push({ gruppo: g, alias: m[1]!, valore: m[2] ?? m[1]! });
      }
    }
    try { await regoleApi.salvaValori(valori); setTesti(raggruppa(valori)); setMsg(`${valori.length} righe salvate.`); onSalvati?.(); } catch (e) { setErrore((e as Error).message); }
  }

  return (
    <div className="card mt-6">
      <h2 className="mb-1 font-semibold">Colori e varianti</h2>
      <p className="mb-3 text-sm text-muted">Un gruppo per volta: aprilo e scrivi una riga per ogni modo di scrivere, <code>ROSSO CORSA = ROSSO COR</code> (come compare = valore unico). Nelle regole si usa <code>@COLORI</code>, <code>@TRANSITIONAL</code>… secondo il nome del gruppo.</p>
      <Errore messaggio={errore} />
      {testi === null ? <p className="text-muted">Carico…</p> : (
        <div className="space-y-2">
          {nomi.length === 0 && <p className="text-sm text-muted">Nessun gruppo{puoModificare ? ': creane uno qui sotto (es. COLORI).' : '.'}</p>}
          {nomi.map(g => {
            const aperto = aperti.has(g);
            return (
              <div key={g} className="rounded-card border border-line">
                <button type="button" className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-stone-50" onClick={() => apri(g)} aria-expanded={aperto}>
                  <span className="w-4 text-muted">{aperto ? '▾' : '▸'}</span>
                  <span className="font-semibold">@{g}</span>
                  <span className="text-sm text-muted">{conta(testi[g] ?? '')} righe</span>
                </button>
                {aperto && (
                  <div className="border-t border-line p-3">
                    <textarea className="input h-40 font-mono text-xs" disabled={!puoModificare} value={testi[g] ?? ''} placeholder={'ROSSO CORSA = ROSSO COR\nROSSO SCUDERIA = ROSSO'}
                      onChange={e => { setMsg(null); setTesti(x => ({ ...(x ?? {}), [g]: e.target.value })); }} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {puoModificare && testi !== null && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input className="input !w-56" value={nuovo} onChange={e => setNuovo(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') aggiungiGruppo(); }} placeholder="Nuovo gruppo (es. TRANSITIONAL)" />
          <button className="btn-secondary" onClick={aggiungiGruppo}>Aggiungi gruppo</button>
          <span className="flex-1" />
          <button className="btn-primary" onClick={() => void salva()}>Salva valori</button>
          {msg && <span className="text-sm text-success">{msg}</span>}
        </div>
      )}
    </div>
  );
}
