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
  getFatturato: vi.fn(async () => new Map()),
  getListino: vi.fn(async () => new Map()),
  getColori: vi.fn(async () => ({ incrementi: new Map(), famiglie: new Map() })),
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

  describe('fatturato', () => {
    const riga = (line_no: number, order_no: string, order_line_no: number) =>
      ({ shipment_id: 'D1', line_no, article_code: 'ART1', quantity: 2, order_no, order_line_no, descrizione: 'X', descrizione_articolo: '', lsa_model: '', commessa: '' });

    it('salva importo, quantita e numero di spedizioni letti da BC; senza fattura 0; riga senza ordine NULL', async () => {
      const { getRigheDespachi, getFatturato } = await import('../bc.js');
      vi.mocked(getRigheDespachi).mockResolvedValueOnce([riga(1, 'O1', 10000), riga(2, 'O2', 20000), riga(3, '', 0)] as never);
      vi.mocked(getFatturato).mockClear();
      vi.mocked(getFatturato).mockResolvedValueOnce(new Map([['O1|10000', { qta: 2, importo: 100, nSped: 1 }], ['O2|20000', { qta: 0, importo: 0, nSped: 1 }]]));
      expect(await sync.sincronizza()).toBe(3);
      expect(vi.mocked(getFatturato).mock.calls[0]![0]).toEqual([
        { order_no: 'O1', order_line_no: 10000 }, { order_no: 'O2', order_line_no: 20000 }, { order_no: '', order_line_no: 0 }]);
      const r = await db<{ line_no: number; fatt_importo: string | null; fatt_qta: string | null; fatt_n_sped: number | null }[]>`
        SELECT line_no, fatt_importo::text, fatt_qta::text, fatt_n_sped FROM fatt_riga WHERE shipment_id = 'D1' ORDER BY line_no`;
      expect(r.map(x => [x.fatt_importo, x.fatt_qta, x.fatt_n_sped])).toEqual([['100.00', '2.0000', 1], ['0.00', '0.0000', 1], [null, null, null]]);
    });

    it('se BC non risponde sul fatturato la sincronizzazione continua e le righe restano NULL (non lette)', async () => {
      const { getRigheDespachi, getFatturato } = await import('../bc.js');
      vi.mocked(getRigheDespachi).mockResolvedValueOnce([riga(1, 'O1', 10000)] as never);
      vi.mocked(getFatturato).mockRejectedValueOnce(new Error('timeout'));
      expect(await sync.sincronizza()).toBe(1);
      const [r] = await db<{ fatt_qta: string | null }[]>`SELECT fatt_qta::text FROM fatt_riga WHERE shipment_id = 'D1'`;
      expect(r!.fatt_qta).toBeNull();
      const [st] = await db<{ errore: string | null; ultima_sync: Date | null }[]>`SELECT errore, ultima_sync FROM fatt_sync_stato`;
      expect(st!.errore).toBeNull(); expect(st!.ultima_sync).not.toBeNull();
    });
  });

  describe('listino', () => {
    const riga = (line_no: number, article_code: string) =>
      ({ shipment_id: 'D1', line_no, article_code, quantity: 1, order_no: '', order_line_no: 0, descrizione: 'X', descrizione_articolo: '', lsa_model: '', commessa: '' });
    const lr = (x: object) => ({ tipo: 0, codice: 'C1', inizio: '', fine: '', prezzo: 100, valuta: '', qtaMinima: 0, variante: '', ...x });

    it('salva stato e prezzo del listino per cliente e data della spedizione (D1 = 2026-01-10, cliente C1)', async () => {
      const { getRigheDespachi, getListino } = await import('../bc.js');
      vi.mocked(getRigheDespachi).mockResolvedValueOnce([riga(1, 'ART1'), riga(2, 'ART2'), riga(3, 'ART3'), riga(4, 'ART4')] as never);
      vi.mocked(getListino).mockResolvedValueOnce(new Map([
        ['ART1', [lr({ prezzo: 95, inizio: '2025-01-01' }), lr({ prezzo: 99.5, inizio: '2026-01-01' }), lr({ prezzo: 120, inizio: '2026-06-01' })]],   // il prezzo di gennaio, non quello futuro
        ['ART2', [lr({ prezzo: 80, inizio: '2026-03-01' })]],                                                                                          // non ancora valido
        ['ART3', [lr({ prezzo: 80, codice: 'C9' })]],                                                                                                  // solo di un altro cliente
      ]));
      expect(await sync.sincronizza()).toBe(4);
      const r = await db<{ line_no: number; listino_stato: string | null; listino_prezzo: string | null }[]>`
        SELECT line_no, listino_stato, listino_prezzo::text FROM fatt_riga WHERE shipment_id = 'D1' ORDER BY line_no`;
      expect(r.map(x => [x.listino_stato, x.listino_prezzo])).toEqual([['ok', '99.50000'], ['scaduto', null], ['assente', null], ['assente', null]]);
    });

    it('se BC non risponde sul listino la sincronizzazione continua e le righe restano NULL (valgono le regole)', async () => {
      const { getRigheDespachi, getListino } = await import('../bc.js');
      vi.mocked(getRigheDespachi).mockResolvedValueOnce([riga(1, 'ART1')] as never);
      vi.mocked(getListino).mockRejectedValueOnce(new Error('timeout'));
      expect(await sync.sincronizza()).toBe(1);
      const [r] = await db<{ listino_stato: string | null }[]>`SELECT listino_stato FROM fatt_riga WHERE shipment_id = 'D1'`;
      expect(r!.listino_stato).toBeNull();
      const [st] = await db<{ errore: string | null }[]>`SELECT errore FROM fatt_sync_stato`;
      expect(st!.errore).toBeNull();
    });
  });

  describe('colore', () => {
    const riga = (line_no: number, article_code: string, descrizione: string) =>
      ({ shipment_id: 'D1', line_no, article_code, quantity: 1, order_no: '', order_line_no: 0, descrizione, descrizione_articolo: '', lsa_model: '', commessa: '' });
    const fc = (x: object) => ({ famiglia: 'RAL', colore: '9005', inizio: '', fine: '', parolaChiave: 'NERO', priorita: 1, ...x });

    it('salva stato, importo e codice del colore decisi dalla parola chiave nella descrizione (D1 = 2026-01-10)', async () => {
      const { getRigheDespachi, getColori } = await import('../bc.js');
      vi.mocked(getRigheDespachi).mockResolvedValueOnce([riga(1, 'ART1', 'KIT NERO'), riga(2, 'ART1', 'KIT BIANCO'), riga(3, 'ART2', 'KIT NERO')] as never);
      vi.mocked(getColori).mockResolvedValueOnce({
        incrementi: new Map([['ART1', [{ famiglia: 'RAL', colore: '9005', importo: 120 }]]]),
        famiglie: new Map([['RAL|9005', [fc({}), fc({ parolaChiave: 'BLACK', inizio: '2026-06-01' })]]]),
      } as never);
      expect(await sync.sincronizza()).toBe(3);
      const r = await db<{ line_no: number; colore_stato: string | null; colore_prezzo: string | null; colore_codice: string | null }[]>`
        SELECT line_no, colore_stato, colore_prezzo::text, colore_codice FROM fatt_riga WHERE shipment_id = 'D1' ORDER BY line_no`;
      expect(r.map(x => [x.colore_stato, x.colore_prezzo, x.colore_codice])).toEqual([['ok', '120.00000', 'RAL/9005'], ['nessun_colore', null, null], ['assente', null, null]]);
    });

    it('se BC non risponde sul colore la sincronizzazione continua e le righe restano NULL (valgono le regole)', async () => {
      const { getRigheDespachi, getColori } = await import('../bc.js');
      vi.mocked(getRigheDespachi).mockResolvedValueOnce([riga(1, 'ART1', 'KIT NERO')] as never);
      vi.mocked(getColori).mockRejectedValueOnce(new Error('timeout'));
      expect(await sync.sincronizza()).toBe(1);
      const [r] = await db<{ colore_stato: string | null }[]>`SELECT colore_stato FROM fatt_riga WHERE shipment_id = 'D1'`;
      expect(r!.colore_stato).toBeNull();
    });
  });
});
