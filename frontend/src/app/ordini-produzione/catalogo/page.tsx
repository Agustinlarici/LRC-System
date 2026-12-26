'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { catalogoApi, type ElencoCatalogo, type VoceCatalogo } from '@/lib/ferrari-catalogo';
import { scaricaFile } from '@/lib/ferrari';
import { ExcelImportButton } from '@/app/produzione/_components/ExcelImportButton';
import { Errore } from '@/components/ferrari/Comuni';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { ComeFunziona } from '@/components/ordini-produzione/ComeFunziona';
import { FilterBar } from '@/components/ui/FilterBar';
import { useConfirmDialog } from '@/components/ui/PromptDialog';

// «Ordini produzione»: sezione nuova, separata da «Programma produzione (schede)» (che resta com'è finché questa non e' finita).
// Prima pagina: catalogo dei componenti per modello (un codice articolo = un componente). Il programma propone leggendo gli ordini;
// vale solo quello che una persona approva. Quello che scrive una persona non lo cambia mai il programma.
export default function CatalogoPage() {
  const { canManage } = useAuth();
  const puoModificare = canManage('ferrari_schede');
  const [dati, setDati] = useState<ElencoCatalogo | null>(null);
  const [modello, setModello] = useState('');
  const [errore, setErrore] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [occupato, setOccupato] = useState(false);
  const [nuovo, setNuovo] = useState({ modello: '', codice: '', nome: '' });
  const [modifica, setModifica] = useState<{ id: number; modello: string; nome: string } | null>(null);
  const { confirm, dialog } = useConfirmDialog();

  const carica = useCallback(async () => {
    try { setDati(await catalogoApi.elenco(modello)); setErrore(null); } catch (e) { setErrore((e as Error).message); }
  }, [modello]);
  useEffect(() => { void carica(); }, [carica]);

  const esegui = async (f: () => Promise<unknown>, messaggio?: string) => {
    setOccupato(true); setInfo(null);
    try { await f(); if (messaggio) setInfo(messaggio); await carica(); } catch (e) { setErrore((e as Error).message); } finally { setOccupato(false); }
  };

  const { daApprovare, approvate, scartate } = useMemo(() => {
    const voci = dati?.voci ?? [];
    return {
      daApprovare: voci.filter(v => v.stato === 'proposta' || (v.stato === 'approvata' && v.nome_proposto)),
      approvate: voci.filter(v => v.stato === 'approvata'),
      scartate: voci.filter(v => v.stato === 'rifiutata'),
    };
  }, [dati]);

  const cerca = () => esegui(async () => {
    const r = await catalogoApi.ricerca();
    setInfo(`Ricerca finita: ${r.nuove} nuovi componenti proposti, ${r.differenze} nomi diversi da guardare` + (r.senza_modello ? `; ${r.senza_modello} codici senza modello nella descrizione (ignorati).` : '.'));
  });
  const aggiungi = () => esegui(async () => {
    await catalogoApi.aggiungi({ modello: nuovo.modello, codice_articolo: nuovo.codice, nome: nuovo.nome });
    setNuovo({ modello: nuovo.modello, codice: '', nome: '' });
  }, 'Componente aggiunto.');
  const salvaModifica = () => modifica && esegui(async () => {
    await catalogoApi.modifica(modifica.id, { modello: modifica.modello, nome: modifica.nome });
    setModifica(null);
  });

  const th = 'px-3 py-2 text-left text-xs font-semibold text-muted';
  const td = 'px-3 py-2 align-top';

  const Riga = ({ v }: { v: VoceCatalogo }) => (
    <tr className="border-t border-line">
      <td className={`${td} font-bold`}>{v.modello}</td>
      <td className={`${td} whitespace-nowrap`}>{v.codice_articolo}</td>
      <td className={td}>{v.nome}</td>
    </tr>
  );

  return (
    <div>
      <PageHeader
        title="Catalogo componenti"
        description="I componenti di ogni modello"
        actions={(
          <div className="flex flex-wrap items-start gap-2">
            <button className="btn-secondary" onClick={() => void scaricaFile('/api/ferrari/catalogo/excel', { nome: 'catalogo-componenti.xlsx' }).catch(e => setErrore((e as Error).message))}>Scarica Excel</button>
            {puoModificare && <ExcelImportButton endpoint="/api/ferrari/catalogo/import-excel" onDone={() => void carica()} label="Carica Excel" />}
            {puoModificare && <button className="btn-primary" disabled={occupato} onClick={cerca}>{occupato ? 'Cerco…' : 'Cerca negli ordini'}</button>}
          </div>
        )}
      />
      <Errore messaggio={errore} />
      <OrdiniNav />

      <ComeFunziona className="mb-4" riga="Un codice articolo = un componente: le proposte valgono solo se le approvi.">
        <p>
          Per ogni modello, i suoi componenti. «Cerca negli ordini» legge le descrizioni (es. <i>F171VS-PARAURTI ANTERIORE</i>) e propone i componenti.
          Una proposta vale solo se la approvi; quello che scrivi tu non lo cambia mai il programma.
          Per molti codici insieme: <b>Carica Excel</b> con le colonne <b>Codice</b>, <b>Modello</b>, <b>Componente</b> (una riga per codice; quello che carichi è approvato subito e aggiorna il componente se il codice esiste già). «Scarica Excel» dà lo stesso formato.
        </p>
      </ComeFunziona>
      {info && <div className="mb-4 rounded-ctl border border-line bg-white px-4 py-2 text-sm">{info}</div>}

      {dati && dati.modelli.length > 0 && (
        <div className="card d-print-none mb-4 !p-0">
          <FilterBar>
            <select className="input" aria-label="Modello" value={modello} onChange={e => setModello(e.target.value)}>
              <option value="">Tutti i modelli</option>
              {dati.modelli.map(m => <option key={m.modello} value={m.modello}>{m.modello} ({m.n})</option>)}
            </select>
          </FilterBar>
        </div>
      )}

      {daApprovare.length > 0 && (
        <section className="card mb-6 overflow-x-auto !p-0">
          <h2 className="px-4 pt-4 text-base font-semibold">Da approvare <StatusBadge tone="warning">{daApprovare.length}</StatusBadge></h2>
          <table className="mt-2 w-full text-sm">
            <thead><tr><th className={th}>Modello</th><th className={th}>Codice</th><th className={th}>Componente</th><th className={th}>Cosa</th><th /></tr></thead>
            <tbody>
              {daApprovare.map(v => (
                <tr key={v.id} className="border-t border-line">
                  <td className={`${td} font-bold`}>{v.modello}</td>
                  <td className={`${td} whitespace-nowrap`}>{v.codice_articolo}</td>
                  <td className={td}>{v.stato === 'proposta' ? v.nome : <>{v.nome}<span className="text-muted"> → </span><b>{v.nome_proposto}</b></>}</td>
                  <td className={`${td} text-muted`}>
                    {v.stato === 'proposta' ? `Nuovo, visto in ${v.n_commesse} commesse` : 'Negli ordini il nome è diverso'}
                  </td>
                  <td className={`${td} whitespace-nowrap text-right`}>
                    {puoModificare && (
                      <>
                        <button className="btn-primary mr-1 !py-0.5 text-xs" disabled={occupato} onClick={() => esegui(() => catalogoApi.approva(v.id))}>Approva</button>
                        <button className="btn-secondary !py-0.5 text-xs" disabled={occupato} onClick={() => esegui(() => catalogoApi.scarta(v.id))}>Scarta</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="card overflow-x-auto !p-0">
        <h2 className="px-4 pt-4 text-base font-semibold">Catalogo <span className="text-sm font-normal text-muted">{approvate.length} componenti</span></h2>
        {puoModificare && (
          <div className="d-print-none flex flex-wrap gap-2 px-4 pt-3">
            <input className="input !w-32" placeholder="Modello" value={nuovo.modello} onChange={e => setNuovo({ ...nuovo, modello: e.target.value })} />
            <input className="input !w-40" placeholder="Codice articolo" value={nuovo.codice} onChange={e => setNuovo({ ...nuovo, codice: e.target.value })} />
            <input className="input !w-64" placeholder="Nome del componente" value={nuovo.nome} onChange={e => setNuovo({ ...nuovo, nome: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter' && nuovo.modello && nuovo.codice && nuovo.nome) void aggiungi(); }} />
            <button className="btn-secondary" disabled={occupato || !nuovo.modello.trim() || !nuovo.codice.trim() || !nuovo.nome.trim()} onClick={aggiungi}>Aggiungi</button>
          </div>
        )}
        {approvate.length === 0 ? (
          <EmptyState title="Nessun componente approvato" hint={puoModificare ? 'Aggiungine uno a mano oppure usa «Cerca negli ordini» e approva le proposte.' : 'Non ci sono ancora componenti approvati.'}
            action={puoModificare && <button type="button" className="btn-secondary" disabled={occupato} onClick={cerca}>Cerca negli ordini</button>} />
        ) : (
          <table className="mt-2 w-full text-sm">
            <thead><tr><th className={th}>Modello</th><th className={th}>Codice</th><th className={th}>Componente</th><th className={th}>Origine</th><th /></tr></thead>
            <tbody>
              {approvate.map(v => (
                <tr key={v.id} className="border-t border-line">
                  {modifica?.id === v.id ? (
                    <>
                      <td className={td}><input className="input !w-28 !py-1" value={modifica.modello} onChange={e => setModifica({ ...modifica, modello: e.target.value })} /></td>
                      <td className={`${td} whitespace-nowrap`}>{v.codice_articolo}</td>
                      <td className={td}><input className="input !py-1" value={modifica.nome} onChange={e => setModifica({ ...modifica, nome: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') void salvaModifica(); }} /></td>
                      <td className={td} />
                      <td className={`${td} whitespace-nowrap text-right`}>
                        <button className="btn-primary mr-1 !py-0.5 text-xs" disabled={occupato} onClick={salvaModifica}>Salva</button>
                        <button className="btn-secondary !py-0.5 text-xs" onClick={() => setModifica(null)}>Annulla</button>
                      </td>
                    </>
                  ) : (
                    <>
                      <td className={`${td} font-bold`}>{v.modello}</td>
                      <td className={`${td} whitespace-nowrap`}>{v.codice_articolo}</td>
                      <td className={td}>{v.nome}</td>
                      <td className={td}><StatusBadge tone={v.origine === 'manuale' ? 'info' : 'neutral'}>{v.origine === 'manuale' ? 'Scritto da te' : 'Letto dagli ordini'}</StatusBadge></td>
                      <td className={`${td} whitespace-nowrap text-right`}>
                        {puoModificare && (
                          <>
                            <button className="btn-secondary mr-1 !py-0.5 text-xs" onClick={() => setModifica({ id: v.id, modello: v.modello, nome: v.nome })}>Modifica</button>
                            <button className="btn-secondary !py-0.5 text-xs" disabled={occupato}
                              onClick={async () => { if (await confirm({ title: `Eliminare ${v.codice_articolo} (${v.nome}) dal catalogo?`, confirmLabel: 'Elimina', danger: true })) void esegui(() => catalogoApi.elimina(v.id)); }}>Elimina</button>
                          </>
                        )}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {scartate.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-muted">Scartati ({scartate.length}): non si riconsigliano</summary>
          <table className="mt-2 w-full rounded-card border border-line bg-white"><tbody>{scartate.map(v => (
            <tr key={v.id} className="border-t border-line first:border-t-0">
              <Riga v={v} />
              <td className={`${td} text-right`}>{puoModificare && <button className="btn-secondary !py-0.5 text-xs" onClick={() => void esegui(() => catalogoApi.elimina(v.id))}>Elimina</button>}</td>
            </tr>
          ))}</tbody></table>
        </details>
      )}
      {dialog}
    </div>
  );
}
