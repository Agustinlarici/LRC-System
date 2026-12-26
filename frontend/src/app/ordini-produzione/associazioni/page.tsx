'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { associazioniApi, type Associazione } from '@/lib/ordini-associazioni';
import { catalogoApi } from '@/lib/ferrari-catalogo';
import { Errore } from '@/components/ferrari/Comuni';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { ComeFunziona } from '@/components/ordini-produzione/ComeFunziona';
import { useConfirmDialog } from '@/components/ui/PromptDialog';

// «Ordini produzione» → Associazioni: quali sigle della scheda appartengono a quale componente.
// Il programma legge le note degli articoli di ogni componente e propone le sigle che compaiono quasi sempre; la approva una persona.
// Una regola senza componenti scritti si applica ai componenti a cui le sue sigle sono associate (approvate).
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const TONO = { proposta: 'warning', approvata: 'success', scartata: 'neutral' } as const;
const NOME = { proposta: 'proposta', approvata: 'approvata', scartata: 'scartata' } as const;

export default function AssociazioniPage() {
  const { canManage } = useAuth();
  const toast = useToast();
  const { confirm, dialog } = useConfirmDialog();
  const puoModificare = canManage('ferrari_schede');
  const [voci, setVoci] = useState<Associazione[] | null>(null);
  const [nomi, setNomi] = useState<{ modello: string; nome: string }[]>([]);
  const [errore, setErrore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fModello, setFModello] = useState('');
  const [fComp, setFComp] = useState('');
  const [fSigla, setFSigla] = useState('');
  const [fStato, setFStato] = useState<'' | Associazione['stato']>('proposta');
  const [nuova, setNuova] = useState({ modello: '', componente: '', sigla: '' });

  const carica = useCallback(async () => {
    try {
      const [a, c] = await Promise.all([associazioniApi.elenco(), catalogoApi.elenco()]);
      setVoci(a);
      setNomi(c.voci.filter(v => v.stato === 'approvata').map(v => ({ modello: v.modello, nome: v.nome })));
      setErrore(null);
    } catch (e) { setErrore(errMsg(e)); }
  }, []);
  useEffect(() => { void carica(); }, [carica]);

  async function esegui(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); await carica(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  }
  const calcola = () => void esegui(async () => {
    const r = await associazioniApi.calcola();
    toast.success(`${r.nuove} nuove proposte, ${r.aggiornate} aggiornate${r.tolte ? `, ${r.tolte} tolte` : ''} (${r.componenti} componenti letti)`);
  });
  function aggiungi() {
    if (!nuova.modello.trim() || !nuova.componente.trim() || !nuova.sigla.trim()) { toast.error('Scrivi modello, componente e sigla'); return; }
    void esegui(async () => { await associazioniApi.aggiungi(nuova); setNuova(n => ({ ...n, sigla: '' })); }, 'Associazione aggiunta');
  }

  // sigle associate a molti componenti dello stesso modello: quasi sempre vanno riviste
  const inMolti = useMemo(() => {
    const m = new Map<string, number>();
    for (const v of voci ?? []) if (v.stato !== 'scartata') m.set(`${v.modello}|${v.sigla}`, (m.get(`${v.modello}|${v.sigla}`) ?? 0) + 1);
    return m;
  }, [voci]);
  const filtrate = useMemo(() => {
    const m = fModello.trim().toUpperCase(), c = fComp.trim().toLowerCase(), s = fSigla.trim().toUpperCase();
    return (voci ?? []).filter(v => (!m || v.modello.includes(m)) && (!c || v.componente.toLowerCase().includes(c)) && (!s || v.sigla.includes(s)) && (!fStato || v.stato === fStato)
    );
  }, [voci, fModello, fComp, fSigla, fStato]);
  const conteggi = useMemo(() => ({ proposta: (voci ?? []).filter(v => v.stato === 'proposta').length }), [voci]);
  const filtro = 'input !px-2.5 !py-1.5 !text-xs font-normal min-w-[6.5rem]';

  return (
    <div>
      <PageHeader title="Associazioni" description="A quale componente appartiene ogni sigla della scheda"
        actions={puoModificare && <button className="btn-primary" onClick={calcola} disabled={busy}>Calcola proposte</button>} />
      <Errore messaggio={errore} />
      <OrdiniNav />
      {!voci ? <div className="card space-y-3"><Skeleton className="h-5 w-1/3" /><Skeleton className="h-24 w-full" /></div> : (
        <div className="space-y-4">
          <ComeFunziona riga="Le proposte non cambiano niente finché non le approvi.">
            <p>
              «Calcola proposte» legge le note degli articoli di ogni componente del catalogo e propone ogni sigla (di qualsiasi scheda caricata o di una regola) che compare nelle note di almeno due commesse, dalla più frequente alla meno frequente. Nessuna percentuale minima: decidi tu.
              Non cambia niente da solo: approva quelle giuste. Una regola senza componenti scritti si applica ai componenti a cui le sue sigle sono associate. Quello che scrivi a mano vale sempre.
            </p>
          </ComeFunziona>
          {puoModificare && (
            <div className="flex flex-wrap items-center gap-2 rounded-card border border-line bg-white p-3">
              <input className="input !w-32" value={nuova.modello} onChange={e => setNuova(n => ({ ...n, modello: e.target.value }))} placeholder="Modello" list="as-mod" />
              <input className="input !w-64" value={nuova.componente} onChange={e => setNuova(n => ({ ...n, componente: e.target.value }))} placeholder="Componente (come nel catalogo)" list="as-comp" />
              <input className="input !w-32" value={nuova.sigla} onChange={e => setNuova(n => ({ ...n, sigla: e.target.value }))} placeholder="Sigla (es. DRM1)" onKeyDown={e => { if (e.key === 'Enter') aggiungi(); }} />
              <button className="btn-secondary" onClick={aggiungi} disabled={busy}>Aggiungi a mano</button>
              <datalist id="as-mod">{[...new Set(nomi.map(n => n.modello))].map(m => <option key={m} value={m} />)}</datalist>
              <datalist id="as-comp">{[...new Set(nomi.filter(n => !nuova.modello.trim() || n.modello === nuova.modello.trim().toUpperCase()).map(n => n.nome))].map(n => <option key={n} value={n} />)}</datalist>
            </div>
          )}
          <div className="text-sm text-muted">{filtrate.length} di {voci.length} · {conteggi.proposta} da decidere</div>
          <div className="overflow-x-auto rounded-card bg-white shadow-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
                  <th className="px-4 py-2.5 text-left font-medium">Modello</th><th className="px-4 py-2.5 text-left font-medium">Componente</th>
                  <th className="px-4 py-2.5 text-left font-medium">Sigla</th><th className="px-4 py-2.5 text-left font-medium">Nelle note</th>
                  <th className="px-4 py-2.5 text-left font-medium">Stato</th><th className="px-4 py-2.5" />
                </tr>
                <tr className="border-b border-line">
                  <th className="px-4 pb-2"><input className={filtro} value={fModello} onChange={e => setFModello(e.target.value)} placeholder="Filtra modello" aria-label="Filtra per modello" /></th>
                  <th className="px-4 pb-2"><input className={filtro} value={fComp} onChange={e => setFComp(e.target.value)} placeholder="Filtra componente" aria-label="Filtra per componente" /></th>
                  <th className="px-4 pb-2"><input className={filtro} value={fSigla} onChange={e => setFSigla(e.target.value)} placeholder="Filtra sigla" aria-label="Filtra per sigla" /></th>
                  <th className="px-4 pb-2" />
                  <th className="px-4 pb-2">
                    <select className={filtro} value={fStato} onChange={e => setFStato(e.target.value as typeof fStato)} aria-label="Filtra per stato">
                      <option value="">Tutte</option><option value="proposta">Da decidere</option><option value="approvata">Approvate</option><option value="scartata">Scartate</option>
                    </select>
                  </th>
                  <th className="px-4 pb-2" />
                </tr>
              </thead>
              <tbody>
                {filtrate.length === 0 && <tr><td colSpan={6}><EmptyState title="Nessuna associazione" hint={puoModificare ? 'Calcola le proposte (serve il catalogo approvato) o aggiungine una a mano.' : undefined}
                  action={puoModificare && <button type="button" className="btn-secondary" disabled={busy} onClick={calcola}>Calcola proposte</button>} /></td></tr>}
                {filtrate.slice(0, 500).map(v => (
                  <tr key={v.id} className="border-b border-stone-100 hover:bg-accent-soft/50">
                    <td className="px-4 py-2 font-mono">{v.modello}</td>
                    <td className="px-4 py-2 font-medium">{v.componente}</td>
                    <td className="px-4 py-2 font-mono">{v.sigla}{(inMolti.get(`${v.modello}|${v.sigla}`) ?? 0) > 2 && <span className="ml-2" title="Questa sigla è associata a molti componenti: controlla"><StatusBadge tone="warning">in molti componenti</StatusBadge></span>}</td>
                    <td className="px-4 py-2 text-muted">{v.origine === 'manuale' ? 'a mano' : `${v.n_note} commesse (su ${v.n_totale})`}</td>
                    <td className="px-4 py-2"><StatusBadge tone={TONO[v.stato]}>{NOME[v.stato]}</StatusBadge></td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      {puoModificare && (
                        <>
                          {v.stato !== 'approvata' && <button disabled={busy} className="mr-3 text-xs text-accent-ink" onClick={() => void esegui(() => associazioniApi.approva(v.id))}>Approva</button>}
                          {v.stato !== 'scartata' && <button disabled={busy} className="mr-3 text-xs text-muted hover:text-ink-700" onClick={() => void esegui(() => associazioniApi.scarta(v.id))}>Scarta</button>}
                          <button disabled={busy} className="text-xs text-danger" onClick={async () => { if (await confirm({ title: 'Eliminare questa associazione?', confirmLabel: 'Elimina', danger: true })) void esegui(() => associazioniApi.elimina(v.id)); }}>Elimina</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {dialog}
    </div>
  );
}
