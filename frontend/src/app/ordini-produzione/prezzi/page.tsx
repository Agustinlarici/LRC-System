'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import { euro, prezziApi, type RiepilogoConfronto, type RigaConfronto, type StatoConfronto } from '@/lib/ordini-prezzi';
import { Errore } from '@/components/ferrari/Comuni';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusBadge, type Tone } from '@/components/ui/StatusBadge';
import { ComeFunziona } from '@/components/ordini-produzione/ComeFunziona';
import { FilterBar } from '@/components/ui/FilterBar';

// «Ordini produzione» → Prezzi (prova): per ogni riga di despacho, il prezzo della fatturazione ATTUALE e quello calcolato dai valori dei
// componenti (regole di prezzo di questa sezione). Serve solo a confrontare: la fatturazione di oggi non si tocca.
const TONO: Record<StatoConfronto, Tone> = { uguale: 'success', diverso: 'danger', senza_dati: 'warning' };
const ETICHETTA: Record<StatoConfronto, string> = { uguale: 'uguale', diverso: 'diverso', senza_dati: 'senza dati' };
const giorni = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

export default function PrezziPage() {
  const { canView, canManage } = useAuth();
  const [from, setFrom] = useState(giorni(30));
  const [to, setTo] = useState('');
  const [commessa, setCommessa] = useState('');
  const [tutte, setTutte] = useState(false);
  const [dati, setDati] = useState<{ riepilogo: RiepilogoConfronto; righe: RigaConfronto[] } | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [occupato, setOccupato] = useState(false);

  const carica = useCallback(async () => {
    setOccupato(true);
    try { setDati(await prezziApi.confronto({ from, to, commessa: commessa.trim(), tutte })); setErrore(null); }
    catch (e) { setErrore((e as Error).message); } finally { setOccupato(false); }
  }, [from, to, commessa, tutte]);
  useEffect(() => {
    if (!canView('fatturazione')) return;
    const id = setTimeout(() => { void carica(); }, 300);
    return () => clearTimeout(id);
  }, [carica, canView]);

  const th = 'whitespace-nowrap bg-stone-50 px-3 py-2 text-left text-xs font-semibold text-muted';
  const td = 'px-3 py-2 align-top';
  const r = dati?.riepilogo;

  if (!canView('fatturazione')) {
    return (
      <div>
        <PageHeader title="Prezzi (prova)" />
        <OrdiniNav />
        <div className="card"><EmptyState title="Serve il permesso «Fatturazione»" hint="I prezzi si vedono solo con il permesso del modulo Fatturazione." /></div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Prezzi (prova)"
        description="Fatturazione attuale a confronto con il prezzo calcolato dai componenti"
        actions={<Link href="/ordini-produzione/prezzi/regole" className="btn-secondary">{canManage('fatturazione') ? 'Regole di prezzo' : 'Vedi le regole di prezzo'}</Link>}
      />
      <Errore messaggio={errore} />
      <OrdiniNav />
      <ComeFunziona className="mb-4" riga="Prova in parallelo: qui non si fattura niente e la fatturazione di oggi non cambia.">
        <p>«Diverso» = i due prezzi non coincidono; «senza dati» = la riga non ha un componente (ordini non ancora arrivati o articolo fuori dal catalogo).</p>
      </ComeFunziona>

      {r && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            ['Righe', r.righe], ['Uguali', r.uguali], ['Diverse', r.diverse], ['Senza dati', r.senza_dati], ['Da controllare', r.da_controllare],
          ].map(([t, n]) => <div key={t} className="card !p-3"><div className="text-xs text-muted">{t}</div><div className="text-xl font-bold">{n}</div></div>)}
          <div className="card !p-3 sm:col-span-2"><div className="text-xs text-muted">Totale attuale / nuovo (quantità incluse)</div>
            <div className="text-lg font-bold">{euro(r.totale_attuale)} <span className="text-muted">/</span> {euro(r.totale_nuovo)}</div></div>
          {r.troncato && <div className="card !p-3 text-sm text-warning sm:col-span-3">Troppe righe: si vedono solo le prime. Restringi le date.</div>}
        </div>
      )}

      <div className="card !p-0">
        <FilterBar className="border-b border-line">
          <label className="text-sm">Dal<input type="date" className="input" value={from} onChange={e => setFrom(e.target.value)} /></label>
          <label className="text-sm">Al<input type="date" className="input" value={to} onChange={e => setTo(e.target.value)} /></label>
          <label className="text-sm">Commessa<input className="input" value={commessa} onChange={e => setCommessa(e.target.value)} placeholder="…" /></label>
          <label className="col-span-2 flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={tutte} onChange={e => setTutte(e.target.checked)} /> Mostra anche le righe uguali</label>
          {occupato && <span className="self-end pb-2 text-sm text-muted">Calcolo…</span>}
        </FilterBar>
      {!dati || dati.righe.length === 0 ? (
        <div><EmptyState title={dati ? (tutte ? 'Nessuna riga' : 'Nessuna differenza') : 'Carico…'}
          hint={dati ? 'Se tutto risulta «senza dati» controlla che gli ordini siano arrivati, che i componenti siano nel catalogo e che le regole di Ordini produzione e quelle di prezzo siano attive.' : undefined} /></div>
      ) : (
        <div className="overflow-x-auto rounded-b-card">
          <table className="w-full text-sm">
            <thead><tr>
              <th className={th}>Despacho</th><th className={th}>Data</th><th className={th}>Commessa</th><th className={th}>Articolo</th><th className={`${th} text-right`}>Qtà</th>
              <th className={th}>Fatturazione attuale</th><th className={th}>Nuovo (componenti)</th><th className={th}>Esito</th>
            </tr></thead>
            <tbody>
              {dati.righe.map(x => (
                <tr key={`${x.shipment_id}|${x.line_no}`} className="border-t border-line">
                  <td className={`${td} whitespace-nowrap font-medium`}>{x.shipment_id}<span className="text-muted"> · {x.line_no}</span></td>
                  <td className={`${td} whitespace-nowrap`}>{x.shipment_date ?? '—'}</td>
                  <td className={`${td} whitespace-nowrap`}>{x.commessa || '—'}</td>
                  <td className={`${td} whitespace-nowrap`}>{x.article_code}</td>
                  <td className={`${td} text-right`}>{x.quantity}</td>
                  <td className={td}><b>{euro(x.attuale.prezzo)}</b><div className="text-xs text-muted">{x.attuale.regole.join(' + ') || 'nessuna regola'}</div></td>
                  <td className={td}><b>{euro(x.nuovo.prezzo)}</b><div className="text-xs text-muted">{x.nuovo.regole.join(' + ') || 'nessuna regola'}</div></td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1">
                      <StatusBadge tone={TONO[x.stato]}>{ETICHETTA[x.stato]}</StatusBadge>
                      {x.da_controllare && <StatusBadge tone="warning">scheda ≠ nota</StatusBadge>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </div>
    </div>
  );
}
