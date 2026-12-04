// Regole di lettura («Lettura e controllo»): rotte con PostgreSQL vero. Dati inventati.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

const regola = {
  nome: 'Colore', attiva: true, modello: '*', su_scheda: true, su_ordine: true,
  allora: { componenti: ['Paraurti'], valore: { tipo: 'letta', passo: 2 } }, altrimenti: null,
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
    const due = [regola, { ...regola, nome: 'Finitura', modello: 'f171vs', altrimenti: { componenti: ['Paraurti'], testo: 'Standard' }, su_ordine: false }];
    const r = await chiama('PUT', admin, { regole: due });
    expect(r.status).toBe(200);
    const salvate = ((await r.json()) as { regole: { id: number; nome: string; modello: string; altrimenti: { testo: string } | null; allora: { valore: { tipo: string } }; su_ordine: boolean }[] }).regole;
    expect(salvate.map(x => x.nome)).toEqual(['Colore', 'Finitura']);
    expect(salvate[0]).toMatchObject({ altrimenti: null, allora: { valore: { tipo: 'letta' } } });
    expect(salvate[1]).toMatchObject({ modello: 'F171VS', altrimenti: { testo: 'Standard' }, su_ordine: false });
    expect(typeof salvate[0]!.id).toBe('number');
    await chiama('PUT', admin, { regole: [regola] });
    const dopo = ((await (await chiama('GET', admin)).json()) as { regole: unknown[] }).regole;
    expect(dopo).toHaveLength(1);
  });

  it('\'Per componente\' usa anche queste regole (quelle che valgono per la scheda)', async () => {
    const { schedaSemplice, toXlsBuffer } = await import('./fixtures.js');
    await db`TRUNCATE ferrari_file RESTART IDENTITY CASCADE`;
    const f = new FormData();
    f.append('files', new Blob([toXlsBuffer(schedaSemplice({ commessa: 307206 }))]), '307206.xls');
    const su = await app.request('/api/ferrari/files', { method: 'POST', headers: { Cookie: `lrc_session=${admin}` }, body: f });
    expect(su.status).toBe(200);
    const colore = { ...regola, passi: [{ cerca: ['PNCC'], finestra: null }, { cerca: ['ROSSO', 'NERO'], finestra: 10 }] };
    await chiama('PUT', admin, { regole: [colore, { ...colore, nome: 'Solo ordine', su_scheda: false, allora: { componenti: ['Cofano'], valore: { tipo: 'fisso', testo: 'X' } } }] });
    const t = (await (await app.request('/api/ferrari/regole-componenti/tabella?q=307206', { headers: { Cookie: `lrc_session=${admin}` } })).json()) as {
      componenti: string[]; righe: { commessa: string; celle: Record<string, { testo: string }[]> }[];
    };
    expect(t.righe[0]!.celle['Paraurti']!.map(v => v.testo)).toEqual(['ROSSO']);
    expect(t.componenti).not.toContain('Cofano');
  });

  it('dati non validi: 400 e non si cambia niente', async () => {
    await chiama('PUT', admin, { regole: [regola] });
    expect((await chiama('PUT', admin, { regole: [{ ...regola, passi: [] }] })).status).toBe(400);
    expect((await chiama('PUT', admin, { regole: [{ ...regola, su_scheda: false, su_ordine: false }] })).status).toBe(400);
    expect(((await (await chiama('GET', admin)).json()) as { regole: unknown[] }).regole).toHaveLength(1);
  });
});
