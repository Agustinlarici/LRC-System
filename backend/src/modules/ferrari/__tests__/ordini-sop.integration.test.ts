// Ordini produzione, controllo SOP: caricamento, regole e confronto con PostgreSQL vero. Dati inventati. Serve FERRARI_TEST_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';
import * as XLSX from 'xlsx';
import { REGOLE_SUGGERITE } from '../sop-base.js';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

const xlsxSop = (righe: unknown[][]): Buffer => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(righe), 'Foglio1');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
};

describe.skipIf(!URL)('Ordini produzione — controllo SOP', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let admin: string;
  let senza: string;
  const chiama = (metodo: string, percorso: string, o: { token?: string; corpo?: unknown; form?: FormData } = {}) =>
    app.request(`/api/ferrari${percorso}`, {
      method: metodo,
      headers: { ...(o.token ? { Cookie: `lrc_session=${o.token}` } : {}), ...(o.corpo ? { 'Content-Type': 'application/json' } : {}) },
      ...(o.corpo ? { body: JSON.stringify(o.corpo) } : {}), ...(o.form ? { body: o.form } : {}),
    });
  const carica = (buf: Buffer, token = admin) => { const f = new FormData(); f.append('file', new File([new Uint8Array(buf)], 'sop-prova.xlsx')); return chiama('POST', '/ordini-sop/import', { token, form: f }); };
  const pulisci = async () => {
    await db`DELETE FROM ordini_sop_import`; await db`DELETE FROM ordini_sop_colonna`; await db`DELETE FROM ordini_sop_visto`;
    await db`DELETE FROM ferrari_regola_ordine WHERE nome LIKE 'TEST-SOP%'`;
    await db`DELETE FROM ferrari_catalogo_componente WHERE codice_articolo LIKE 'OSP-%'`;
    await db`UPDATE ferrari_file SET stato = 'RIFIUTATO', commessa = NULL WHERE commessa = '992001' AND filename = 'test-osp.xlsx'`;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-ordini-sop';
    const { ferrariRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    app = new Hono().route('/api/ferrari', ferrariRoutes);
    const firma = (p: object) => jwt.sign(p, process.env.JWT_SECRET!, { expiresIn: '1h' });
    admin = firma({ id: 900001, username: 'admin-test', display_name: 'Admin', role: 'admin' });
    senza = firma({ id: 900002, username: 'utente-test', display_name: 'Utente', role: 'user' });
    await pulisci();
    const opz = (codice: string, valore: string) => ({ riga: 5, sezione: null, codice, descrizione: '', valore, nota: '', blocchi_testo: [] });
    const canonico = { schema_version: 1, source: { filename: 'x', sha256: 'x', format: 'x', sheet: 'x' },
      header: { commessa: '992001', variante: {}, tipo_matricola: { modello: 'ZZ200' }, destinazione: {}, telaio: null },
      opzioni: [opz('ZZ11', 'AS06'), opz('ZZ12', 'AS07'), opz('MRKT', 'GIAPPONE')], anomalie: [], celle: [] };
    await db`INSERT INTO ferrari_file (filename, sha256, size_bytes, original, stato, commessa, modello, canonico, caricato_da)
             VALUES ('test-osp.xlsx', md5(random()::text) || md5(random()::text), 1, ${Buffer.from([0])}, 'VALIDATO', '992001', 'ZZ200', ${db.json(canonico)}, 'test')`;
    await db`INSERT INTO ferrari_catalogo_componente (modello, codice_articolo, nome, origine, stato, creato_da)
             VALUES ('ZZ200', 'OSP-1', 'Livrea prova', 'manuale', 'approvata', 'test')`;
    // due regole di sola scheda sullo stesso componente: i valori si uniscono con «/»
    for (const [nome, sigla] of [['TEST-SOP-a', 'ZZ11'], ['TEST-SOP-b', 'ZZ12']] as const) {
      await db`INSERT INTO ferrari_regola_ordine (nome, attiva, modello, etichetta, componenti, scheda, nota, se_no, creato_da)
               VALUES (${nome}, true, '*', ${nome}, ${['Livrea prova']}, ${db.json({ sigle: [sigla], leggi: 'valore' })}, NULL, NULL, 'test')`;
    }
  });
  afterAll(async () => { await pulisci(); await db?.end(); });

  const sop = (livrea: string, mercato: string) => xlsxSop([['COMMESSA', 'LIVREA', 'MERCATO', 'UBIC.'], ['992001', livrea, mercato, 'X'], ['992002', 'Q', '', '']]);
  const regole = [{ colonna: 'LIVREA', tipo: 'componente', componente: 'Livrea prova', base: '' }, { colonna: 'MERCATO', tipo: 'mercato', mappa: { GIAPPONE: 'EUROPA/GIAPPONE' } }];

  it('carica il SOP, salva le regole delle colonne e confronta: tutto coincide (valori uniti con «/», mercato tradotto)', async () => {
    expect((await carica(sop('AS06/AS07', 'EUROPA/GIAPPONE'))).status).toBe(200);
    expect((await chiama('PUT', '/ordini-sop/regole', { token: admin, corpo: { regole } })).status).toBe(200);
    const j = await (await chiama('GET', '/ordini-sop/confronto', { token: admin })).json() as { riepilogo: { confrontate: number; tutte_ok: number; non_caricate: number }; differenze: unknown[]; colonne_senza_regola: string[]; non_caricate: string[] };
    expect(j.riepilogo).toMatchObject({ confrontate: 1, tutte_ok: 1, non_caricate: 1 });
    expect(j.differenze).toEqual([]);
    expect(j.colonne_senza_regola).toEqual(['UBIC.']);
    expect(j.non_caricate).toEqual(['992002']);
  });

  it('un valore diverso e\' una differenza; si segna «vista» e torna «da vedere» se la rimetto', async () => {
    await carica(sop('AS06', 'EUROPA/GIAPPONE'));
    const c1 = await (await chiama('GET', '/ordini-sop/confronto', { token: admin })).json() as { differenze: { commessa: string; colonna: string; sop: string; vm: string; tipo: string; visto?: unknown }[] };
    expect(c1.differenze).toEqual([{ commessa: '992001', file_id: expect.any(Number), colonna: 'LIVREA', sop: 'AS06', vm: 'AS06/AS07', tipo: 'diverso' }]);
    const d = c1.differenze[0]!;
    const chiave = { commessa: d.commessa, colonna: d.colonna, sop: d.sop, vm: d.vm };
    expect((await chiama('POST', '/ordini-sop/viste', { token: admin, corpo: { viste: true, differenze: [chiave] } })).status).toBe(200);
    const c2 = await (await chiama('GET', '/ordini-sop/confronto', { token: admin })).json() as { differenze: { visto?: { da: string } }[]; riepilogo: { viste: number } };
    expect(c2.differenze[0]!.visto?.da).toBe('Admin');
    expect(c2.riepilogo.viste).toBe(1);
    await chiama('POST', '/ordini-sop/viste', { token: admin, corpo: { viste: false, differenze: [chiave] } });
    const c3 = await (await chiama('GET', '/ordini-sop/confronto', { token: admin })).json() as { differenze: { visto?: unknown }[] };
    expect(c3.differenze[0]!.visto).toBeUndefined();
  });

  it('una nota quando si segna come vista: si vede, si corregge, si toglie; senza nota quella esistente resta', async () => {
    await carica(sop('AS06', 'EUROPA/GIAPPONE'));
    await chiama('PUT', '/ordini-sop/regole', { token: admin, corpo: { regole } });
    const leggi = async () => (await (await chiama('GET', '/ordini-sop/confronto', { token: admin })).json() as { differenze: { commessa: string; colonna: string; sop: string; vm: string; visto?: { nota: string | null; da: string } }[] }).differenze[0]!;
    const d = await leggi();
    const chiave = { commessa: d.commessa, colonna: d.colonna, sop: d.sop, vm: d.vm };
    const viste = (corpo: object) => chiama('POST', '/ordini-sop/viste', { token: admin, corpo: { viste: true, differenze: [chiave], ...corpo } });
    expect((await viste({ nota: '  SOP corretto a mano  ' })).status).toBe(200);
    expect((await leggi()).visto).toMatchObject({ nota: 'SOP corretto a mano', da: 'Admin' });
    await viste({});                                                    // senza nota: resta quella di prima
    expect((await leggi()).visto?.nota).toBe('SOP corretto a mano');
    await viste({ nota: 'Scheda aggiornata dal cliente' });            // correzione di una gia' vista
    expect((await leggi()).visto?.nota).toBe('Scheda aggiornata dal cliente');
    await viste({ nota: '   ' });                                       // nota vuota: si toglie
    expect((await leggi()).visto?.nota).toBeNull();
    expect((await viste({ nota: 'x'.repeat(501) })).status).toBe(400);   // troppo lunga
    expect((await chiama('POST', '/ordini-sop/viste', { token: senza, corpo: { viste: true, differenze: [chiave], nota: 'no' } })).status).toBe(403);
    await chiama('POST', '/ordini-sop/viste', { token: admin, corpo: { viste: false, differenze: [chiave] } });   // da rivedere: la nota se ne va con la «vista»
    expect((await leggi()).visto).toBeUndefined();
  });

  it('regole come nel vecchio SOP: sigle con valore base e colore; il valore base vale se la sigla manca', async () => {
    await carica(xlsxSop([['COMMESSA', 'LIV', 'ALI', 'COL'], ['992001', 'ZZ11', 'PUR', 'ROSSO']]));
    const r = [
      { colonna: 'LIV', tipo: 'sigle', sigle: ['ZZ11', 'ZZ99'], base: '', unisci: '/' },
      { colonna: 'ALI', tipo: 'sigle', sigle: ['ZZ98'], base: 'PUR', unisci: '/' },
      { colonna: 'COL', tipo: 'colore', codici: ['ZZ12'], extra: 'EXTRACAMPIONARIO' },
    ];
    expect((await chiama('PUT', '/ordini-sop/regole', { token: admin, corpo: { regole: r } })).status).toBe(200);
    const j = await (await chiama('GET', '/ordini-sop/confronto', { token: admin })).json() as { differenze: { colonna: string; sop: string; vm: string; tipo: string }[]; colonne: { colonna: string; ok: number }[] };
    // LIV: la scheda ha ZZ11 → «ZZ11»; ALI: nessuna sigla → valore base «PUR»; COL: il valore di ZZ12 e' AS07, il SOP dice ROSSO
    expect(j.colonne.filter(c => c.ok === 1).map(c => c.colonna).sort()).toEqual(['ALI', 'LIV']);
    expect(j.differenze).toEqual([expect.objectContaining({ colonna: 'COL', sop: 'ROSSO', vm: 'AS07', tipo: 'diverso' })]);
  });

  it('«Aggiungi le regole suggerite»: quelle del vecchio SOP + una regola «componente» per le colonne che hanno il nome di un componente', async () => {
    await chiama('PUT', '/ordini-sop/regole', { token: admin, corpo: { regole: [] } });
    await carica(xlsxSop([['COMMESSA', 'Livrea prova', 'ALTRO'], ['992001', 'AS06', '']]));
    const r = await (await chiama('POST', '/ordini-sop/regole/suggerite', { token: admin })).json() as { aggiunte: number };
    expect(r.aggiunte).toBe(REGOLE_SUGGERITE.length + 1);
    const l = await (await chiama('GET', '/ordini-sop/regole', { token: admin })).json() as { regole: { colonna: string; tipo: string }[] };
    expect(l.regole.find(x => x.colonna === 'ANT')).toMatchObject({ tipo: 'sigle', sigle: ['PACF'], base: 'PUR' });
    expect(l.regole.find(x => x.colonna === 'Livrea prova')).toMatchObject({ tipo: 'componente', componente: 'Livrea prova' });
  });

  it('senza permesso: nessuna rotta; una colonna con due regole e\' rifiutata', async () => {
    for (const [m, p] of [['GET', '/ordini-sop/confronto'], ['GET', '/ordini-sop/regole'], ['GET', '/ordini-sop/importazioni']] as const) expect((await chiama(m, p, { token: senza })).status).toBe(403);
    expect((await carica(sop('a', 'b'), senza)).status).toBe(403);
    expect((await chiama('PUT', '/ordini-sop/regole', { token: senza, corpo: { regole } })).status).toBe(403);
    expect((await chiama('PUT', '/ordini-sop/regole', { token: admin, corpo: { regole: [regole[0], regole[0]] } })).status).toBe(400);
  });
});
