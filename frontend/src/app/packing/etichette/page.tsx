'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '@/lib/api';
import { fmtDatetime } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { CSS_STAMPA, DatiEtichetta, Etichetta } from './Etichetta';

interface Spedizione {
  id:               number;
  destination_name: string | null;
  type:             string | null;
  created_at:       string;
  pallets:          number;
  total_items:      number;
}

interface Dettaglio {
  id:         number;
  type:       string | null;   // il backend ci mette il nome della destinazione, se c'è
  created_at: string;
  pallets: {
    number: number;
    items: { pallet_item_id: number; article_code: string; description: string | null; quantity: number; commessa: string | null }[];
  }[];
}

function etichetteDi(d: Dettaglio): DatiEtichetta[] {
  const righe = d.pallets.flatMap(p => p.items.map(it => ({ bancale: p.number, it })));
  const bancali = [...new Set(righe.map(r => r.bancale))];   // solo quelli con scatole
  return righe.map(({ bancale, it }, i) => ({
    id:           it.pallet_item_id,
    spedizione:   d.id,
    destinazione: d.type || '—',
    data:         d.created_at,
    bancale:      bancali.indexOf(bancale) + 1,
    bancali:      bancali.length,
    scatola:      i + 1,
    scatole:      righe.length,
    codice:       it.article_code,
    descrizione:  it.description,
    quantita:     it.quantity,
    commessa:     it.commessa,
  }));
}

export default function EtichetteControlloPage() {
  const [lista,     setLista]     = useState<Spedizione[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [scelte,    setScelte]    = useState<Set<number>>(new Set());
  const [visibili,  setVisibili]  = useState(40);
  const [etichette, setEtichette] = useState<DatiEtichetta[]>([]);
  const [preparo,   setPreparo]   = useState(false);
  const [errore,    setErrore]    = useState('');

  useEffect(() => {
    document.title = 'Etichette controlli — STR';
    // Il backend le restituisce già dalla più nuova alla più vecchia
    api.get<Spedizione[]>('/api/pack/packing-lists')
      .then(data => setLista(data.filter(s => s.total_items > 0)))
      .catch(() => setErrore('Impossibile caricare le spedizioni.'))
      .finally(() => setLoading(false));
  }, []);

  // Si stampa solo quando le etichette sono nel DOM e il logo è caricato
  useEffect(() => {
    if (etichette.length === 0) return;
    const immagini = Array.from(document.querySelectorAll<HTMLImageElement>('.etichette-stampa img'));
    Promise.all(immagini.map(img => img.decode().catch(() => {}))).then(() => window.print());
  }, [etichette]);

  function cambia(id: number) {
    setScelte(prev => {
      const n = new Set(prev);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  }

  async function stampa() {
    setPreparo(true);
    setErrore('');
    try {
      // Si rileggono al momento della stampa (dati aggiornati), nell'ordine della lista
      const dettagli = await Promise.all(
        lista.filter(s => scelte.has(s.id)).map(s => api.get<Dettaglio>(`/api/pack/packing-lists/${s.id}`)),
      );
      setEtichette(dettagli.flatMap(etichetteDi));
    } catch {
      // Niente stampa parziale: mancherebbero etichette senza che nessuno se ne accorga
      setErrore('Errore nel caricamento: nessuna etichetta stampata. Riprova.');
    } finally {
      setPreparo(false);
    }
  }

  return (
    <div>
      <style>{CSS_STAMPA}</style>
      <PageHeader
        back={{ label: 'Packing', href: '/packing' }}
        title="Etichette controlli"
        description="Seleziona le spedizioni: esce un'etichetta 10 × 8 cm per ogni scatola."
        actions={<>
          {scelte.size > 0 && <Button variant="ghost" onClick={() => setScelte(new Set())}>Deseleziona</Button>}
          <Button variant="primary" onClick={stampa} disabled={scelte.size === 0 || preparo}>
            {preparo ? 'Preparo…' : `Stampa (${scelte.size})`}
          </Button>
        </>}
      />

      {errore && <p role="alert" className="mb-4 text-sm text-danger">{errore}</p>}

      {loading ? (
        <SkeletonTable rows={6} cols={6} />
      ) : lista.length === 0 ? (
        !errore && <div className="card"><EmptyState title="Nessuna spedizione disponibile" /></div>
      ) : (
        <div className="card overflow-x-auto !p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-muted">
                <th className="w-10 px-4 py-3" />
                <th className="px-4 py-3 font-medium">N.</th>
                <th className="px-4 py-3 font-medium">Data</th>
                <th className="px-4 py-3 font-medium">Destinazione</th>
                <th className="px-4 py-3 text-center font-medium">Pallet</th>
                <th className="px-4 py-3 text-center font-medium">Tot. pezzi</th>
              </tr>
            </thead>
            <tbody>
              {lista.slice(0, visibili).map(s => (
                <tr key={s.id} onClick={() => cambia(s.id)}
                  className={`cursor-pointer border-b border-line ${scelte.has(s.id) ? 'bg-accent/10' : 'hover:bg-stone-50'}`}>
                  <td className="px-4 py-3">
                    <input type="checkbox" checked={scelte.has(s.id)} aria-label={`Spedizione ${s.id}`}
                      onChange={() => cambia(s.id)} onClick={e => e.stopPropagation()} />
                  </td>
                  <td className="px-4 py-3 text-muted">{s.id}</td>
                  <td className="px-4 py-3">{fmtDatetime(s.created_at)}</td>
                  <td className="px-4 py-3 font-medium">{s.destination_name || s.type || '—'}</td>
                  <td className="px-4 py-3 text-center">{s.pallets}</td>
                  <td className="px-4 py-3 text-center">{s.total_items}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {lista.length > visibili && (
        <div className="mt-4 flex justify-center">
          <Button onClick={() => setVisibili(v => v + 40)}>Mostra di più</Button>
        </div>
      )}

      {etichette.length > 0 && createPortal(
        <div className="etichette-stampa">{etichette.map(d => <Etichetta key={d.id} d={d} />)}</div>,
        document.body,
      )}
    </div>
  );
}
