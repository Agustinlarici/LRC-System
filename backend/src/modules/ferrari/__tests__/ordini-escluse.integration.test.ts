// Ordini produzione: schede escluse (solo dalla sezione nuova), con PostgreSQL vero. Dati inventati. Serve FERRARI_TEST_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

describe.skipIf(!URL)('Ordini produzione — schede escluse', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let admin: string;
  let senza: string;
  let fileId: number;
  const chiama = (metodo: string, percorso: string, token?: string, corpo?: unknown) =>
    app.request(`/api/ferrari${percorso}`, {
      method: metodo, headers: { ...(token ? { Cookie: `lrc_session=${token}` } : {}), ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    });
  const pulisci = async () => {
    // ferrari_file e' di sola aggiunta (niente DELETE): la scheda di prova si mette da parte
    await db`UPDATE ferrari_file SET stato = 'RIFIUTATO', commessa = NULL, escluso_ordini_at = NULL WHERE commessa = '994001' AND filename = 'test-esc.xlsx'`;
  };
  const dalla = async () => {
    const c = await (await chiama('GET', '/ordini-componenti?commesse=994001', admin)).json() as { commesse: { ha_scheda: boolean }[] };
    const t = await (await chiama('GET', '/ordini-tabella?modello=ZZ300&q=994001', admin)).json() as { righe: { commessa: string }[] };
    return { haScheda: c.commesse[0]!.ha_scheda, nelleRighe: t.righe.length };
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-ordini-escluse';
    const { ferrariRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    app = new Hono().route('/api/ferrari', ferrariRoutes);
    const firma = (p: object) => jwt.sign(p, process.env.JWT_SECRET!, { expiresIn: '1h' });
    admin = firma({ id: 900001, username: 'admin-test', display_name: 'Admin', role: 'admin' });
    senza = firma({ id: 900002, username: 'utente-test', display_name: 'Utente', role: 'user' });
    await pulisci();
    const canonico = { schema_version: 1, source: { filename: 'x', sha256: 'x', format: 'x', sheet: 'x' },
      header: { commessa: '994001', variante: {}, tipo_matricola: { modello: 'ZZ300' }, destinazione: {}, telaio: null },
      opzioni: [{ riga: 5, sezione: null, codice: 'ZZ01', descrizione: '', valore: 'Rosso', nota: '', blocchi_testo: [] }], anomalie: [], celle: [] };
    const [f] = await db<{ id: number }[]>`INSERT INTO ferrari_file (filename, sha256, size_bytes, original, stato, commessa, modello, canonico, caricato_da)
             VALUES ('test-esc.xlsx', md5(random()::text) || md5(random()::text), 1, ${Buffer.from([0])}, 'VALIDATO', '994001', 'ZZ300', ${db.json(canonico)}, 'test') RETURNING id`;
    fileId = Number(f!.id);
  });
  afterAll(async () => { await pulisci(); await db?.end(); });

  it('esclusa: sparisce da commesse, componenti e tabella ma lo stato della scheda non cambia; ripristinata: torna', async () => {
    expect(await dalla()).toEqual({ haScheda: true, nelleRighe: 1 });
    expect((await chiama('POST', `/ordini-schede/${fileId}/escludi`, admin, { motivo: '  Scheda di prova, non è una commessa vera  ' })).status).toBe(200);
    expect(await dalla()).toEqual({ haScheda: false, nelleRighe: 0 });
    // il programma «schede» la vede come prima: stessa riga, stesso stato
    const [f] = await db<{ stato: string; commessa: string }[]>`SELECT stato, commessa FROM ferrari_file WHERE id = ${fileId}`;
    expect(f).toEqual({ stato: 'VALIDATO', commessa: '994001' });
    const el = await (await chiama('GET', '/ordini-schede/escluse', admin)).json() as { escluse: { id: number; commessa: string; motivo: string; escluso_da: string }[] };
    expect(el.escluse.find(e => e.id === fileId)).toMatchObject({ commessa: '994001', motivo: 'Scheda di prova, non è una commessa vera', escluso_da: 'Admin' });
    expect((await chiama('POST', `/ordini-schede/${fileId}/ripristina`, admin)).status).toBe(200);
    expect(await dalla()).toEqual({ haScheda: true, nelleRighe: 1 });
    expect(((await (await chiama('GET', '/ordini-schede/escluse', admin)).json()) as { escluse: { id: number }[] }).escluse.some(e => e.id === fileId)).toBe(false);
  });

  it('motivo obbligatorio e non troppo lungo; due volte = 409; scheda inesistente = 404; senza permesso = 403', async () => {
    expect((await chiama('POST', `/ordini-schede/${fileId}/escludi`, admin, { motivo: '   ' })).status).toBe(400);
    expect((await chiama('POST', `/ordini-schede/${fileId}/escludi`, admin, { motivo: 'x'.repeat(501) })).status).toBe(400);
    expect((await chiama('POST', `/ordini-schede/${fileId}/ripristina`, admin)).status).toBe(409);      // non e' esclusa
    expect((await chiama('POST', `/ordini-schede/${fileId}/escludi`, senza, { motivo: 'no' })).status).toBe(403);
    expect((await chiama('GET', '/ordini-schede/escluse', senza)).status).toBe(403);
    expect((await chiama('POST', `/ordini-schede/${fileId}/escludi`, admin, { motivo: 'ok' })).status).toBe(200);
    expect((await chiama('POST', `/ordini-schede/${fileId}/escludi`, admin, { motivo: 'ancora' })).status).toBe(409);
    expect((await chiama('POST', '/ordini-schede/999999999/escludi', admin, { motivo: 'ok' })).status).toBe(404);
    expect((await chiama('POST', `/ordini-schede/${fileId}/ripristina`, senza)).status).toBe(403);
    await chiama('POST', `/ordini-schede/${fileId}/ripristina`, admin);
  });
});
