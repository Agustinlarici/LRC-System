// Ordini produzione: decisioni scheda/nota con PostgreSQL vero. Dati inventati. Serve FERRARI_TEST_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

type Voce = { etichetta: string; origine: string; scheda: string[]; nota: string[]; decisione?: { id: number; scelta: string; da: string } };
type Risposta = { commesse: { stato: string; problemi: number; componenti: { componente: string; voci: Voce[] }[] }[] };

describe.skipIf(!URL)('Ordini produzione — decisioni scheda / nota', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let admin: string;
  let senza: string;
  const chiama = (metodo: string, percorso: string, token?: string, body?: unknown) =>
    app.request(`/api/ferrari${percorso}`, {
      method: metodo, headers: { ...(token ? { Cookie: `lrc_session=${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const leggi = async () => (await (await chiama('GET', '/ordini-componenti?commesse=991007', admin)).json() as Risposta).commesse[0]!;
  const pulisci = async () => {
    await db`DELETE FROM ordini_decisione WHERE commessa = '991007'`;
    await db`DELETE FROM ferrari_regola_ordine WHERE nome LIKE 'TEST-DEC%'`;
    await db`DELETE FROM ferrari_valore WHERE gruppo = 'TESTDEC'`;
    await db`DELETE FROM ferrari_catalogo_componente WHERE codice_articolo LIKE 'ORD-DEC%'`;
    await db`DELETE FROM prod_order WHERE codice_articolo LIKE 'ORD-DEC%'`;
    await db`UPDATE ferrari_file SET stato = 'RIFIUTATO', commessa = NULL WHERE commessa = '991007' AND filename = 'test-dec.xlsx'`;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-ordini-decisioni';
    const { ferrariRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    app = new Hono().route('/api/ferrari', ferrariRoutes);
    const firma = (p: object) => jwt.sign(p, process.env.JWT_SECRET!, { expiresIn: '1h' });
    admin = firma({ id: 900011, username: 'admin-test', display_name: 'Admin', role: 'admin' });
    senza = firma({ id: 900012, username: 'utente-test', display_name: 'Utente', role: 'user' });
    await pulisci();
    const canonico = { schema_version: 1, source: { filename: 'x', sha256: 'x', format: 'x', sheet: 'x' },
      header: { commessa: '991007', variante: {}, tipo_matricola: { modello: 'ZZ107' }, destinazione: {}, telaio: null },
      opzioni: [{ riga: 5, sezione: null, codice: 'ZD01', descrizione: 'Colore spoiler', valore: 'Nero Prova', nota: '', blocchi_testo: [] }], anomalie: [], celle: [] };
    await db`INSERT INTO ferrari_file (filename, sha256, size_bytes, original, stato, commessa, modello, canonico, caricato_da)
             VALUES ('test-dec.xlsx', md5(random()::text) || md5(random()::text), 1, ${Buffer.from([0])}, 'VALIDATO', '991007', 'ZZ107', ${db.json(canonico)}, 'test')`;
    await db`INSERT INTO ferrari_catalogo_componente (modello, codice_articolo, nome, origine, stato, creato_da)
             VALUES ('ZZ107', 'ORD-DEC1', 'Spoiler decisioni', 'manuale', 'approvata', 'test')`;
    await db`INSERT INTO prod_order (codice_articolo, commessa, description, description_extension, row_sig)
             VALUES ('ORD-DEC1', '0991007', 'ZZ107-SPOILER', 'verniciato ROSSO PROVA', md5('ord-dec'))`;
    await chiama('PUT', '/valori', admin, { valori: [{ gruppo: 'TESTDEC', alias: 'ROSSO PROVA', valore: 'ROSSO' }, { gruppo: 'TESTDEC', alias: 'NERO PROVA', valore: 'NERO' },
      { gruppo: 'TESTDEC', alias: 'ROSSO', valore: 'ROSSO' }, { gruppo: 'TESTDEC', alias: 'NERO', valore: 'NERO' }, { gruppo: 'TESTDEC', alias: 'BLU', valore: 'BLU' }] });
    const r = await chiama('POST', '/regole-ordini', admin, { nome: 'TEST-DEC colore', etichetta: 'Colore', componenti: ['Spoiler decisioni'],
      scheda: { sigle: ['ZD01'], leggi: 'valore' }, nota: { passi: [{ cerca: ['@TESTDEC'], finestra: null }], tutti: false } });
    expect(r.status).toBe(200);
  });
  afterAll(async () => { await pulisci(); await db?.end(); });

  const corpo = (scelta: string, scheda = ['NERO'], nota = ['ROSSO']) => ({ commessa: '991007', componente: 'Spoiler decisioni', etichetta: 'Colore', scheda, nota, scelta });

  it('scheda NERO e nota ROSSO: attenzione; decidere «scheda» toglie il problema; il dato resta; annullare lo rimette', async () => {
    const prima = await leggi();
    expect(prima).toMatchObject({ stato: 'attenzione', problemi: 1 });
    expect(prima.componenti[0]!.voci[0]).toMatchObject({ origine: 'non coincide', scheda: ['NERO'], nota: ['ROSSO'] });
    expect(prima.componenti[0]!.voci[0]!.decisione).toBeUndefined();

    expect((await chiama('POST', '/ordini-decisioni', admin, corpo('scheda'))).status).toBe(200);
    const dopo = await leggi();
    expect(dopo).toMatchObject({ stato: 'ok', problemi: 0 });
    expect(dopo.componenti[0]!.voci[0]).toMatchObject({ origine: 'non coincide', scheda: ['NERO'], nota: ['ROSSO'], decisione: { scelta: 'scheda', da: 'Admin' } });

    // si puo' cambiare idea sulla stessa differenza (una riga sola)
    expect((await chiama('POST', '/ordini-decisioni', admin, corpo('nota'))).status).toBe(200);
    expect((await db`SELECT 1 FROM ordini_decisione WHERE commessa = '991007'`).length).toBe(1);
    const id = (await leggi()).componenti[0]!.voci[0]!.decisione!.id;
    expect((await leggi()).componenti[0]!.voci[0]!.decisione!.scelta).toBe('nota');

    expect((await chiama('DELETE', `/ordini-decisioni/${id}`, admin)).status).toBe(200);
    expect(await leggi()).toMatchObject({ stato: 'attenzione', problemi: 1 });
    expect((await chiama('DELETE', `/ordini-decisioni/${id}`, admin)).status).toBe(404);
  });

  it('se la nota cambia dopo la decisione, la decisione non vale piu\' e la differenza torna', async () => {
    expect((await chiama('POST', '/ordini-decisioni', admin, corpo('scheda'))).status).toBe(200);
    expect(await leggi()).toMatchObject({ stato: 'ok' });
    await db`UPDATE prod_order SET description_extension = 'verniciato BLU' WHERE codice_articolo = 'ORD-DEC1'`;
    try {
      const j = await leggi();
      expect(j).toMatchObject({ stato: 'attenzione', problemi: 1 });
      expect(j.componenti[0]!.voci[0]).toMatchObject({ nota: ['BLU'] });
      expect(j.componenti[0]!.voci[0]!.decisione).toBeUndefined();
    } finally {
      await db`UPDATE prod_order SET description_extension = 'verniciato ROSSO PROVA' WHERE codice_articolo = 'ORD-DEC1'`;
    }
  });

  it('rifiuta: valori che non sono quelli attuali (409), voce che coincide (409), scelta non valida (400), senza permesso (403); lascia traccia nello storico', async () => {
    expect((await chiama('POST', '/ordini-decisioni', admin, corpo('scheda', ['NERO'], ['BLU']))).status).toBe(409);
    expect((await chiama('POST', '/ordini-decisioni', admin, { ...corpo('scheda'), componente: 'Altro componente' })).status).toBe(409);
    expect((await chiama('POST', '/ordini-decisioni', admin, corpo('entrambe'))).status).toBe(400);
    expect((await chiama('POST', '/ordini-decisioni', senza, corpo('scheda'))).status).toBe(403);
    expect((await chiama('DELETE', '/ordini-decisioni/1', senza)).status).toBe(403);
    expect((await chiama('GET', '/ordini-componenti?commesse=991007', senza)).status).toBe(403);
    await db`UPDATE prod_order SET description_extension = 'verniciato NERO' WHERE codice_articolo = 'ORD-DEC1'`;
    try { expect((await chiama('POST', '/ordini-decisioni', admin, corpo('scheda', ['NERO'], ['NERO']))).status).toBe(409); }   // coincidono: niente da decidere
    finally { await db`UPDATE prod_order SET description_extension = 'verniciato ROSSO PROVA' WHERE codice_articolo = 'ORD-DEC1'`; }
    const az = await db<{ azione: string }[]>`SELECT azione FROM ferrari_audit WHERE entita = 'commessa' AND entita_id = '991007' AND azione LIKE 'ordini.decisione%' ORDER BY id`;
    expect(az.map(a => a.azione)).toContain('ordini.decisione');
    expect(az.map(a => a.azione)).toContain('ordini.decisione_annullata');
  });
});
