// Le righe d'ordine lette dalle tabelle devono essere quelle della vista prod_order_unified (0043). Dati inventati. Serve FERRARI_TEST_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

describe.skipIf(!URL)('Ordini produzione — righe d\'ordine senza la vista', () => {
  let db: typeof import('../../../db/client.js').db;
  let righeOrdini: typeof import('../ordini-sorgente.js').righeOrdini;
  const pulisci = async () => {
    await db`DELETE FROM prod_order WHERE commessa LIKE '0993%' OR commessa LIKE '993%'`;   // anche quella scritta senza zero iniziale
    await db`DELETE FROM edi_ferrari_delins WHERE commessa LIKE '0993%'`;
    await db`DELETE FROM prod_forecast_chiuso WHERE commessa LIKE '0993%'`;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    db = (await import('../../../db/client.js')).db;
    righeOrdini = (await import('../ordini-sorgente.js')).righeOrdini;
    await pulisci();
    const conf = (commessa: string, art: string, present: boolean, d: string, e: string, sig: string) => db`
      INSERT INTO prod_order (codice_articolo, commessa, description, description_extension, present_now, row_sig) VALUES (${art}, ${commessa}, ${d}, ${e}, ${present}, ${sig.padEnd(32, '0')})`;
    const fc = (commessa: string, art: string, d: string, ft3: string, tipo: 'Forecast' | 'Altro', sched = 'x') => db`
      INSERT INTO edi_ferrari_delins (codice_articolo, commessa, descrizione, ft3_testo, tipo_documento, tipo_schedulazione) VALUES (${art}, ${commessa}, ${d}, ${ft3}, ${tipo}, ${sched})`;
    await conf('0993001', 'T-A', true, 'Paraurti', 'rosso', 'a1');          // confermato, con zero iniziale
    await conf('993001', 'T-B', true, 'Spoiler', '', 'a2');                  // confermato, senza zero
    await conf('0993001', 'T-C', false, 'Non piu\' presente', '', 'a3');     // confermato ma non presente: non conta
    await conf('0993002', '', true, 'Senza codice', '', 'a4');               // senza codice articolo: non conta
    await fc('0993001', 'T-A', 'Forecast gia\' confermato', 'x', 'Forecast'); // coperto dal confermato: non conta
    await fc('0993001', 'T-D', 'Forecast nuovo', 'ft3 nuovo', 'Forecast');    // conta
    await fc('0993003', 'T-E', 'Forecast per schedulazione', '', 'Altro', 'Forecast');  // conta (tipo_schedulazione)
    await fc('0993003', 'T-F', 'Non forecast', '', 'Altro');                   // non conta
    await fc('0993004', 'T-G', 'Forecast chiuso', '', 'Forecast');           // chiuso: non conta
    await db`INSERT INTO prod_forecast_chiuso (codice_articolo, commessa) VALUES ('T-G', '0993004')`;
  });
  afterAll(async () => { await pulisci(); await db?.end(); });

  it('stesse righe della vista, con le stesse esclusioni', async () => {
    const chiavi = ['993001', '993002', '993003', '993004', '993999'];
    const dalleTabelle = await righeOrdini(chiavi);
    const dallaVista = await db<{ chiave: string; codice: string; testo: string }[]>`
      SELECT ltrim(commessa, '0') AS chiave, codice_articolo AS codice, concat_ws(' ', descrizione, descrizione_estesa) AS testo
      FROM prod_order_unified WHERE ltrim(commessa, '0') = ANY(${chiavi}) AND codice_articolo <> ''`;
    const ordina = (r: { chiave: string; codice: string; testo: string }[]) => [...r].map(x => ({ ...x })).sort((a, b) => (a.chiave + a.codice + a.testo).localeCompare(b.chiave + b.codice + b.testo));
    expect(ordina(dalleTabelle)).toEqual(ordina(dallaVista));
    // e quello che ci si aspetta: T-A, T-B (confermati), T-D, T-E (forecast); non T-C, T-F, T-G, il forecast di T-A, la riga senza codice
    expect(dalleTabelle.map(r => r.codice).sort()).toEqual(['T-A', 'T-B', 'T-D', 'T-E']);
    expect(dalleTabelle.find(r => r.codice === 'T-D')).toMatchObject({ chiave: '993001', testo: 'Forecast nuovo ft3 nuovo' });
  });

  it('nessuna commessa: niente righe', async () => {
    expect(await righeOrdini([])).toEqual([]);
  });
});
