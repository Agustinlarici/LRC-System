// Prezzi (prova) con PostgreSQL vero: regole di prezzo e confronto con la fatturazione attuale. Dati inventati. Serve FERRARI_TEST_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

describe.skipIf(!URL)('Prezzi (prova) — confronto con la fatturazione attuale', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let admin: string;
  let senza: string;
  const chiama = (metodo: string, percorso: string, token?: string, body?: unknown) =>
    app.request(`/api/ferrari${percorso}`, {
      method: metodo, headers: { ...(token ? { Cookie: `lrc_session=${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const pulisci = async () => {
    await db`DELETE FROM ferrari_regola_prezzo WHERE nome LIKE 'TEST-%'`;
    await db`DELETE FROM ferrari_regola_ordine WHERE nome LIKE 'TEST-%'`;
    await db`DELETE FROM ferrari_catalogo_componente WHERE codice_articolo LIKE 'PRZ-%'`;
    await db`DELETE FROM prod_order WHERE codice_articolo LIKE 'PRZ-%'`;
    await db`DELETE FROM fatt_riga WHERE shipment_id LIKE 'TEST-PRZ%'`;
    await db`DELETE FROM fatt_regola WHERE nome LIKE 'TEST-%'`;
    await db`DELETE FROM fatt_conto WHERE conto = 'TESTPRZ'`;
    // ferrari_file e' di sola aggiunta (niente DELETE): la scheda di prova si mette da parte
    await db`UPDATE ferrari_file SET stato = 'RIFIUTATO', commessa = NULL WHERE commessa = '991002' AND filename = 'test-prz.xlsx'`;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-prezzi';
    const { ferrariRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    app = new Hono().route('/api/ferrari', ferrariRoutes);
    const firma = (p: object) => jwt.sign(p, process.env.JWT_SECRET!, { expiresIn: '1h' });
    admin = firma({ id: 900001, username: 'admin-test', display_name: 'Admin', role: 'admin' });
    senza = firma({ id: 900002, username: 'utente-test', display_name: 'Utente', role: 'user' });
    await pulisci();
    const canonico = { schema_version: 1, source: { filename: 'x', sha256: 'x', format: 'x', sheet: 'x' },
      header: { commessa: '991002', variante: {}, tipo_matricola: { modello: 'ZZ200' }, destinazione: {}, telaio: null },
      opzioni: [{ riga: 5, sezione: null, codice: 'ZZ02', descrizione: 'Colore', valore: 'Rosso', nota: '', blocchi_testo: [] }], anomalie: [], celle: [] };
    await db`INSERT INTO ferrari_file (filename, sha256, size_bytes, original, stato, commessa, modello, canonico, caricato_da)
             VALUES ('test-prz.xlsx', md5(random()::text) || md5(random()::text), 1, ${Buffer.from([0])}, 'VALIDATO', '991002', 'ZZ200', ${db.json(canonico)}, 'test')`;
    await db`INSERT INTO ferrari_catalogo_componente (modello, codice_articolo, nome, origine, stato, creato_da)
             VALUES ('ZZ200', 'PRZ-1', 'Spoiler prezzo', 'manuale', 'approvata', 'test')`;
    await db`INSERT INTO prod_order (codice_articolo, commessa, description, description_extension, row_sig)
             VALUES ('PRZ-1', '0991002', 'ZZ200-SPOILER PREZZO', 'verniciato ROSSO', md5('prz-ord'))`;
    await db`INSERT INTO ferrari_regola_ordine (nome, etichetta, componenti, scheda, nota, creato_da)
             VALUES ('TEST-colore', 'Colore', ${['Spoiler prezzo']}, ${db.json({ sigle: ['ZZ02'], leggi: 'valore' })},
                     ${db.json({ passi: [{ cerca: ['ROSSO', 'NERO'], finestra: null }], tutti: false })}, 'test')`;
    await db`INSERT INTO fatt_conto (conto) VALUES ('TESTPRZ') ON CONFLICT DO NOTHING`;   // il conto non dipende da quello che hanno lasciato gli altri test
    // fatturazione attuale: un prezzo base di 100 per l'articolo
    await db`INSERT INTO fatt_regola (ordine, nome, attiva, article_code, prezzo, condizioni) VALUES (1, 'TEST-base', true, 'PRZ-1', 100, '[]'::jsonb)`;
    await db`INSERT INTO fatt_riga (shipment_id, line_no, shipment_date, customer_account, article_code, quantity, order_no, descrizione, commessa)
             VALUES ('TEST-PRZ1', 1, now()::date, 'TESTPRZ', 'PRZ-1', 2, 'O1', 'testo prova', '0991002')`;
  });
  afterAll(async () => { await pulisci(); await db?.end(); });

  const regolaP = { nome: 'TEST-rosso', article_code: 'PRZ-1', componente: 'Spoiler prezzo', condizioni: [{ etichetta: 'Colore', valori: ['ROSSO'] }], prezzo: 100 };
  const confronto = async (q = '?commessa=991002&solo=tutte') => (await (await chiama('GET', `/prezzi/confronto${q}`, admin)).json()) as {
    riepilogo: { righe: number; uguali: number; diverse: number; totale_attuale: number; totale_nuovo: number };
    righe: { stato: string; nuovo: { prezzo: number }; attuale: { prezzo: number } }[];
  };

  it('senza regole di prezzo il nuovo e\' 0 e la riga e\' diversa; con la regola giusta coincide con l\'attuale', async () => {
    let c = await confronto();
    expect(c.righe[0]).toMatchObject({ stato: 'diverso', attuale: { prezzo: 100 }, nuovo: { prezzo: 0 } });
    expect((await chiama('POST', '/prezzi/regole', admin, regolaP)).status).toBe(200);
    c = await confronto();
    expect(c.righe[0]).toMatchObject({ stato: 'uguale', nuovo: { prezzo: 100 } });
    expect(c.riepilogo).toMatchObject({ righe: 1, uguali: 1, diverse: 0, totale_attuale: 200, totale_nuovo: 200 });
    // «solo differenze» (default) non mostra la riga uguale
    expect((await confronto('?commessa=991002')).righe).toEqual([]);
  });

  it('prezzo diverso = diverso; la fatturazione attuale non cambia', async () => {
    const [x] = await db<{ id: number }[]>`SELECT id FROM ferrari_regola_prezzo WHERE nome = 'TEST-rosso'`;
    expect((await chiama('PUT', `/prezzi/regole/${x!.id}`, admin, { ...regolaP, prezzo: 90 })).status).toBe(200);
    const c = await confronto();
    expect(c.righe[0]).toMatchObject({ stato: 'diverso', attuale: { prezzo: 100 }, nuovo: { prezzo: 90 } });
    expect((await db`SELECT prezzo::text FROM fatt_regola WHERE nome = 'TEST-base'`)[0]!.prezzo).toBe('100.00');
  });

  it('permesso: senza il permesso fatturazione non si vede ne si scrive; regola non valida = 400; elimina', async () => {
    expect((await chiama('GET', '/prezzi/confronto', senza)).status).toBe(403);
    expect((await chiama('GET', '/prezzi/regole', senza)).status).toBe(403);
    expect((await chiama('POST', '/prezzi/regole', senza, regolaP)).status).toBe(403);
    expect((await chiama('POST', '/prezzi/regole', admin, { nome: 'TEST-x', prezzo: 'tanto' })).status).toBe(400);
    expect((await chiama('GET', '/prezzi/confronto?from=ieri', admin)).status).toBe(400);
    const [x] = await db<{ id: number }[]>`SELECT id FROM ferrari_regola_prezzo WHERE nome = 'TEST-rosso'`;
    expect((await chiama('DELETE', `/prezzi/regole/${x!.id}`, admin)).status).toBe(200);
    expect((await chiama('DELETE', `/prezzi/regole/${x!.id}`, admin)).status).toBe(404);
  });
});
