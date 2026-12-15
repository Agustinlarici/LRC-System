// Fatturazione: sincronizzazione da BC (simulato) verso fatt_riga, con PostgreSQL vero.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

vi.mock('../../edi/dynamics-client.js', () => ({
  getShipments: vi.fn(async () => [
    { shipment_id: 'D1', shipment_date: '2026-01-10', customer_account: 'C1', line_count: 2 },
    { shipment_id: 'D2', shipment_date: '2026-01-11', customer_account: 'C1', line_count: 1 },
  ]),
}));
vi.mock('../bc.js', () => ({
  getFornitoriRiceventi: vi.fn(async () => new Map<string, string[]>()),
  getRigheDespachi: vi.fn(async (ids: string[]) => ids.flatMap(id => [
    { shipment_id: id, line_no: 1, article_code: 'ART1', quantity: 2, order_no: 'O1', descrizione: 'PPE1 ROSSO' },
    ...(id === 'D1' ? [{ shipment_id: id, line_no: 2, article_code: 'ART2', quantity: 1, order_no: 'O1', descrizione: '' }] : []),
  ])),
}));

describe.skipIf(!URL)('Fatturazione — sincronizzazione', () => {
  let db: typeof import('../../../db/client.js').db;
  let sync: typeof import('../sync.js');
  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    db = (await import('../../../db/client.js')).db;
    sync = await import('../sync.js');
  });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => {
    await db`TRUNCATE fatt_riga`;
    await db`DELETE FROM fatt_conto`; await db`INSERT INTO fatt_conto (conto) VALUES ('C1')`;
    await db`UPDATE fatt_sync_stato SET ultima_sync = NULL, in_corso_da = NULL, errore = NULL`;
  });

  it('copia le righe, è ripetibile e aggiorna lo stato', async () => {
    expect(await sync.sincronizza()).toBe(3);
    expect(await sync.sincronizza()).toBe(3);                                     // niente duplicati
    expect((await db<{ n: string }[]>`SELECT count(*)::text n FROM fatt_riga`)[0]!.n).toBe('3');
    const [st] = await db<{ ultima_sync: Date | null; in_corso_da: Date | null; errore: string | null }[]>`SELECT * FROM fatt_sync_stato`;
    expect(st!.ultima_sync).not.toBeNull();
    expect(st!.in_corso_da).toBeNull();
  });

  it('legge tutti i despachi anche oltre una pagina (nessun taglio silenzioso)', async () => {
    const { getShipments } = await import('../../edi/dynamics-client.js');
    const mk = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => (
      { shipment_id: `P${a + i}`, shipment_date: '2026-01-10', customer_account: 'C1', line_count: 1 }));
    vi.mocked(getShipments).mockResolvedValueOnce(mk(0, 500) as never).mockResolvedValueOnce(mk(500, 503) as never);
    expect(await sync.sincronizza()).toBe(503);                                   // 1 riga per despacho (solo D1 ne ha 2)
  });

  it('con un periodo rilegge da BC solo quelle date (da/a)', async () => {
    const { getShipments } = await import('../../edi/dynamics-client.js');
    vi.mocked(getShipments).mockClear();
    await sync.sincronizza();
    expect(vi.mocked(getShipments).mock.calls[0]![2]).toBeUndefined();            // normale: nessuna data finale
    await db`UPDATE fatt_sync_stato SET in_corso_da = NULL`;
    vi.mocked(getShipments).mockClear();
    expect(await sync.avviaSync()).toBe(true);
    await sync.sincronizzaGiaAvviata({ da: '2026-01-01', a: '2026-01-31' });
    const call = vi.mocked(getShipments).mock.calls[0]!;
    expect(call[1]).toBe('2026-01-01');
    expect(call[2]).toBe('2026-01-31');
  });

  it('una sola sincronizzazione alla volta', async () => {
    await db`UPDATE fatt_sync_stato SET in_corso_da = now()`;
    expect(await sync.sincronizza()).toBe(-1);
    await db`UPDATE fatt_sync_stato SET in_corso_da = now() - interval '2 hours'`;   // bloccata da troppo: si riparte
    expect(await sync.sincronizza()).toBe(3);
  });

  it('interroga BC per i fornitori anche senza [MARCA] in descrizione se una regola normale ha un passo-marca', async () => {
    const { getRigheDespachi, getFornitoriRiceventi } = await import('../bc.js');
    const riga = (line_no: number, article_code: string, descrizione: string, commessa: string) =>
      ({ shipment_id: 'D1', line_no, article_code, quantity: 1, order_no: 'O1', descrizione, descrizione_articolo: '', lsa_model: '', commessa });
    vi.mocked(getRigheDespachi).mockResolvedValueOnce([riga(1, 'ART1', 'PARAURTI PNMT', 'C100'), riga(2, 'ART1', 'PARAURTI ROSSO', 'C101'), riga(3, 'ART2', 'PNMT', 'C102')] as never);
    vi.mocked(getFornitoriRiceventi).mockClear();
    vi.mocked(getFornitoriRiceventi).mockResolvedValue(new Map([['C100|ART1', ['F3454']]]));
    await db`DELETE FROM fatt_regola`; await db`DELETE FROM fatt_regola_forn`;
    await db`INSERT INTO fatt_regola_forn (nome, attiva, marca, article_code, fornitore, prezzo) VALUES ('', true, 'CPC', '*', 'F3454', 0)`;
    await db`INSERT INTO fatt_regola (ordine, nome, attiva, article_code, prezzo, condizioni) VALUES (1, 'PNMT CPC', true, 'ART1', 921.46,
      ${db.json([{ passi: [{ cerca: ['PNMT'], finestra: null }, { cerca: ['[CPC]'], finestra: null }] }])})`;
    try {
      await db`UPDATE fatt_sync_stato SET in_corso_da = NULL`;
      expect(await sync.sincronizza()).toBe(3);
      // solo la riga ART1 con PNMT (regola con passo-marca che si applicherebbe) va in BC: la 2 non ha PNMT, la 3 e' di un altro articolo
      expect(vi.mocked(getFornitoriRiceventi).mock.calls[0]![0]).toEqual([{ article_code: 'ART1', commessa: 'C100' }]);
      const righe = await db<{ line_no: number; fornitori: string }[]>`SELECT line_no, fornitori FROM fatt_riga ORDER BY line_no`;
      expect(righe.map(x => x.fornitori)).toEqual(['F3454', '', '']);
    } finally {
      await db`DELETE FROM fatt_regola`; await db`DELETE FROM fatt_regola_forn`;
    }
  });
});
