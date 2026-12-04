// Regole di lettura («Lettura e controllo»): rotte con PostgreSQL vero. Dati inventati.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

const regola = {
  nome: 'Colore', attiva: true, modello: '*', legge: 2, componenti: ['Paraurti'], su_scheda: true, su_ordine: true,
  passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: ['@COLORI'], finestra: 10 }],
};

describe.skipIf(!URL)('Regole di lettura — rotte', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let admin: string;
  let senzaPermessi: string;
  const chiama = (metodo: string, token?: string, corpo?: unknown) =>
    app.request('/api/ferrari/lettura/regole', {
      method: metodo,
      headers: { ...(token ? { Cookie: `lrc_session=${token}` } : {}), ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-per-la-lettura';
    const { ferrariRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    app = new Hono().route('/api/ferrari', ferrariRoutes);
    const firma = (p: object) => jwt.sign(p, process.env.JWT_SECRET!, { expiresIn: '1h' });
    admin = firma({ id: 900001, username: 'admin-test', display_name: 'Admin', role: 'admin' });
    senzaPermessi = firma({ id: 900002, username: 'utente-test', display_name: 'Utente', role: 'user' });
  });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => { await db`TRUNCATE ferrari_lettura_regola, ferrari_audit RESTART IDENTITY`; });

  it('senza accesso: 401 senza sessione, 403 senza permesso (lettura e scrittura)', async () => {
    expect((await chiama('GET')).status).toBe(401);
    expect((await chiama('GET', senzaPermessi)).status).toBe(403);
    expect((await chiama('PUT', senzaPermessi, { regole: [] })).status).toBe(403);
  });

  it('si salvano e si rileggono nello stesso ordine; il salvataggio sostituisce l\'elenco', async () => {
    const due = [regola, { ...regola, nome: 'Finitura', modello: 'f171vs', legge: null, su_ordine: false }];
    const r = await chiama('PUT', admin, { regole: due });
    expect(r.status).toBe(200);
    const salvate = ((await r.json()) as { regole: { id: number; nome: string; modello: string; legge: number | null; su_ordine: boolean }[] }).regole;
    expect(salvate.map(x => x.nome)).toEqual(['Colore', 'Finitura']);
    expect(salvate[1]).toMatchObject({ modello: 'F171VS', legge: null, su_ordine: false });
    expect(typeof salvate[0]!.id).toBe('number');
    await chiama('PUT', admin, { regole: [regola] });
    const dopo = ((await (await chiama('GET', admin)).json()) as { regole: unknown[] }).regole;
    expect(dopo).toHaveLength(1);
  });

  it('dati non validi: 400 e non si cambia niente', async () => {
    await chiama('PUT', admin, { regole: [regola] });
    expect((await chiama('PUT', admin, { regole: [{ ...regola, passi: [] }] })).status).toBe(400);
    expect((await chiama('PUT', admin, { regole: [{ ...regola, su_scheda: false, su_ordine: false }] })).status).toBe(400);
    expect(((await (await chiama('GET', admin)).json()) as { regole: unknown[] }).regole).toHaveLength(1);
  });
});
