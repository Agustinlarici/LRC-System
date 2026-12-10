'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { inviaFile } from '@/lib/ferrari';
import Link from 'next/link';
import { commesseApi, type TabellaCommesse } from '@/lib/ordini-produzione';
import { regoleApi, type ComponentiCommessa } from '@/lib/ordini-regole';
import { Cella, Errore } from '@/components/ferrari/Comuni';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusBadge } from '@/components/ui/StatusBadge';

// «Ordini produzione» → Commesse: una riga per scheda gia' letta, una colonna per sigla. Le schede si caricano qui (stesso caricamento
// di «Programma produzione (schede)», che le legge anche dalla cartella). «Stato»: senza ordini «Solo scheda»; con gli ordini, il confronto
// scheda ↔ nota fatto dalle regole (OK / attenzione).
export default function CommessePage() {
  const { canManage } = useAuth();
  const puoCaricare = canManage('ferrari_schede');
  const [modello, setModello] = useState('');
  const [q, setQ] = useState('');
  const [t, setT] = useState<TabellaCommesse | null>(null);
  const [stati, setStati] = useState<Record<string, ComponentiCommessa>>({});
  const [errore, setErrore] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [occupato, setOccupato] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const carica = useCallback(async (mod: string, testo: string) => {
    try {
      const r = await commesseApi.tabella(mod, testo);
      setT(r); setModello(r.modello); setErrore(null);
      const c = await regoleApi.componenti(r.righe.map(x => x.commessa));
      setStati(Object.fromEntries(c.map(x => [x.commessa, x])));
    } catch (e) { setErrore((e as Error).message); }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => { void carica(modello, q.trim()); }, 200);
    return () => clearTimeout(id);
  }, [modello, q, carica]);

  async function carico(files: FileList | null) {
    if (!files?.length) return;
    setOccupato(true); setMsg(''); setErrore(null);
    try {
      const r = await inviaFile<{ risultati: { filename: string; errore?: string; duplicato?: boolean }[] }>('/api/ferrari/files', 'files', [...files]);
      const errori = r.risultati.filter(x => x.errore);
      const doppie = r.risultati.filter(x => x.duplicato).length;
      setMsg(`${r.risultati.length - errori.length - doppie} schede caricate` + (doppie ? `, ${doppie} già presenti` : '') + (errori.length ? `, ${errori.length} con errore: ${errori.map(x => `${x.filename} (${x.errore})`).join('; ')}` : '.'));
      await carica(modello, q.trim());
    } catch (e) { setErrore((e as Error).message); } finally { setOccupato(false); if (file.current) file.current.value = ''; }
  }

  const righe = t?.righe ?? [];
  const termini = t?.termini ?? [];
  const th = 'whitespace-nowrap bg-stone-50 px-3 py-2 text-left text-xs font-semibold text-muted';
  const td = 'whitespace-nowrap px-3 py-2 align-top';

  return (
    <div>
      <PageHeader
        title="Ordini produzione"
        description="Commesse: schede lette e stato degli ordini"
        actions={puoCaricare && (
          <>
            <input ref={file} type="file" multiple accept=".xls,.xlsx" className="hidden" onChange={e => void carico(e.target.files)} />
            <button className="btn-primary" disabled={occupato} onClick={() => file.current?.click()}>{occupato ? 'Carico…' : 'Carica schede Excel'}</button>
          </>
        )}
      />
      <Errore messaggio={errore} />
      <OrdiniNav />
      {msg && <div className="mb-4 rounded-ctl border border-line bg-white px-4 py-2 text-sm">{msg}</div>}

      {t && t.modelli.length > 0 && (
        <div className="d-print-none mb-4 flex flex-wrap items-center gap-2">
          <select className="input !w-auto" value={modello} onChange={e => setModello(e.target.value)}>
            {t.modelli.map(x => <option key={x.modello} value={x.modello}>{x.modello} ({x.schede})</option>)}
          </select>
          <input className="input !w-48" placeholder="Commessa…" value={q} onChange={e => setQ(e.target.value)} />
          <span className="text-sm text-muted">{righe.length} commesse</span>
        </div>
      )}

      {!t || righe.length === 0 ? (
        <div className="card">
          <EmptyState
            title={t ? 'Nessuna scheda' : 'Carico…'}
            hint={t ? (puoCaricare ? 'Carica una o più schede Excel con il pulsante in alto: il programma le legge da solo (le stesse di «Programma produzione (schede)»).' : 'Non ci sono ancora schede.') : undefined}
          />
        </div>
      ) : (
        <div className="card overflow-x-auto !p-0">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={`${th} sticky left-0 z-10`}>Commessa</th>
                <th className={th}>Stato</th>
                {termini.map(c => <th key={c} className={th}>{c}</th>)}
              </tr>
            </thead>
            <tbody>
              {righe.map(r => {
                const st = stati[r.commessa];
                return (
                  <tr key={r.id} className="border-t border-line">
                    <td className={`${td} sticky left-0 z-10 bg-white font-bold`}>{r.commessa}</td>
                    <td className={td}>
                      {!st || st.stato === 'solo_scheda' ? <StatusBadge tone="neutral">Solo scheda</StatusBadge>
                        : st.stato === 'ordini_arrivati' ? <StatusBadge tone="info">Ordini arrivati ({st.n_ordini})</StatusBadge>
                        : st.stato === 'ok' ? <StatusBadge tone="success">Nota ordine OK</StatusBadge>
                          : (
                            <Link href={`/ordini-produzione/componenti?commessa=${encodeURIComponent(r.commessa)}`}>
                              <StatusBadge tone="warning">Nota ordine: attenzione ({st.problemi})</StatusBadge>
                            </Link>
                          )}
                    </td>
                    {termini.map(c => <td key={c} className={td}><Cella testo={r.celle[c]} compatta /></td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {righe.length > 0 && termini.length === 0 && <p className="mt-3 text-sm text-muted">Le colonne sono le sigle che leggono le regole (pagina Regole, «Nella scheda»): finché non ci sono regole attive per questo modello si vedono solo commessa e stato.</p>}
      <p className="mt-3 text-xs text-muted">«Solo scheda»: gli ordini non sono ancora arrivati. «Ordini arrivati»: nessuna regola ha ancora confrontato niente. «Attenzione»: la scheda e la nota ordine non coincidono, o la nota dice qualcosa che la scheda non dice. Clic sullo stato per vedere dove.</p>
    </div>
  );
}
