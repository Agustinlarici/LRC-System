'use client';

import { useEffect, useMemo, useState } from 'react';
import { regoleApi, type Valore } from '@/lib/ordini-regole';
import { Errore } from '@/components/ferrari/Comuni';

// «Colori e varianti»: un gruppo per volta (COLORI, ...), che si apre e si chiude. Dentro: una riga per ogni valore unico
// con i modi di scriverlo separati da virgola (es. ROSSO ← ROSSO CORSA, ROSSO). Nelle regole si usa @GRUPPO.
interface Riga { valore: string; alias: string }
type Gruppi = Record<string, Riga[]>;

const lista = (t: string): string[] => t.split(',').map(x => x.trim()).filter(Boolean);

function raggruppa(valori: Valore[]): Gruppi {
  const out: Gruppi = {};
  for (const v of valori) {
    const righe = (out[v.gruppo] ??= []);
    const r = righe.find(x => x.valore === v.valore);
    if (r) r.alias += `, ${v.alias}`; else righe.push({ valore: v.valore, alias: v.alias });
  }
  return out;
}

export function Valori({ puoModificare }: { puoModificare: boolean }) {
  const [gruppi, setGruppi] = useState<Gruppi | null>(null);
  const [aperti, setAperti] = useState<Set<string>>(new Set());
  const [nuovo, setNuovo] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  useEffect(() => { regoleApi.valori().then(v => setGruppi(raggruppa(v))).catch(e => setErrore((e as Error).message)); }, []);

  const nomi = useMemo(() => Object.keys(gruppi ?? {}).sort((a, b) => a.localeCompare(b)), [gruppi]);
  const cambia = (g: string, fn: (r: Riga[]) => Riga[]) => { setMsg(null); setGruppi(x => ({ ...(x ?? {}), [g]: fn(x?.[g] ?? []) })); };
  const apri = (g: string) => setAperti(s => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n; });

  function aggiungiGruppo() {
    const g = nuovo.trim().toUpperCase();
    if (!g) return;
    if (gruppi?.[g]) { setAperti(s => new Set(s).add(g)); setNuovo(''); return; }
    setGruppi(x => ({ ...(x ?? {}), [g]: [{ valore: '', alias: '' }] }));
    setAperti(s => new Set(s).add(g)); setNuovo('');
  }

  async function salva() {
    setErrore(null); setMsg(null);
    const valori: Valore[] = [];
    for (const [g, righe] of Object.entries(gruppi ?? {})) {
      for (const r of righe) {
        const v = r.valore.trim();
        if (!v && !r.alias.trim()) continue;                       // riga lasciata vuota: si ignora
        if (!v) { setErrore(`Gruppo ${g}: una riga ha i modi di scrivere ma non il valore unico`); return; }
        for (const a of new Set([v, ...lista(r.alias)])) valori.push({ gruppo: g, alias: a, valore: v });   // il valore stesso vale sempre come modo di scriverlo
      }
    }
    try { await regoleApi.salvaValori(valori); setGruppi(raggruppa(valori)); setMsg(`${valori.length} modi di scrivere salvati.`); } catch (e) { setErrore((e as Error).message); }
  }

  return (
    <div className="card mt-6">
      <h2 className="mb-1 font-semibold">Colori e varianti</h2>
      <p className="mb-3 text-sm text-muted">Un gruppo per volta: aprilo e scrivi i valori. Per ogni valore indica i modi in cui compare, separati da virgola (es. <code>ROSSO</code> ← <code>ROSSO CORSA, ROSSO</code>). Nelle regole si usa <code>@COLORI</code>: scheda e nota, scritte in modo diverso, danno lo stesso valore.</p>
      <Errore messaggio={errore} />
      {gruppi === null ? <p className="text-muted">Carico…</p> : (
        <div className="space-y-2">
          {nomi.length === 0 && <p className="text-sm text-muted">Nessun gruppo{puoModificare ? ': creane uno qui sotto (es. COLORI).' : '.'}</p>}
          {nomi.map(g => {
            const righe = gruppi[g] ?? [];
            const aperto = aperti.has(g);
            return (
              <div key={g} className="rounded-card border border-line">
                <button type="button" className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-stone-50" onClick={() => apri(g)} aria-expanded={aperto}>
                  <span className="w-4 text-muted">{aperto ? '▾' : '▸'}</span>
                  <span className="font-semibold">{g}</span>
                  <span className="text-sm text-muted">{righe.filter(r => r.valore.trim()).length} valori</span>
                  <span className="flex-1 truncate text-xs text-muted">{aperto ? '' : righe.slice(0, 6).map(r => r.valore).filter(Boolean).join(' · ')}</span>
                </button>
                {aperto && (
                  <div className="border-t border-line p-3">
                    <table className="w-full text-sm">
                      <thead><tr className="text-[11px] uppercase tracking-wider text-muted"><th className="w-1/4 px-2 py-1 text-left font-medium">Valore</th><th className="px-2 py-1 text-left font-medium">Si scrive anche come (separati da virgola)</th><th className="w-16" /></tr></thead>
                      <tbody>
                        {righe.map((r, i) => (
                          <tr key={i}>
                            <td className="px-1 py-1"><input className="input !px-2 !py-1 !text-xs" disabled={!puoModificare} value={r.valore} placeholder="es. ROSSO"
                              onChange={e => cambia(g, rs => rs.map((x, k) => (k === i ? { ...x, valore: e.target.value } : x)))} /></td>
                            <td className="px-1 py-1"><input className="input !px-2 !py-1 !text-xs" disabled={!puoModificare} value={r.alias} placeholder="es. ROSSO CORSA, ROSSO SCUDERIA"
                              onChange={e => cambia(g, rs => rs.map((x, k) => (k === i ? { ...x, alias: e.target.value } : x)))} /></td>
                            <td className="px-1 py-1 text-right">{puoModificare && <button className="text-xs text-danger" onClick={() => cambia(g, rs => rs.filter((_, k) => k !== i))}>Togli</button>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {puoModificare && <button className="btn-secondary mt-2 !px-3 !py-1 !text-xs" onClick={() => cambia(g, rs => [...rs, { valore: '', alias: '' }])}>Aggiungi valore</button>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {puoModificare && gruppi !== null && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input className="input !w-56" value={nuovo} onChange={e => setNuovo(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') aggiungiGruppo(); }} placeholder="Nuovo gruppo (es. COLORI)" />
          <button className="btn-secondary" onClick={aggiungiGruppo}>Aggiungi gruppo</button>
          <span className="flex-1" />
          <button className="btn-primary" onClick={() => void salva()}>Salva valori</button>
          {msg && <span className="text-sm text-success">{msg}</span>}
        </div>
      )}
    </div>
  );
}
