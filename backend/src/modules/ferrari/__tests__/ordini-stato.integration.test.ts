// Stato degli ordini per commessa con PostgreSQL vero. Dati inventati. Serve FERRARI_TEST_DATABASE_URL.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

describe.skipIf(!URL)('Stato ordini per commessa — rotta con PostgreSQL', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let admin: string;
  let senzaPermessi: string;
  const chiama = (percorso: string, token?: string) =>
    app.request(`/api/ferrari${percorso}`, { headers: token ? { Cookie: `lrc_session=${token}` } : {} });
  const ordine = (codice: string, commessa: string) => db`
    INSERT INTO prod_order (codice_articolo, commessa, description, description_extension, row_sig)
    VALUES (${codice}, ${commessa}, 'testo che non deve uscire', 'testo esteso che non deve uscire', md5(${codice + commessa}))`;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-per-stato-ordini';
    const { ferrariRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    app = new Hono().route('/api/ferrari', ferrariRoutes);
    const firma = (p: object) => jwt.sign(p, process.env.JWT_SECRET!, { expiresIn: '1h' });
    admin = firma({ id: 900001, username: 'admin-test', display_name: 'Admin', role: 'admin' });
    senzaPermessi = firma({ id: 900002, username: 'utente-test', display_name: 'Utente', role: 'user' });
  });
  afterAll(async () => { await db`DELETE FROM prod_order WHERE codice_articolo LIKE 'STA-%'`; await db?.end(); });
  beforeEach(async () => {
    await db`DELETE FROM prod_order WHERE codice_articolo LIKE 'STA-%'`;
    await ordine('STA-1', '0990001');
    await ordine('STA-2', '0990001');
    await ordine('STA-1', '990002');
  });

  it('conta gli articoli per commessa ignorando gli zeri iniziali; 0 se gli ordini non sono arrivati', async () => {
    const r = await chiama('/ordini-stato?commesse=990001,0990002,990003', admin);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ordini: { '990001': 2, '0990002': 1, '990003': 0 } });
  });

  it('non mostra mai il testo degli ordini', async () => {
    const t = await (await chiama('/ordini-stato?commesse=990001', admin)).text();
    expect(t).not.toContain('testo');
  });

  it('senza permesso o senza login non si legge; troppe commesse = 400', async () => {
    expect((await chiama('/ordini-stato?commesse=990001', senzaPermessi)).status).toBe(403);
    expect((await chiama('/ordini-stato?commesse=990001')).status).toBe(401);
    const molte = Array.from({ length: 501 }, (_, i) => String(i + 1)).join(',');
    expect((await chiama(`/ordini-stato?commesse=${molte}`, admin)).status).toBe(400);
  });

  it('senza commesse risponde vuoto', async () => {
    expect(await (await chiama('/ordini-stato', admin)).json()).toEqual({ ordini: {} });
  });
});
