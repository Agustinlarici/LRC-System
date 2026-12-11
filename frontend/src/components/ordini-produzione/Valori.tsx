'use client';

import { useEffect, useState } from 'react';
import { regoleApi, type Valore } from '@/lib/ordini-regole';
import { Errore } from '@/components/ferrari/Comuni';

/** «Colori e varianti»: una riga «GRUPPO: come si scrive = valore unico». Le regole li usano con @GRUPPO. */
export function Valori({ puoModificare }: { puoModificare: boolean }) {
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
