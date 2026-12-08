// Catalogo dei componenti per modello con PostgreSQL vero. Dati inventati. Serve FERRARI_TEST_DATABASE_URL.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

interface Voce { id: number; modello: string; codice_articolo: string; nome: string; origine: string; stato: string; nome_proposto: string | null; n_commesse: number }

describe.skipIf(!URL)('Catalogo componenti — rotte con PostgreSQL', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let admin: string;
  let senzaPermessi: string;
  const chiama = (metodo: string, percorso: string, o: { token?: string; corpo?: unknown } = {}) =>
    app.request(`/api/ferrari${percorso}`, {
      method: metodo,
      headers: { ...(o.token ? { Cookie: `lrc_session=${o.token}` } : {}), ...(o.corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: o.corpo ? JSON.stringify(o.corpo) : undefined,
    });
  const elenco = async (): Promise<Voce[]> => ((await (await chiama('GET', '/catalogo', { token: admin })).json()) as { voci: Voce[] }).voci;
  const ordine = (codice: string, commessa: string, descrizione: string) => db`
    INSERT INTO prod_order (codice_articolo, commessa, description, row_sig)
    VALUES (${codice}, ${commessa}, ${descrizione}, md5(${codice + commessa + descrizione}))`;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-per-il-catalogo';
    const { ferrariRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    app = new Hono().route('/api/ferrari', ferrariRoutes);
    const firma = (p: object) => jwt.sign(p, process.env.JWT_SECRET!, { expiresIn: '1h' });
    admin = firma({ id: 900001, username: 'admin-test', display_name: 'Admin', role: 'admin' });
    senzaPermessi = firma({ id: 900002, username: 'utente-test', display_name: 'Utente', role: 'user' });
  });
  afterAll(async () => { await db`DELETE FROM prod_order WHERE codice_articolo LIKE 'CAT-%'`; await db?.end(); });
  beforeEach(async () => {
    await db`TRUNCATE ferrari_catalogo_componente, ferrari_audit RESTART IDENTITY CASCADE`;
    await db`DELETE FROM prod_order WHERE codice_articolo LIKE 'CAT-%'`;
    await ordine('CAT-1', '900001', 'F999ZZ-SPOILER TEST');
    await ordine('CAT-1', '900002', 'F999ZZ-SPOILER TEST');
    await ordine('CAT-2', '900001', 'F999ZZ-PARAURTI TEST');
    await ordine('CAT-3', '900001', 'descrizione senza modello');
  });

  it('senza permesso non si legge e non si scrive', async () => {
    expect((await chiama('GET', '/catalogo', { token: senzaPermessi })).status).toBe(403);
    expect((await chiama('POST', '/catalogo/ricerca', { token: senzaPermessi })).status).toBe(403);
    expect((await chiama('POST', '/catalogo', { token: senzaPermessi, corpo: { modello: 'F1', codice_articolo: 'X', nome: 'Y' } })).status).toBe(403);
    expect((await chiama('GET', '/catalogo')).status).toBe(401);
  });

  it('la ricerca nei pedidi crea solo proposte e conta i codici senza modello', async () => {
    const r = await chiama('POST', '/catalogo/ricerca', { token: admin });
    expect(r.status).toBe(200);
    // gli altri test scrivono nella stessa tabella dei pedidi: i codici senza modello sono almeno il nostro
    const esito = (await r.json()) as { nuove: number; differenze: number; senza_modello: number };
    expect(esito).toMatchObject({ nuove: 2, differenze: 0 });
    expect(esito.senza_modello).toBeGreaterThanOrEqual(1);
    const voci = (await elenco()).filter(v => v.modello === 'F999ZZ');
    expect(voci.map(v => [v.codice_articolo, v.nome, v.origine, v.stato, v.n_commesse])).toEqual([
      ['CAT-1', 'SPOILER TEST', 'automatica', 'proposta', 2],
      ['CAT-2', 'PARAURTI TEST', 'automatica', 'proposta', 1],
    ]);
  });

  it('una proposta vale solo dopo l\'approvazione; si puo\' anche scartare e non torna', async () => {
    await chiama('POST', '/catalogo/ricerca', { token: admin });
    const [a, b] = (await elenco()).filter(v => v.modello === 'F999ZZ');
    expect((await chiama('POST', `/catalogo/${a!.id}/approva`, { token: admin })).status).toBe(200);
    expect((await chiama('POST', `/catalogo/${b!.id}/scarta`, { token: admin })).status).toBe(200);
    expect((await chiama('POST', `/catalogo/${a!.id}/approva`, { token: admin })).status).toBe(409);   // niente da approvare
    await chiama('POST', '/catalogo/ricerca', { token: admin });
    const dopo = (await elenco()).filter(v => v.modello === 'F999ZZ');
    expect(dopo.map(v => v.stato)).toEqual(['approvata', 'rifiutata']);
  });

  it('quello scritto da una persona non lo cambia mai la ricerca: un nome diverso diventa una differenza da approvare', async () => {
    const m = await chiama('POST', '/catalogo', { token: admin, corpo: { modello: 'f999zz', codice_articolo: 'cat-1', nome: 'Spoiler' } });
    expect(m.status).toBe(200);
    await chiama('POST', '/catalogo/ricerca', { token: admin });
    const [v] = (await elenco()).filter(x => x.codice_articolo === 'CAT-1');
    expect(v).toMatchObject({ modello: 'F999ZZ', nome: 'Spoiler', origine: 'manuale', stato: 'approvata', nome_proposto: 'SPOILER TEST' });
    // scartando la differenza il nome resta quello della persona e non si ripropone
    await chiama('POST', `/catalogo/${v!.id}/scarta`, { token: admin });
    await chiama('POST', '/catalogo/ricerca', { token: admin });
    expect((await elenco()).find(x => x.id === v!.id)).toMatchObject({ nome: 'Spoiler', nome_proposto: null });
    // una nuova lettura diversa si propone di nuovo; approvandola il nome cambia
    await db`UPDATE prod_order SET description = 'F999ZZ-SPOILER NUOVO' WHERE codice_articolo = 'CAT-1'`;
    await chiama('POST', '/catalogo/ricerca', { token: admin });
    expect((await elenco()).find(x => x.id === v!.id)?.nome_proposto).toBe('SPOILER NUOVO');
    await chiama('POST', `/catalogo/${v!.id}/approva`, { token: admin });
    expect((await elenco()).find(x => x.id === v!.id)).toMatchObject({ nome: 'SPOILER NUOVO', nome_proposto: null, origine: 'manuale' });
  });

  it('modificare una voce la rende manuale; non si puo\' spostare su un modello che ha gia\' quel codice', async () => {
    await chiama('POST', '/catalogo/ricerca', { token: admin });
    const [a] = (await elenco()).filter(v => v.codice_articolo === 'CAT-1');
    await chiama('POST', '/catalogo', { token: admin, corpo: { modello: 'F888YY', codice_articolo: 'CAT-1', nome: 'Altro' } });
    expect((await chiama('PATCH', `/catalogo/${a!.id}`, { token: admin, corpo: { modello: 'F888YY' } })).status).toBe(409);
    expect((await chiama('PATCH', `/catalogo/${a!.id}`, { token: admin, corpo: { nome: 'Spoiler corretto' } })).status).toBe(200);
    expect((await elenco()).find(v => v.id === a!.id)).toMatchObject({ nome: 'Spoiler corretto', origine: 'manuale', stato: 'approvata' });
    expect((await chiama('DELETE', `/catalogo/${a!.id}`, { token: admin })).status).toBe(200);
    expect((await chiama('DELETE', `/catalogo/${a!.id}`, { token: admin })).status).toBe(404);
  });

  it('valida l\'input e scrive nell\'audit', async () => {
    expect((await chiama('POST', '/catalogo', { token: admin, corpo: { modello: '', codice_articolo: 'X', nome: 'Y' } })).status).toBe(400);
    expect((await chiama('POST', '/catalogo', { token: admin, corpo: { modello: 'F1', codice_articolo: 'X' } })).status).toBe(400);
    await chiama('POST', '/catalogo/ricerca', { token: admin });
    const [{ n }] = await db<{ n: number }[]>`SELECT count(*)::int AS n FROM ferrari_audit WHERE azione = 'catalogo.ricerca'`;
    expect(n).toBe(1);
  });
});
