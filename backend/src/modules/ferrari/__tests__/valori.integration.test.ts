// Valori di Ferrari (come si scrive → valore unico): rotte con PostgreSQL vero. Dati inventati.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

describe.skipIf(!URL)('Valori — rotte', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let admin: string;
  let senzaPermessi: string;
  const chiama = (metodo: string, token?: string, corpo?: unknown) =>
    app.request('/api/ferrari/valori', {
      method: metodo,
      headers: { ...(token ? { Cookie: `lrc_session=${token}` } : {}), ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
  const elenco = async () => ((await (await chiama('GET', admin)).json()) as { valori: { gruppo: string; alias: string; valore: string }[] }).valori;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-per-i-valori';
    const { ferrariRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    app = new Hono().route('/api/ferrari', ferrariRoutes);
    const firma = (p: object) => jwt.sign(p, process.env.JWT_SECRET!, { expiresIn: '1h' });
    admin = firma({ id: 900001, username: 'admin-test', display_name: 'Admin', role: 'admin' });
    senzaPermessi = firma({ id: 900002, username: 'utente-test', display_name: 'Utente', role: 'user' });
  });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => { await db`TRUNCATE ferrari_valore, ferrari_audit RESTART IDENTITY`; });

  it('senza accesso: 401 senza sessione, 403 senza permesso (lettura e scrittura)', async () => {
    expect((await chiama('GET')).status).toBe(401);
    expect((await chiama('GET', senzaPermessi)).status).toBe(403);
    expect((await chiama('PUT', senzaPermessi, { valori: [] })).status).toBe(403);
  });

  it('si salvano normalizzati (maiuscolo, senza accenti, spazi compressi) e si rileggono', async () => {
    const r = await chiama('PUT', admin, { valori: [{ gruppo: ' colori ', alias: 'nèro   opaco', valore: 'Nero Opaco' }, { gruppo: 'COLORI', alias: 'NERO DS 1250', valore: 'NERO OPACO' }] });
    expect(r.status).toBe(200);
    expect(await elenco()).toEqual([{ gruppo: 'COLORI', alias: 'NERO DS 1250', valore: 'NERO OPACO' }, { gruppo: 'COLORI', alias: 'NERO OPACO', valore: 'NERO OPACO' }]);
    expect((await db<{ azione: string }[]>`SELECT azione FROM ferrari_audit WHERE azione = 'valori.salvati'`).length).toBe(1);
  });

  it('lo stesso modo di scrivere con due valori diversi si rifiuta e non cancella niente; un doppione uguale si unisce', async () => {
    await chiama('PUT', admin, { valori: [{ gruppo: 'COLORI', alias: 'ROSSO', valore: 'ROSSO' }] });
    const male = await chiama('PUT', admin, { valori: [{ gruppo: 'COLORI', alias: 'NERO', valore: 'A' }, { gruppo: 'COLORI', alias: 'nero', valore: 'B' }] });
    expect(male.status).toBe(400);
    expect(await elenco()).toEqual([{ gruppo: 'COLORI', alias: 'ROSSO', valore: 'ROSSO' }]);
    expect((await chiama('PUT', admin, { valori: [{ gruppo: 'COLORI', alias: 'NERO', valore: 'A' }, { gruppo: 'COLORI', alias: 'nero', valore: 'a' }] })).status).toBe(200);
    expect(await elenco()).toEqual([{ gruppo: 'COLORI', alias: 'NERO', valore: 'A' }]);
  });

  it('voci incomplete o troppo lunghe si rifiutano', async () => {
    expect((await chiama('PUT', admin, { valori: [{ gruppo: 'COLORI', alias: '', valore: 'X' }] })).status).toBe(400);
    expect((await chiama('PUT', admin, { valori: [{ gruppo: 'COLORI', alias: 'A'.repeat(61), valore: 'X' }] })).status).toBe(400);
  });
});
