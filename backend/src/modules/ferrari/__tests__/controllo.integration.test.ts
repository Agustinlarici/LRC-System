// Controllo scheda ↔ ordine con PostgreSQL vero. Dati inventati.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';
import { schedaSemplice, toXlsBuffer } from './fixtures.js';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

// «PNCC» e' nella scheda di prova con valore «ROSSO TEST»: la regola legge PNCC e, entro 10 caratteri, un colore.
const regolaColore = {
  nome: 'Colore', attiva: true, modello: '*', su_scheda: true, su_ordine: true,
  allora: { componenti: ['Paraurti'], valore: { tipo: 'letta', passo: 2 } }, altrimenti: null,
  passi: [{ cerca: ['PNCC'], finestra: null }, { cerca: ['ROSSO', 'NERO', 'BIANCO'], finestra: 10 }],
};

interface Esito {
  commessa: string; ordini: { righe: number; con_testo: number }; regole_confrontate: number; avvisi: string[];
  controllo: { componente: string; atteso: string[]; dichiarato: string[]; esito: string }[];
  riepilogo: Record<string, number>;
}

describe.skipIf(!URL)('Controllo scheda ↔ ordine — rotta con PostgreSQL', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let admin: string;
  let senzaPermessi: string;
  const chiama = (metodo: string, percorso: string, o: { token?: string; corpo?: unknown; form?: FormData } = {}) =>
    app.request(`/api/ferrari${percorso}`, {
      method: metodo,
      headers: { ...(o.token ? { Cookie: `lrc_session=${o.token}` } : {}), ...(o.corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: o.form ?? (o.corpo ? JSON.stringify(o.corpo) : undefined),
    });
  const controllo = async (commessa: string) => (await chiama('GET', `/controllo?commessa=${commessa}`, { token: admin }));
  const ordine = (commessa: string, descrizione: string, articolo = 'ART-TEST') => db`
    INSERT INTO prod_order (codice_articolo, commessa, description_extension, row_sig)
    VALUES (${articolo}, ${commessa}, ${descrizione}, md5(${commessa + articolo + descrizione}))`;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-per-il-controllo';
    const { ferrariRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    app = new Hono().route('/api/ferrari', ferrariRoutes);
    const firma = (p: object) => jwt.sign(p, process.env.JWT_SECRET!, { expiresIn: '1h' });
    admin = firma({ id: 900001, username: 'admin-test', display_name: 'Admin', role: 'admin' });
    senzaPermessi = firma({ id: 900002, username: 'utente-test', display_name: 'Utente', role: 'user' });
  });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => {
    await db`TRUNCATE ferrari_lettura_regola, ferrari_sigla_proposta, ferrari_sigla, ferrari_termine, ferrari_decisione, ferrari_confronto, ferrari_analisi, ferrari_codice, ferrari_componente, ferrari_audit, ferrari_file RESTART IDENTITY CASCADE`;
    await db`DELETE FROM prod_order WHERE codice_articolo = 'ART-TEST'`;
    for (const commessa of [307206, 307207, 307208]) {
      const f = new FormData();
      f.append('files', new Blob([toXlsBuffer(schedaSemplice({ commessa }))]), `${commessa}.xls`);
      expect((await chiama('POST', '/files', { token: admin, form: f })).status).toBe(200);
    }
    expect((await chiama('PUT', '/lettura/regole', { token: admin, corpo: { regole: [regolaColore] } })).status).toBe(200);
  });

  it('senza accesso: 401 senza sessione, 403 senza permesso', async () => {
    expect((await chiama('GET', '/controllo?commessa=307206')).status).toBe(401);
    expect((await chiama('GET', '/controllo?commessa=307206', { token: senzaPermessi })).status).toBe(403);
  });

  it('commessa mancante o senza scheda: 400 / 404', async () => {
    expect((await controllo('')).status).toBe(400);
    expect((await controllo('999999')).status).toBe(404);
  });

  it('stesso colore nella scheda e nell\'ordine: OK; colore diverso: DIVERSO; senza ordine: avviso', async () => {
    await ordine('307206', 'VERNICIATURA SPECIALE PNCC ROSSO CORSA');
    await ordine('307207', 'VERNICIATURA SPECIALE PNCC NERO OPACO');
    const ok = (await (await controllo('307206')).json()) as Esito;
    expect(ok.controllo).toEqual([expect.objectContaining({ componente: 'Paraurti', atteso: ['ROSSO'], dichiarato: ['ROSSO'], esito: 'ok' })]);
    expect(ok.riepilogo).toEqual({ ok: 1, diverso: 0, non_letto: 0, manca: 0, in_piu: 0 });
    const diverso = (await (await controllo('307207')).json()) as Esito;
    expect(diverso.controllo[0]).toMatchObject({ atteso: ['ROSSO'], dichiarato: ['NERO'], esito: 'diverso' });
    const senza = (await (await controllo('307208')).json()) as Esito;
    expect(senza.ordini.righe).toBe(0);
    expect(senza.avvisi.join(' ')).toContain('Nessun ordine');
    expect(senza.controllo[0]).toMatchObject({ esito: 'manca', dichiarato: [] });
  });

  it('gli zeri iniziali della commessa non contano', async () => {
    await ordine('0307206', 'PNCC ROSSO');
    const r = (await (await controllo('307206')).json()) as Esito;
    expect(r.ordini.righe).toBe(1);
    expect(r.controllo[0]!.esito).toBe('ok');
  });

  it('non restituisce il testo grezzo dell\'ordine', async () => {
    await ordine('307206', 'TESTO SEGRETO PNCC ROSSO DEL CLIENTE');
    expect(await (await controllo('307206')).text()).not.toContain('SEGRETO');
  });

  it('l\'ordine nomina PNCC con un colore che non si legge: NON LETTO (non «manca»)', async () => {
    await ordine('307206', 'VERNICIATURA PNCC VIOLA METALLIZZATO');
    const r = (await (await controllo('307206')).json()) as Esito;
    expect(r.controllo).toEqual([expect.objectContaining({ atteso: ['ROSSO'], dichiarato: [], esito: 'non_letto' })]);
    expect(r.riepilogo['non_letto']).toBe(1);
  });

  it('con i valori: la scheda dice «ROSSO TEST», l\'ordine «rosso corsa»: stesso valore, OK', async () => {
    const regola = { ...regolaColore, passi: [{ cerca: ['PNCC'], finestra: null }, { cerca: ['@COLORI'], finestra: 14 }] };
    expect((await chiama('PUT', '/lettura/regole', { token: admin, corpo: { regole: [regola] } })).status).toBe(200);
    expect((await chiama('PUT', '/valori', { token: admin, corpo: { valori: [
      { gruppo: 'colori', alias: 'Rosso Test', valore: 'rosso' }, { gruppo: 'COLORI', alias: 'ROSSO CORSA', valore: 'ROSSO' }, { gruppo: 'COLORI', alias: 'NERO', valore: 'NERO' },
    ] } })).status).toBe(200);
    await ordine('307206', 'VERNICIATURA PNCC rosso corsa');
    const r = (await (await controllo('307206')).json()) as Esito;
    expect(r.controllo).toEqual([expect.objectContaining({ atteso: ['ROSSO'], dichiarato: ['ROSSO'], esito: 'ok' })]);
  });

  it('una regola che vale solo per la scheda non si confronta con l\'ordine', async () => {
    expect((await chiama('PUT', '/lettura/regole', { token: admin, corpo: { regole: [{ ...regolaColore, su_ordine: false }] } })).status).toBe(200);
    await ordine('307206', 'VERNICIATURA PNCC NERO');
    const r = (await (await controllo('307206')).json()) as Esito;
    expect(r.controllo).toEqual([]);
    expect(r.avvisi.join(' ')).toContain('Nessuna regola');
  });

  it('ALTRIMENTI: la prima parola manca da tutte e due: stesso testo fisso, OK; se l\'ordine la nomina senza leggersi: NON LETTO', async () => {
    const altrimenti = { ...regolaColore, nome: 'Zeta', passi: [{ cerca: ['ZZZZ'], finestra: null }, { cerca: ['ROSSO'], finestra: 10 }],
      altrimenti: { componenti: ['Spoiler'], testo: 'Standard' } };
    expect((await chiama('PUT', '/lettura/regole', { token: admin, corpo: { regole: [altrimenti] } })).status).toBe(200);
    await ordine('307206', 'VERNICIATURA SPECIALE');
    const ok = (await (await controllo('307206')).json()) as Esito;
    expect(ok.controllo).toEqual([expect.objectContaining({ componente: 'Spoiler', atteso: ['Standard'], dichiarato: ['Standard'], esito: 'ok' })]);
    await ordine('307207', 'VERNICIATURA ZZZZ VIOLA');
    const nl = (await (await controllo('307207')).json()) as Esito;
    // Spoiler (altrimenti) e Paraurti (allora): l'ordine nomina ZZZZ ma non si legge niente, per tutti e due va guardato da una persona
    expect(nl.controllo).toContainEqual(expect.objectContaining({ componente: 'Spoiler', atteso: ['Standard'], dichiarato: [], esito: 'non_letto' }));
    expect(nl.controllo.map(x => x.esito)).toEqual(['non_letto', 'non_letto']);
  });

  describe('lettura della IA (sciolta, senza regole) contro le regole', () => {
    interface IaEsito { stato: string; righe: { componente: string; esito: string; regole: string[]; ia: string[] }[]; riepilogo: Record<string, number> }
    const ia = async (commessa: string) => ((await (await controllo(commessa)).json()) as Esito & { ia: IaEsito }).ia;
    const salvaIa = async (commessa: string, componenti: unknown[] | null) => {
      const [f] = await db<{ id: number }[]>`SELECT id FROM ferrari_file WHERE canonico->'header'->>'commessa' = ${commessa}`;
      const [j] = await db<{ id: string }[]>`INSERT INTO ferrari_ia_job (file_id, sha256, stato, passo, creato_da) VALUES (${f!.id}, ${'a'.repeat(64)}, 'fatto', 'pronta', 'test') RETURNING id`;
      await db`INSERT INTO ferrari_ia_risultato (job_id, lettura, esito, componenti) VALUES (${j!.id}, '[]'::jsonb, 'uguale', ${db.json((componenti ?? []) as never)})`;
    };
    const c = (componente: string, valore: string, citazione: string) => ({ componente, valore, evidenza: { riga: 3, citazione } });

    it('senza lettura della IA: stato «assente»; con lettura vecchia (senza componenti): «senza_componenti»', async () => {
      expect((await ia('307206')).stato).toBe('assente');
      await salvaIa('307206', null);
      expect((await ia('307206')).stato).toBe('senza_componenti');
    });

    it('concorda, solo_ia (manca una regola) e valore senza evidenza scartato', async () => {
      await salvaIa('307206', [c('paraurti', 'rosso test', 'ROSSO TEST'), c('Cofano', 'carbonio', 'ROSSO TEST'), c('Tetto', 'bianco', 'BIANCO PERLA INVENTATO')]);
      const r = await ia('307206');
      expect(r.stato).toBe('letta');
      const per = Object.fromEntries(r.righe.map(x => [x.componente, x]));
      expect(per['Paraurti']).toMatchObject({ esito: 'concorda', regole: ['ROSSO'] });
      expect(per['Cofano']).toMatchObject({ esito: 'solo_ia' });
      expect(per['Tetto']).toMatchObject({ esito: 'senza_evidenza' });
    });
  });

  it('senza regole che leggono un testo: niente da confrontare, con avviso', async () => {
    await chiama('PUT', '/lettura/regole', { token: admin, corpo: { regole: [] } });
    const r = (await (await controllo('307206')).json()) as Esito;
    expect(r.controllo).toEqual([]);
    expect(r.avvisi.join(' ')).toContain('Nessuna regola');
  });
});
