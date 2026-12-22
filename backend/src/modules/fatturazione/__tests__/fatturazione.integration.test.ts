// Fatturazione: rotte con PostgreSQL vero (la copia da BC si simula inserendo righe in fatt_riga).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

describe.skipIf(!URL)('Fatturazione — rotte', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let admin: string;
  let senzaPermessi: string;
  const chiama = (metodo: string, percorso: string, o: { token?: string; corpo?: unknown } = {}) =>
    app.request(`/api/fatturazione${percorso}`, {
      method: metodo,
      headers: { ...(o.token ? { Cookie: `lrc_session=${o.token}` } : {}), ...(o.corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: o.corpo ? JSON.stringify(o.corpo) : undefined,
    });
  const regola = (r: Record<string, unknown>) => ({ nome: 'r', attiva: true, article_code: 'ART1', prezzo: 10, passi: [], ...r });
  const passo = (cerca: string[], finestra: number | null = null) => ({ cerca, finestra });

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-fatturazione';
    const { fatturazioneRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    app = new Hono().route('/api/fatturazione', fatturazioneRoutes);
    const firma = (p: object) => jwt.sign(p, process.env.JWT_SECRET!, { expiresIn: '1h' });
    admin = firma({ id: 900001, username: 'admin-test', display_name: 'Admin', role: 'admin' });
    senzaPermessi = firma({ id: 900002, username: 'utente-test', display_name: 'Utente', role: 'user' });
  });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => {
    await db`TRUNCATE fatt_regola, fatt_regola_forn, fatt_gruppo, fatt_riga RESTART IDENTITY`;
    await db`DELETE FROM fatt_conto`; await db`INSERT INTO fatt_conto (conto) VALUES ('C1')`;
    await db`UPDATE fatt_sync_stato SET ultima_sync = NULL, in_corso_da = NULL, errore = NULL`;
    await db`INSERT INTO fatt_riga (shipment_id, line_no, shipment_date, customer_account, article_code, quantity, order_no, descrizione) VALUES
      ('D1', 1, '2026-01-10', 'C1', 'ART1', 2, 'O1', 'KIT PPE1 VERNICE ROSSO OPACO'),
      ('D1', 2, '2026-01-10', 'C1', 'ART2', 1, 'O1', 'ALTRO'),
      ('D2', 1, '2026-01-11', 'C9', 'ART1', 1, 'O2', 'PPE1 ROSSO')`;
  });

  const semina = async (...regole: Record<string, unknown>[]) => { for (const r of regole) await chiama('POST', '/regole', { token: admin, corpo: r }); };
  const elenco = async () => (await (await chiama('GET', '/regole', { token: admin })).json()) as { id: number; nome: string; article_code: string; prezzo: number; attiva: boolean; passi: unknown[] }[];

  it('senza accesso: 401 senza sessione, 403 senza permesso (lettura e scrittura)', async () => {
    expect((await chiama('GET', '/despachi')).status).toBe(401);
    expect((await chiama('GET', '/despachi', { token: senzaPermessi })).status).toBe(403);
    expect((await chiama('POST', '/regole', { token: senzaPermessi, corpo: regola({}) })).status).toBe(403);
    expect((await chiama('PUT', '/regole/1', { token: senzaPermessi, corpo: regola({}) })).status).toBe(403);
    expect((await chiama('DELETE', '/regole/1', { token: senzaPermessi })).status).toBe(403);
    expect((await chiama('POST', '/regole/elimina', { token: senzaPermessi, corpo: { ids: [1] } })).status).toBe(403);
    expect((await chiama('POST', '/regole/import-excel', { token: senzaPermessi })).status).toBe(403);
    expect((await chiama('POST', '/sincronizza', { token: senzaPermessi })).status).toBe(403);
    expect((await chiama('PUT', '/conti', { token: senzaPermessi, corpo: { conti: ['X'] } })).status).toBe(403);
  });

  it('crea, modifica, attiva/disattiva ed elimina una regola; rifiuta le invalide e i doppioni', async () => {
    const nuova = await chiama('POST', '/regole', { token: admin, corpo: regola({ nome: 'ppe', passi: [passo(['PPE1']), passo(['ROSSO'], 20)] }) });
    expect(nuova.status).toBe(201);
    const { id } = (await nuova.json()) as { id: number };
    expect((await chiama('POST', '/regole', { token: admin, corpo: regola({ nome: 'doppia', passi: [passo(['ppe1']), passo(['rosso'], 20)] }) })).status).toBe(409);
    expect((await chiama('POST', '/regole', { token: admin, corpo: regola({ passi: [{ cerca: [], finestra: null }] }) })).status).toBe(400);
    expect((await chiama('POST', '/regole', { token: admin, corpo: regola({ passi: [passo(['A']), passo(['B']), passo(['C']), passo(['D'])] }) })).status).toBe(400);   // max 3 parole
    expect((await chiama('PUT', `/regole/${id}`, { token: admin, corpo: regola({ nome: 'ppe', prezzo: 33, passi: [passo(['PPE1'])] }) })).status).toBe(200);
    expect((await chiama('PUT', `/regole/${id}/attiva`, { token: admin, corpo: { attiva: false } })).status).toBe(200);
    expect((await elenco())[0]).toMatchObject({ prezzo: 33, attiva: false });
    expect((await chiama('PUT', '/regole/999999', { token: admin, corpo: regola({}) })).status).toBe(404);
    expect((await chiama('DELETE', `/regole/${id}`, { token: admin })).status).toBe(200);
    expect(await elenco()).toHaveLength(0);
  });

  it('elimina in blocco', async () => {
    await semina(regola({ article_code: 'A1' }), regola({ article_code: 'A2' }), regola({ article_code: 'A3' }));
    const ids = (await elenco()).filter(r => r.article_code !== 'A3').map(r => r.id);
    const res = await chiama('POST', '/regole/elimina', { token: admin, corpo: { ids } });
    expect(((await res.json()) as { count: number }).count).toBe(2);
    expect((await elenco()).map(r => r.article_code)).toEqual(['A3']);
  });

  it('calcola il totale dei despachi e il dettaglio, solo per i conti configurati', async () => {
    await chiama('PUT', '/gruppi', { token: admin, corpo: { gruppi: [{ nome: 'colori', parole: ['ROSSO', 'NERO'] }] } });
    await semina(
      regola({ nome: 'base', prezzo: 100 }),
      regola({ nome: 'catena', prezzo: 25, passi: [passo(['PPE1']), passo(['@COLORI'], 20), passo(['OPACO'], 15)] }),
    );
    const lista = (await (await chiama('GET', '/despachi', { token: admin })).json()) as { shipment_id: string; totale_str: number; senza_regola: number; line_count: number }[];
    expect(lista.map(d => d.shipment_id)).toEqual(['D1']);                        // D2 è di un conto non configurato
    expect(lista[0]).toMatchObject({ totale_str: 250, senza_regola: 1, line_count: 2 });   // (100+25)*2 ; ART2 senza regole
    const det = (await (await chiama('GET', '/despachi/D1', { token: admin })).json()) as { totale_str: number; righe: { prezzo_str: number; regole: unknown[] }[] };
    expect(det.totale_str).toBe(250);
    expect(det.righe[0]).toMatchObject({ prezzo_str: 125 });
    expect(det.righe[0]!.regole).toHaveLength(2);
    expect((await chiama('GET', '/despachi/D2', { token: admin })).status).toBe(404);
    expect(det).toMatchObject({ shipment_id: 'D1' });
    expect((det as unknown as { customer_account: string }).customer_account).toBeTruthy();
    // filtri per codice articolo e testo: il despacho resta intero (2 righe), si trovano solo quelli che hanno una riga corrispondente
    const cerca = async (qs: string) => (await (await chiama('GET', `/despachi?${qs}`, { token: admin })).json()) as { shipment_id: string; line_count: number }[];
    expect(await cerca('articolo=ART2')).toMatchObject([{ shipment_id: 'D1', line_count: 2 }]);
    expect(await cerca('articolo=zzz')).toEqual([]);
    expect(await cerca('testo=ppe1')).toMatchObject([{ shipment_id: 'D1' }]);
    expect(await cerca('testo=nonesiste')).toEqual([]);
  });

  it('regole per fornitore: permessi, doppioni e prezzo in base al fornitore trovato', async () => {
    const forn = (r: Record<string, unknown>) => ({ nome: 'Cpc', attiva: true, marca: '[cpc]', article_code: 'ART1', fornitore: 'f3454', prezzo: 10, ...r });
    expect((await chiama('GET', '/regole-fornitore', { token: senzaPermessi })).status).toBe(403);
    expect((await chiama('POST', '/regole-fornitore', { token: senzaPermessi, corpo: forn({}) })).status).toBe(403);
    expect((await chiama('POST', '/regole-fornitore', { token: admin, corpo: forn({ marca: '[]' }) })).status).toBe(400);
    const a = await chiama('POST', '/regole-fornitore', { token: admin, corpo: forn({}) });
    expect(a.status).toBe(201);
    expect(await a.json()).toMatchObject({ marca: 'CPC', fornitore: 'F3454', article_code: 'ART1' });
    expect((await chiama('POST', '/regole-fornitore', { token: admin, corpo: forn({ prezzo: 99 }) })).status).toBe(409);
    expect((await chiama('POST', '/regole-fornitore', { token: admin, corpo: forn({ fornitore: 'F1701', prezzo: 25 }) })).status).toBe(201);
    // riga D1/1 con marca nella descrizione e fornitore trovato in sincronizzazione
    await db`UPDATE fatt_riga SET descrizione = 'KIT [CPC] ROSSO', fornitori = 'F1701' WHERE shipment_id = 'D1' AND line_no = 1`;
    const det = (await (await chiama('GET', '/despachi/D1', { token: admin })).json()) as { totale_str: number; righe: { prezzo_str: number; regole: { nome: string }[] }[] };
    expect(det.righe[0]).toMatchObject({ prezzo_str: 25 });
    expect(det.righe[0]!.regole.map(g => g.nome)).toEqual(['Cpc F1701']);
    expect(det.totale_str).toBe(50);                                                // 25 x 2 pezzi; ART2 senza regole
    const { id } = (await (await chiama('GET', '/regole-fornitore', { token: admin })).json() as { id: number }[])[0]!;
    expect((await chiama('PUT', `/regole-fornitore/${id}`, { token: admin, corpo: forn({ prezzo: 11 }) })).status).toBe(200);
    expect((await chiama('PUT', '/regole-fornitore/999999', { token: admin, corpo: forn({}) })).status).toBe(404);
    expect((await chiama('DELETE', `/regole-fornitore/${id}`, { token: admin })).status).toBe(200);
    expect(await (await chiama('GET', '/regole-fornitore', { token: admin })).json()).toHaveLength(1);
  });

  it('tabella di tutte le righe: totale STR, fatturato letto da BC, confronto, filtri e paginazione', async () => {
    expect((await chiama('GET', '/righe')).status).toBe(401);
    expect((await chiama('GET', '/righe', { token: senzaPermessi })).status).toBe(403);
    await semina(regola({ nome: 'ppe', prezzo: 10, passi: [passo(['PPE1'])] }));
    await db`INSERT INTO fatt_riga (shipment_id, line_no, shipment_date, customer_account, article_code, quantity, order_no, descrizione, fatt_importo, fatt_qta, fatt_n_sped) VALUES
      ('D3', 1, '2026-01-12', 'C1', 'ART1', 1, 'O3', 'PPE1', 99.5, 1, 1),
      ('D3', 2, '2026-01-12', 'C1', 'ART1', 1, 'O3', 'PPE1', 10, 1, 2)`;
    await db`UPDATE fatt_riga SET fatt_importo = 20, fatt_qta = 2, fatt_n_sped = 1 WHERE shipment_id = 'D1' AND line_no = 1`;   // 2 x 10 = 20: coincide
    await db`UPDATE fatt_riga SET fatt_importo = 0, fatt_qta = 0, fatt_n_sped = 1 WHERE shipment_id = 'D1' AND line_no = 2`;   // non fatturata
    const r = await (await chiama('GET', '/righe', { token: admin })).json() as {
      riepilogo: Record<string, number | boolean>;
      righe: { shipment_id: string; line_no: number; totale_riga: number; regole: { nome: string }[]; fatturato: { stato: string; importo: number | null; differenza: number | null } }[] };
    expect(r.righe.map(x => `${x.shipment_id}/${x.line_no}`)).toEqual(['D3/1', 'D3/2', 'D1/1', 'D1/2']);       // solo il conto C1, dalla piu recente; D2 (conto C9) fuori
    const per = (id: string) => r.righe.find(x => `${x.shipment_id}/${x.line_no}` === id)!;
    expect(per('D1/1')).toMatchObject({ totale_riga: 20, fatturato: { stato: 'coincide', importo: 20, differenza: 0 } });
    expect(per('D1/2')).toMatchObject({ regole: [], fatturato: { stato: 'non_fatturato', importo: null } });
    expect(per('D3/1')).toMatchObject({ totale_riga: 10, fatturato: { stato: 'differisce', importo: 99.5, differenza: 89.5 } });
    expect(per('D3/2').fatturato).toMatchObject({ stato: 'parziale', importo: 10, differenza: null });          // piu spedizioni sulla stessa riga d'ordine: non si confronta
    expect(r.riepilogo).toMatchObject({ righe: 4, senza_regola: 1, coincide: 1, differisce: 1, non_fatturato: 1, parziale: 1, non_letto: 0,
      totale_str: 40, totale_fatturato_confrontabili: 119.5, totale_str_confrontabili: 30, differenza_confrontabili: 89.5, troncato: false });
    // filtri e paginazione: il riepilogo e' sempre dell'insieme filtrato, non della pagina
    const solo = await (await chiama('GET', '/righe?stato=differisce', { token: admin })).json() as { riepilogo: { righe: number }; righe: unknown[] };
    expect([solo.riepilogo.righe, solo.righe.length]).toEqual([1, 1]);
    expect(solo.riepilogo).toMatchObject({ coincide: 1, differisce: 1, non_fatturato: 1, parziale: 1 });   // contatori fissi
    const senza = await (await chiama('GET', '/righe?regole=senza', { token: admin })).json() as { righe: { shipment_id: string; line_no: number }[] };
    expect(senza.righe.map(x => `${x.shipment_id}/${x.line_no}`)).toEqual(['D1/2']);
    const con = await (await chiama('GET', '/righe?regole=con', { token: admin })).json() as { righe: { shipment_id: string; line_no: number }[] };
    expect(con.righe.map(x => `${x.shipment_id}/${x.line_no}`)).toEqual(['D3/1', 'D3/2', 'D1/1']);
    const pag = await (await chiama('GET', '/righe?limit=1&offset=2', { token: admin })).json() as { riepilogo: { righe: number }; righe: { shipment_id: string }[] };
    expect([pag.riepilogo.righe, pag.righe.map(x => x.shipment_id)]).toEqual([4, ['D1']]);
    expect((await chiama('GET', '/righe?limit=9999', { token: admin })).status).toBe(400);
    expect((await chiama('GET', '/righe?stato=boh', { token: admin })).status).toBe(400);
  });

  it('listino BC: la riga prende il prezzo del listino al posto della regola Componente, il colore resta, e gli avvisi si vedono', async () => {
    await semina(regola({ nome: 'Componente', prezzo: 2172.7, article_code: 'ART1' }), regola({ nome: 'Colore', prezzo: 50, article_code: 'ART1', passi: [passo(['ROSSO'])] }));
    await db`UPDATE fatt_riga SET listino_stato = 'ok', listino_prezzo = 2170.46 WHERE shipment_id = 'D1' AND line_no = 1`;     // KIT PPE1 VERNICE ROSSO OPACO, qta 2
    await db`UPDATE fatt_riga SET listino_stato = 'scaduto' WHERE shipment_id = 'D1' AND line_no = 2`;
    const r = await (await chiama('GET', '/righe', { token: admin })).json() as {
      riepilogo: { listino_avvisi: number };
      righe: { shipment_id: string; line_no: number; prezzo_str: number; totale_riga: number; listino_stato: string | null; regole: { nome: string; prezzo: number; listino?: boolean }[] }[] };
    const l1 = r.righe.find(x => x.shipment_id === 'D1' && x.line_no === 1)!;
    expect(l1.regole).toEqual([{ nome: 'Componente', prezzo: 2170.46, listino: true }, { nome: 'Colore', prezzo: 50 }]);
    expect([l1.prezzo_str, l1.totale_riga, l1.listino_stato]).toEqual([2220.46, 4440.92, 'ok']);
    expect(r.riepilogo.listino_avvisi).toBe(1);
    // il dettaglio della spedizione da lo stesso prezzo
    const det = await (await chiama('GET', '/despachi/D1', { token: admin })).json() as { righe: { line_no: number; prezzo_str: number }[] };
    expect(det.righe.find(x => x.line_no === 1)!.prezzo_str).toBe(2220.46);
    // senza listino (NULL) vale la regola Componente come prima
    await db`UPDATE fatt_riga SET listino_stato = NULL, listino_prezzo = NULL WHERE shipment_id = 'D1' AND line_no = 1`;
    const dopo = await (await chiama('GET', '/despachi/D1', { token: admin })).json() as { righe: { line_no: number; prezzo_str: number }[] };
    expect(dopo.righe.find(x => x.line_no === 1)!.prezzo_str).toBe(2222.7);
  });

  it('colore BC: sostituisce la regola Colore (non Componente), il pareggio avvisa e il dettaglio da lo stesso prezzo', async () => {
    await semina(regola({ nome: 'Componente', prezzo: 2172.7, article_code: 'ART1' }), regola({ nome: 'Colore', prezzo: 50, article_code: 'ART1', passi: [passo(['ROSSO'])] }));
    await db`UPDATE fatt_riga SET colore_stato = 'ok', colore_prezzo = 120, colore_codice = 'RAL/3020' WHERE shipment_id = 'D1' AND line_no = 1`;     // KIT PPE1 VERNICE ROSSO OPACO, qta 2
    await db`UPDATE fatt_riga SET colore_stato = 'ambiguo' WHERE shipment_id = 'D1' AND line_no = 2`;
    const r = await (await chiama('GET', '/righe', { token: admin })).json() as {
      riepilogo: { colore_avvisi: number };
      righe: { shipment_id: string; line_no: number; prezzo_str: number; colore_stato: string | null; regole: { nome: string; prezzo: number; listino?: boolean }[] }[] };
    const l1 = r.righe.find(x => x.shipment_id === 'D1' && x.line_no === 1)!;
    expect(l1.regole).toEqual([{ nome: 'Colore', prezzo: 120, listino: true }, { nome: 'Componente', prezzo: 2172.7 }]);
    expect([l1.prezzo_str, l1.colore_stato]).toEqual([2292.7, 'ok']);
    expect(r.riepilogo.colore_avvisi).toBe(1);
    const det = await (await chiama('GET', '/despachi/D1', { token: admin })).json() as { righe: { line_no: number; prezzo_str: number }[] };
    expect(det.righe.find(x => x.line_no === 1)!.prezzo_str).toBe(2292.7);
    await db`UPDATE fatt_riga SET colore_stato = NULL, colore_prezzo = NULL, colore_codice = NULL WHERE shipment_id = 'D1' AND line_no = 1`;
    const dopo = await (await chiama('GET', '/despachi/D1', { token: admin })).json() as { righe: { line_no: number; prezzo_str: number }[] };
    expect(dopo.righe.find(x => x.line_no === 1)!.prezzo_str).toBe(2222.7);   // senza colore da BC vale la regola Colore come prima
  });

  it('tabella righe: filtro descrizione e commessa vuote / compilate, anche insieme al testo', async () => {
    await db`INSERT INTO fatt_riga (shipment_id, line_no, shipment_date, customer_account, article_code, quantity, order_no, descrizione, commessa) VALUES
      ('D4', 1, '2026-01-13', 'C1', 'ART1', 1, 'O4', '   ', '194218'),
      ('D5', 1, '2026-01-14', 'C1', 'ART1', 1, 'O5', 'KIT X', '')`;
    const ids = async (qs: string) => ((await (await chiama('GET', `/righe?${qs}`, { token: admin })).json()) as { righe: { shipment_id: string; line_no: number }[] })
      .righe.map(x => `${x.shipment_id}/${x.line_no}`).sort();
    expect(await ids('testo_vuoto=si')).toEqual(['D4/1']);                                   // solo spazi = vuota
    expect(await ids('testo_vuoto=no')).toEqual(['D1/1', 'D1/2', 'D5/1']);
    expect(await ids('commessa_vuota=no')).toEqual(['D4/1']);
    expect(await ids('commessa_vuota=si')).toEqual(['D1/1', 'D1/2', 'D5/1']);
    expect(await ids('commessa_vuota=si&testo=ALTRO')).toEqual(['D1/2']);                   // si combina col testo
    expect(await ids('testo_vuoto=si&commessa_vuota=si')).toEqual([]);
    expect((await chiama('GET', '/righe?testo_vuoto=forse', { token: admin })).status).toBe(400);
  });

  it('righe non lette da BC (colonne NULL) risultano «non_letto», non «non fatturato»', async () => {
    const r = await (await chiama('GET', '/righe', { token: admin })).json() as { riepilogo: { non_letto: number; non_fatturato: number } };
    expect([r.riepilogo.non_letto, r.riepilogo.non_fatturato]).toEqual([2, 0]);
  });

  it('prova senza BC e stato della sincronizzazione', async () => {
    await semina(regola({ prezzo: 7 }));
    const p = (await (await chiama('POST', '/prova', { token: admin, corpo: { article_code: 'ART1', descrizione: 'x' } })).json()) as { totale: number };
    expect(p.totale).toBe(7);
    const st = (await (await chiama('GET', '/stato', { token: admin })).json()) as { ultima_sync: string | null; in_corso: boolean };
    expect(st).toMatchObject({ ultima_sync: null, in_corso: false });
  });
});
