// Regole e componenti di «Ordini produzione» con PostgreSQL vero. Dati inventati. Serve FERRARI_TEST_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

describe.skipIf(!URL)('Ordini produzione — regole e componenti', () => {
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
    await db`DELETE FROM ferrari_regola_ordine WHERE nome LIKE 'TEST-%' OR etichetta LIKE 'TEST-Excel%'`;
    await db`DELETE FROM ferrari_sigla_componente WHERE modello = 'ZZ100'`;
    await db`DELETE FROM ferrari_valore WHERE gruppo = 'TESTCOL'`;
    await db`DELETE FROM ferrari_catalogo_componente WHERE codice_articolo LIKE 'ORT-%'`;
    await db`DELETE FROM prod_order WHERE codice_articolo LIKE 'ORT-%'`;
    // ferrari_file e' di sola aggiunta (niente DELETE): la scheda di prova si mette da parte, cosi' non compare in nessuna lettura
    await db`UPDATE ferrari_file SET stato = 'RIFIUTATO', commessa = NULL WHERE commessa = '991001' AND filename = 'test-ort.xlsx'`;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-ordini-regole';
    const { ferrariRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    app = new Hono().route('/api/ferrari', ferrariRoutes);
    const firma = (p: object) => jwt.sign(p, process.env.JWT_SECRET!, { expiresIn: '1h' });
    admin = firma({ id: 900001, username: 'admin-test', display_name: 'Admin', role: 'admin' });
    senza = firma({ id: 900002, username: 'utente-test', display_name: 'Utente', role: 'user' });
    await pulisci();
    const canonico = { schema_version: 1, source: { filename: 'x', sha256: 'x', format: 'x', sheet: 'x' },
      header: { commessa: '991001', variante: {}, tipo_matricola: { modello: 'ZZ100' }, destinazione: {}, telaio: null },
      opzioni: [{ riga: 5, sezione: null, codice: 'ZZ01', descrizione: 'Colore spoiler', valore: 'Rosso Prova', nota: '', blocchi_testo: [] }], anomalie: [], celle: [] };
    await db`INSERT INTO ferrari_file (filename, sha256, size_bytes, original, stato, commessa, modello, canonico, caricato_da)
             VALUES ('test-ort.xlsx', md5(random()::text) || md5(random()::text), 1, ${Buffer.from([0])}, 'VALIDATO', '991001', 'ZZ100', ${db.json(canonico)}, 'test')`;
    await db`INSERT INTO ferrari_catalogo_componente (modello, codice_articolo, nome, origine, stato, creato_da)
             VALUES ('ZZ100', 'ORT-1', 'Spoiler prova', 'manuale', 'approvata', 'test')`;
    await db`INSERT INTO prod_order (codice_articolo, commessa, description, description_extension, row_sig)
             VALUES ('ORT-1', '0991001', 'ZZ100-SPOILER PROVA', 'verniciato ROSSO PROVA lucido', md5('ort-ord'))`;
  });
  afterAll(async () => { await pulisci(); await db?.end(); });

  const regola = { nome: 'TEST-colore', etichetta: 'Colore', componenti: ['Spoiler prova'],
    scheda: { sigle: ['ZZ01'], leggi: 'valore' }, nota: { passi: [{ cerca: ['@TESTCOL'], finestra: null }], tutti: false } };

  it('valori + regola + commessa: scheda e nota coincidono; senza permesso no; mai il testo degli ordini', async () => {
    expect((await chiama('PUT', '/valori', admin, { valori: [
      { gruppo: 'TESTCOL', alias: 'ROSSO PROVA', valore: 'ROSSO' }, { gruppo: 'TESTCOL', alias: 'ROSSO', valore: 'ROSSO' }] })).status).toBe(200);
    const nuova = await chiama('POST', '/regole-ordini', admin, regola);
    expect(nuova.status).toBe(200);
    const r = await chiama('GET', '/ordini-componenti?commesse=991001', admin);
    const j = await r.json() as { commesse: { stato: string; componenti: { componente: string; voci: { origine: string }[] }[] }[] };
    expect(j.commesse[0]).toMatchObject({ stato: 'ok' });
    expect(j.commesse[0]!.componenti[0]).toMatchObject({ componente: 'Spoiler prova', voci: [{ origine: 'scheda+nota' }] });
    expect(JSON.stringify(j)).not.toContain('verniciato');
    // le colonne della tabella sono le sigle delle regole (non dipendono dalla configurazione del programma «schede»)
    const t = await (await chiama('GET', '/ordini-tabella?modello=ZZ100&q=991001', admin)).json() as { termini: string[]; righe: { commessa: string; celle: Record<string, string> }[] };
    expect(t.termini).toEqual(['ZZ01']);
    expect(t.righe[0]).toMatchObject({ commessa: '991001', celle: { ZZ01: 'Rosso Prova' } });
    expect((await chiama('GET', '/ordini-tabella?modello=ZZ100', senza)).status).toBe(403);
    expect((await chiama('GET', '/ordini-componenti?commesse=991001', senza)).status).toBe(403);
    expect((await chiama('POST', '/regole-ordini', senza, regola)).status).toBe(403);
  });

  it('se la scheda dice un colore diverso: attenzione; la «prova» non salva niente', async () => {
    await db`UPDATE ferrari_file SET canonico = jsonb_set(canonico, '{opzioni,0,valore}', '"Nero"') WHERE commessa = '991001'`;
    const j = await (await chiama('GET', '/ordini-componenti?commesse=991001', admin)).json() as { commesse: { stato: string; problemi: number }[] };
    expect(j.commesse[0]).toMatchObject({ stato: 'attenzione', problemi: 1 });
    const prima = (await db`SELECT count(*)::int AS n FROM ferrari_regola_ordine`)[0]!.n;
    const p = await chiama('POST', '/regole-ordini/prova', admin, { regola: { ...regola, nome: 'TEST-prova' }, commessa: '991001' });
    expect(p.status).toBe(200);
    expect((await db`SELECT count(*)::int AS n FROM ferrari_regola_ordine`)[0]!.n).toBe(prima);
  });

  it('modifica ed elimina; regola senza scheda ne nota = 400', async () => {
    const [x] = await db<{ id: number }[]>`SELECT id FROM ferrari_regola_ordine WHERE nome = 'TEST-colore'`;
    expect((await chiama('PUT', `/regole-ordini/${x!.id}`, admin, { ...regola, attiva: false })).status).toBe(200);
    const j = await (await chiama('GET', '/ordini-componenti?commesse=991001', admin)).json() as { commesse: { componenti: unknown[] }[] };
    expect(j.commesse[0]!.componenti).toEqual([]);
    const t = await (await chiama('GET', '/ordini-tabella?modello=ZZ100', admin)).json() as { termini: string[] };
    expect(t.termini).toEqual([]);                      // regola spenta = nessuna colonna
    expect((await chiama('POST', '/regole-ordini', admin, { nome: 'TEST-vuota', etichetta: 'x', componenti: [] })).status).toBe(400);
    expect((await chiama('DELETE', `/regole-ordini/${x!.id}`, admin)).status).toBe(200);
    expect((await chiama('DELETE', `/regole-ordini/${x!.id}`, admin)).status).toBe(404);
  });

  it('Excel: scarica, ricarica (stessa regola = aggiorna, non duplica); senza permesso no', async () => {
    const XLSX = await import('xlsx');
    await chiama('POST', '/regole-ordini', admin, { ...regola, nome: 'TEST-excel', etichetta: 'TEST-Excel' });
    const gia = await chiama('GET', '/regole-ordini/excel', admin);
    expect(gia.status).toBe(200);
    expect((await chiama('GET', '/regole-ordini/excel', senza)).status).toBe(403);
    const wb = XLSX.read(Buffer.from(await gia.arrayBuffer()), { type: 'buffer' });
    const righe = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]!]!);
    const mia = righe.find(r => r['Etichetta'] === 'TEST-Excel')!;
    expect(mia['Sigle scheda']).toBe('ZZ01');
    mia['Se non lo trova'] = 'Standard';
    const nuovo = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(nuovo, XLSX.utils.json_to_sheet([mia, { Attiva: 'Sì', Modello: 'ZZ100', Componenti: 'Spoiler prova', Etichetta: 'TEST-Excel2', 'Sigle scheda': 'ZZ02', 'Cosa leggo': 'Valore' }]), 'Regole');
    const buf = XLSX.write(nuovo, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const carica = (token: string) => {
      const f = new FormData();
      f.append('file', new File([new Uint8Array(buf)], 'regole.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      return app.request('/api/ferrari/regole-ordini/import-excel', { method: 'POST', headers: { Cookie: `lrc_session=${token}` }, body: f });
    };
    expect((await carica(senza)).status).toBe(403);
    const r = await carica(admin);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ total_rows: 2, upserted: 2, skipped: 0 });
    const dopo = await db<{ etichetta: string; se_no: string | null }[]>`SELECT etichetta, se_no FROM ferrari_regola_ordine WHERE etichetta LIKE 'TEST-Excel%' ORDER BY etichetta`;
    expect(dopo).toEqual([{ etichetta: 'TEST-Excel', se_no: 'Standard' }, { etichetta: 'TEST-Excel2', se_no: null }]);   // la prima si aggiorna, la seconda e' nuova
    await db`DELETE FROM ferrari_regola_ordine WHERE etichetta LIKE 'TEST-Excel%'`;
  });

  it('associazioni: calcola dalle note, approva, e la regola senza componenti si applica; senza permesso no; mai il testo degli ordini', async () => {
    await db`DELETE FROM ferrari_sigla_componente WHERE modello = 'ZZ100'`;
    // 4 commesse con ZZ01 nella nota dell'articolo ORT-1 (la scheda di prova ha la sigla ZZ01 per il modello ZZ100)
    for (const c of ['0991002', '0991003', '0991004']) {
      await db`INSERT INTO prod_order (codice_articolo, commessa, description, description_extension, row_sig)
               VALUES ('ORT-1', ${c}, 'ZZ100-SPOILER PROVA', 'ZZ01 verniciato', md5(${'ort-as' + c}))`;
    }
    expect((await chiama('POST', '/associazioni/calcola', senza)).status).toBe(403);
    const calcolo = await (await chiama('POST', '/associazioni/calcola', admin)).json() as { nuove: number };
    expect(calcolo.nuove).toBeGreaterThanOrEqual(1);
    const el = await (await chiama('GET', '/associazioni', admin)).json() as { associazioni: { id: number; modello: string; sigla: string; componente: string; stato: string; n_note: number }[] };
    const mia = el.associazioni.find(a => a.sigla === 'ZZ01' && a.componente === 'Spoiler prova')!;
    expect(mia).toMatchObject({ stato: 'proposta', modello: 'ZZ100' });
    expect(JSON.stringify(el)).not.toContain('verniciato');
    expect((await chiama('GET', '/associazioni', senza)).status).toBe(403);
    // regola senza componenti: finche' l'associazione e' solo una proposta non si applica; dopo l'approvazione si
    await chiama('POST', '/regole-ordini', admin, { nome: 'TEST-assoc', etichetta: 'TEST-Assoc', componenti: [], scheda: { sigle: ['ZZ01'], leggi: 'valore' } });
    const comp = async () => (await (await chiama('GET', '/ordini-componenti?commesse=991001', admin)).json() as { commesse: { componenti: { componente: string; voci: { etichetta: string }[] }[] }[] })
      .commesse[0]!.componenti.filter(x => x.voci.some(v => v.etichetta === 'TEST-Assoc'));
    expect(await comp()).toEqual([]);
    expect((await chiama('POST', `/associazioni/${mia.id}/approva`, admin)).status).toBe(200);
    expect((await comp()).map(x => x.componente)).toEqual(['Spoiler prova']);
    // un ricalcolo non cambia quello che una persona ha deciso; scartata = non si applica
    await chiama('POST', '/associazioni/calcola', admin);
    expect((await chiama('POST', `/associazioni/${mia.id}/scarta`, admin)).status).toBe(200);
    expect(await comp()).toEqual([]);
    await chiama('POST', '/associazioni/calcola', admin);
    const dopo = await (await chiama('GET', '/associazioni', admin)).json() as { associazioni: { sigla: string; stato: string }[] };
    expect(dopo.associazioni.find(a => a.sigla === 'ZZ01')!.stato).toBe('scartata');
    // a mano: approvata subito
    expect((await chiama('POST', '/associazioni', admin, { modello: 'zz100', sigla: 'zz77', componente: 'Spoiler prova' })).status).toBe(200);
    expect((await chiama('POST', '/associazioni', senza, { modello: 'ZZ100', sigla: 'ZZ78', componente: 'x' })).status).toBe(403);
    expect((await chiama('DELETE', `/associazioni/${mia.id}`, admin)).status).toBe(200);
    await db`DELETE FROM ferrari_sigla_componente WHERE modello = 'ZZ100'`;
    await db`DELETE FROM prod_order WHERE commessa IN ('0991002', '0991003', '0991004')`;
  });

  it('catalogo in Excel: carica nuove e aggiorna, approvate; senza permesso no; export con le stesse colonne', async () => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Codice', 'Modello', 'Componente'], ['ORT-7', 'ZZ100', 'Specchio prova'], ['ORT-1', 'ZZ100', 'Spoiler prova 2'], ['ORT-8', 'ZZ100', '']]), 'C');
    const file = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    const invia = (token?: string) => {
      const fd = new FormData();
      fd.append('file', new File([new Uint8Array(file)], 'catalogo.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      return app.request('/api/ferrari/catalogo/import-excel', { method: 'POST', headers: token ? { Cookie: `lrc_session=${token}` } : {}, body: fd });
    };
    expect([401, 403]).toContain((await invia()).status);
    expect((await invia(senza)).status).toBe(403);
    const r = await invia(admin);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ total_rows: 3, nuove: 1, aggiornate: 1, skipped: 1 });
    const righe = await db<{ codice_articolo: string; nome: string; stato: string }[]>`
      SELECT codice_articolo, nome, stato FROM ferrari_catalogo_componente WHERE codice_articolo IN ('ORT-1', 'ORT-7') ORDER BY codice_articolo`;
    expect(righe).toEqual([{ codice_articolo: 'ORT-1', nome: 'Spoiler prova 2', stato: 'approvata' }, { codice_articolo: 'ORT-7', nome: 'Specchio prova', stato: 'approvata' }]);
    const e = await chiama('GET', '/catalogo/excel', admin);
    expect(e.status).toBe(200);
    const letto = XLSX.read(Buffer.from(await e.arrayBuffer()), { type: 'buffer' });
    const celle = XLSX.utils.sheet_to_json<string[]>(letto.Sheets[letto.SheetNames[0]!]!, { header: 1 });
    expect(celle[0]).toEqual(['Codice', 'Modello', 'Componente']);
    expect(celle.some(c => c[0] === 'ORT-7' && c[1] === 'ZZ100')).toBe(true);
  });
});
