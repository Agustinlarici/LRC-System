import { fmtDatetime } from '@/lib/utils';

export interface DatiEtichetta {
  id:           number;       // pallet_item_id: una riga scansionata = una cassa
  spedizione:   number;
  destinazione: string;
  data:         string;
  bancale:      number;
  bancali:      number;       // bancali con almeno una scatola
  pezzi:        number;       // totale della spedizione
  scatola:      number;       // progressivo dentro la spedizione
  scatole:      number;
  codice:       string;
  descrizione:  string | null;
  quantita:     number;
  commessa:     string | null;
}

// Corpo del codice in base alla lunghezza, per non tagliarlo mai (i codici arrivano a 50 caratteri)
const corpoCodice = (n: number) => (n <= 14 ? '9mm' : n <= 18 ? '7mm' : n <= 24 ? '5.5mm' : '4mm');
const corpoQuantita = (n: number) => (n <= 3 ? '13mm' : n <= 4 ? '11mm' : '9mm');

// Etichetta 100 × 80 mm in solo nero: la ZD621 stampa termico, i colori e i grigi vengono male.
export function Etichetta({ d }: { d: DatiEtichetta }) {
  return (
    <div className="etichetta">
      <div className="riga testata">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="STR" />
        <div className="titolo">ETICHETTA CONTROLLO</div>
      </div>

      <div className="spedizione">
        <div className="riga">
          <strong>Spedizione n. {d.spedizione}</strong>
          <span>{fmtDatetime(d.data)}</span>
        </div>
        <div className="riga">
          <strong className="destinazione">{d.destinazione}</strong>
          <span className="totali">Pallet: {d.bancali} · Tot. pezzi: {d.pezzi}</span>
        </div>
      </div>

      <div className="blocco">
        <div className="nome">CODICE</div>
        <div className="codice" style={{ fontSize: corpoCodice(d.codice.length) }}>{d.codice}</div>
        <div className="descrizione">{d.descrizione}</div>
      </div>

      <div className="riga centro">
        <div className="campo quantita">
          <div className="nome">QUANTITÀ</div>
          <div className="numero" style={{ fontSize: corpoQuantita(String(d.quantita).length) }}>{d.quantita}</div>
        </div>
        <div className="campo">
          <div className="nome">COMMESSA</div>
          <div className="valore">{d.commessa || '—'}</div>
        </div>
      </div>

      <div className="riga piede">
        <span className="bancale">BANCALE {d.bancale}</span>
        <span>Scatola {d.scatola} / {d.scatole}</span>
      </div>
    </div>
  );
}

// @page vale solo finché la pagina delle etichette è aperta: non tocca le altre stampe.
export const CSS_STAMPA = `
.etichette-stampa { display: none; }
@media print {
  @page { size: 100mm 80mm; margin: 0; }
  html, body { display: block !important; height: auto !important; margin: 0 !important; background: #fff !important; }
  body > *:not(.etichette-stampa) { display: none !important; }
  .etichette-stampa { display: block; }
  .etichetta {
    box-sizing: border-box; width: 100mm; height: 80mm; padding: 3mm; overflow: hidden;
    display: flex; flex-direction: column; color: #000; line-height: 1.2; font-size: 3mm;
    break-after: page;
  }
  .etichetta:last-child { break-after: auto; }
  .etichetta .riga { display: flex; justify-content: space-between; gap: 3mm; }
  .etichetta .testata { align-items: center; border-bottom: 0.6mm solid #000; padding-bottom: 1.5mm; }
  .etichetta .testata img { height: 8mm; width: auto; filter: brightness(0); }
  .etichetta .spedizione { padding: 1mm 0; border-bottom: 0.3mm solid #000; font-size: 3.8mm; }
  .etichetta .destinazione { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .etichetta .totali { white-space: nowrap; font-size: 3.2mm; }
  .etichetta .titolo { font-size: 4mm; font-weight: 700; }
  .etichetta .blocco { padding: 1.5mm 0; border-bottom: 0.3mm solid #000; }
  .etichetta .nome { font-size: 2.5mm; letter-spacing: 0.3mm; }
  .etichetta .codice { min-height: 10mm; display: flex; align-items: center; font-weight: 800; overflow-wrap: anywhere; }
  .etichetta .descrizione { height: 7.2mm; overflow: hidden; font-size: 3mm; }
  .etichetta .centro { flex: 1; min-height: 0; padding-top: 1.5mm; }
  .etichetta .campo { min-width: 0; flex: 1; }
  .etichetta .quantita { flex: 0 0 38mm; border-right: 0.3mm solid #000; }
  .etichetta .numero { font-weight: 800; line-height: 1.1; }
  .etichetta .valore { font-size: 4.2mm; font-weight: 700; max-height: 10mm; overflow: hidden; overflow-wrap: anywhere; margin-bottom: 1mm; }
  .etichetta .piede { border-top: 0.6mm solid #000; padding-top: 1mm; font-size: 4mm; font-weight: 700; align-items: center; }
  .etichetta .bancale { font-size: 6mm; font-weight: 800; }
}
`;
