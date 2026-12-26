'use client';

import { useConfirmDialog } from '@/components/ui/PromptDialog';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { Skeleton } from '@/components/ui/Skeleton';

// Regole per fornitore: se la descrizione contiene la marca tra parentesi quadre (es. [CPC]), si guarda in BC
// da quale fornitore è arrivato un componente della distinta base della commessa; il prezzo dipende dal fornitore.
interface RegolaForn { id: number; nome: string; attiva: boolean; marca: string; article_code: string; fornitore: string; prezzo: number }
interface Bozza { marca: string; articolo: string; fornitore: string; prezzo: string; nome: string }

const VUOTA: Bozza = { marca: '', articolo: '*', fornitore: '', prezzo: '', nome: '' };
const eur = (n: number) => n.toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function corpoDa(b: Bozza, attiva: boolean): { body: Omit<RegolaForn, 'id'> } | { errore: string } {
  if (!b.marca.trim()) return { errore: 'Indica la marca (es. CPC)' };
  if (!b.fornitore.trim()) return { errore: 'Indica il fornitore (es. F3454)' };
  const prezzo = Number(b.prezzo.replace(',', '.'));
  if (b.prezzo.trim() === '' || !Number.isFinite(prezzo)) return { errore: 'Indica un prezzo valido' };
  const art = b.articolo.trim() || '*';
  return { body: { nome: b.nome.trim(), attiva, marca: b.marca, article_code: /^(tutti|tutte)$/i.test(art) ? '*' : art, fornitore: b.fornitore, prezzo } };
}

export function TabRegoleFornitore({ manage }: { manage: boolean }) {
  const { confirm, dialog } = useConfirmDialog();
  const toast = useToast();
  const [regole, setRegole] = useState<RegolaForn[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [nuova, setNuova] = useState<Bozza>(VUOTA);
  const [edit, setEdit] = useState<{ id: number; b: Bozza } | null>(null);

  const load = useCallback(() => {
    api.get<RegolaForn[]>('/api/fatturazione/regole-fornitore').then(setRegole).catch(e => toast.error(errMsg(e))).finally(() => setLoading(false));
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  async function esegui(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); load(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  }

  function aggiungi() {
    const c = corpoDa(nuova, true);
    if ('errore' in c) { toast.error(c.errore); return; }
    void esegui(async () => { await api.post('/api/fatturazione/regole-fornitore', c.body); setNuova(b => ({ ...VUOTA, marca: b.marca, articolo: b.articolo })); }, 'Regola aggiunta');
  }

  function salva(r: RegolaForn) {
    if (!edit) return;
    const c = corpoDa(edit.b, r.attiva);
    if ('errore' in c) { toast.error(c.errore); return; }
    void esegui(async () => { await api.put(`/api/fatturazione/regole-fornitore/${r.id}`, c.body); setEdit(null); }, 'Regola salvata');
  }

  if (loading) return <div className="card space-y-3"><Skeleton className="h-5 w-1/3" /><Skeleton className="h-24 w-full" /></div>;

  const cell = 'input !px-1.5 !py-1 !text-xs';
  const set = (p: Partial<Bozza>) => setNuova(b => ({ ...b, ...p }));
  const setE = (p: Partial<Bozza>) => setEdit(e => (e ? { ...e, b: { ...e.b, ...p } } : e));

  return (<>
    <div className="space-y-4">
      {manage && (
        <div className="space-y-3 rounded-card border border-line bg-white p-4">
          <p className="text-xs text-muted">
            Se la descrizione dell&apos;ordine contiene la marca tra parentesi quadre (es. [CPC], [ZANASI]), si cerca in BC da quale fornitore è arrivato un componente
            della distinta base di quell&apos;articolo, nella stessa commessa. Il prezzo è quello della regola per quel fornitore e si somma alle altre regole.
            Se non si trova nessun fornitore con una regola, o se ne trovano più di uno, non si applica nessun prezzo (la riga si controlla a mano).
            Articolo * = tutti; un articolo specifico ha la precedenza su *. Un prezzo per ogni fornitore: crea una regola per F3454 e un&apos;altra per F1701.
          </p>
          <div className="grid gap-2 md:grid-cols-[1fr_1fr_1fr_1fr]">
            <input className="input" value={nuova.marca} onChange={e => set({ marca: e.target.value })} placeholder="Marca (es. CPC)" />
            <input className="input" value={nuova.articolo} onChange={e => set({ articolo: e.target.value })} placeholder="Articolo (* = tutti)" />
            <input className="input" value={nuova.fornitore} onChange={e => set({ fornitore: e.target.value })} placeholder="Fornitore (es. F3454)" />
            <input className="input" value={nuova.prezzo} onChange={e => set({ prezzo: e.target.value })} placeholder="Prezzo (EUR)" inputMode="decimal" />
          </div>
          <input className="input" value={nuova.nome} onChange={e => set({ nome: e.target.value })} placeholder="Nome (facoltativo): compare come colonna nel dettaglio della spedizione" />
          <button className="btn-primary" onClick={aggiungi} disabled={busy}>Aggiungi regola</button>
        </div>
      )}

      <div className="overflow-x-auto rounded-card bg-white shadow-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wider text-muted">
              <th className="px-4 py-2.5 text-left font-medium">Marca</th>
              <th className="px-4 py-2.5 text-left font-medium">Articolo</th>
              <th className="px-4 py-2.5 text-left font-medium">Fornitore</th>
              <th className="px-4 py-2.5 text-left font-medium">Nome</th>
              <th className="px-4 py-2.5 text-right font-medium">Prezzo</th>
              <th className="px-4 py-2.5 text-center font-medium">Attiva</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {regole.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-muted">Nessuna regola per fornitore</td></tr>}
            {regole.map(r => {
              if (edit && edit.id === r.id) {
                return (
                  <tr key={r.id} className="border-b border-stone-100 bg-accent-soft">
                    <td className="px-2 py-2"><input className={cell} value={edit.b.marca} onChange={e => setE({ marca: e.target.value })} /></td>
                    <td className="px-2 py-2"><input className={cell} value={edit.b.articolo} onChange={e => setE({ articolo: e.target.value })} /></td>
                    <td className="px-2 py-2"><input className={cell} value={edit.b.fornitore} onChange={e => setE({ fornitore: e.target.value })} /></td>
                    <td className="px-2 py-2"><input className={cell} value={edit.b.nome} onChange={e => setE({ nome: e.target.value })} /></td>
                    <td className="px-2 py-2"><input className={`${cell} text-right`} inputMode="decimal" value={edit.b.prezzo} onChange={e => setE({ prezzo: e.target.value })} /></td>
                    <td className="px-4 py-2 text-center"><input type="checkbox" checked={r.attiva} disabled /></td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      <button onClick={() => salva(r)} disabled={busy} className="btn-primary mr-2 !px-3 !py-1 !text-xs">Salva</button>
                      <button onClick={() => setEdit(null)} className="text-xs text-muted hover:text-ink-700">Annulla</button>
                    </td>
                  </tr>
                );
              }
              return (
                <tr key={r.id} className={`border-b border-stone-100 hover:bg-accent-soft/50 ${r.attiva ? '' : 'opacity-60'}`}>
                  <td className="px-4 py-2 font-mono">[{r.marca}]</td>
                  <td className="px-4 py-2 font-mono">{r.article_code === '*' ? <span className="italic text-muted">tutti</span> : r.article_code}</td>
                  <td className="px-4 py-2 font-mono">{r.fornitore}</td>
                  <td className="max-w-[240px] truncate px-4 py-2" title={r.nome}>{r.nome || <span className="italic text-muted">senza nome</span>}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right font-medium">{eur(r.prezzo)}</td>
                  <td className="px-4 py-2 text-center">
                    <input type="checkbox" checked={r.attiva} disabled={!manage || busy} aria-label="Regola attiva"
                      onChange={() => void esegui(() => api.put(`/api/fatturazione/regole-fornitore/${r.id}`, { nome: r.nome, attiva: !r.attiva, marca: r.marca, article_code: r.article_code, fornitore: r.fornitore, prezzo: r.prezzo }))} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right">
                    {manage && (
                      <>
                        <button onClick={() => setEdit({ id: r.id, b: { marca: r.marca, articolo: r.article_code, fornitore: r.fornitore, prezzo: String(r.prezzo), nome: r.nome } })} className="mr-3 text-xs text-accent-ink">Modifica</button>
                        <button onClick={async () => { if (await confirm({ title: 'Eliminare questa regola?', danger: true, confirmLabel: 'Elimina' })) void esegui(() => api.delete(`/api/fatturazione/regole-fornitore/${r.id}`)); }} className="text-xs text-danger">Elimina</button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
    {dialog}
  </>);
}
