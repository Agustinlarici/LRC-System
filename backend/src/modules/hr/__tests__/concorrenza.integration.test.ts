// Concorrenza con PostgreSQL vero: due operazioni insieme non devono duplicare contratti, eventi o numeri di bancale.
// Si esegue solo con HR_TEST_DATABASE_URL (DB di prova con le migrazioni). Svuota le tabelle hr_* e pack_*: mai su produzione.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';

const URL = process.env.HR_TEST_DATABASE_URL;
const actor = { id: null, display_name: 'Test concorrenza' };

describe.skipIf(!URL)('Concorrenza — niente duplicati (DB vero)', () => {
  let db: typeof import('../../../db/client.js').db;
  let registraContratto: typeof import('../contracts.js').registraContratto;
  let ricostruisciEventi: typeof import('../ricostruzione-eventi.js').ricostruisciEventi;
  let packing: Hono;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-concorrenza';
    db = (await import('../../../db/client.js')).db;
    registraContratto = (await import('../contracts.js')).registraContratto;
    ricostruisciEventi = (await import('../ricostruzione-eventi.js')).ricostruisciEventi;
    const { packingRoutes } = await import('../../packing/routes.js');
    packing = new Hono().route('/api/pack', packingRoutes);
  });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => {
    await db`TRUNCATE hr_employee RESTART IDENTITY CASCADE`;
    await db`TRUNCATE pack_dispatch, pack_operator_session, pack_operator RESTART IDENTITY CASCADE`;
  });

  it('registraContratto: lo stesso contratto da due transazioni insieme si registra una volta sola', async () => {
    const [e] = await db`INSERT INTO hr_employee ${db({ nome: 'Mario', cognome: 'Rossi', data_assunzione: '2020-01-01' })} RETURNING id`;
    const contratto = { matricola: null, qualifica: null, inizio: '2021-03-01', fine: '2021-09-30', tipo: 'STR' };
    const registra = () => db.begin(tx => registraContratto(tx, e.id, contratto, actor, '2025-01-01', 'Contratto di prova'));
    const esiti = await Promise.all([registra(), registra(), registra()]);
    expect(esiti.filter(Boolean)).toHaveLength(1);
    expect(await db`SELECT 1 FROM hr_employee_contract WHERE employee_id = ${e.id}`).toHaveLength(1);
    const ev = await db`SELECT event_type FROM hr_employee_event WHERE employee_id = ${e.id} ORDER BY event_type`;
    expect(ev.map(x => x.event_type)).toEqual(['assunzione', 'cessazione']);
  });

  it('ricostruisciEventi: due «Esegui» insieme creano ogni evento una volta sola', async () => {
    const [e] = await db`INSERT INTO hr_employee ${db({ nome: 'Anna', cognome: 'Neri', data_assunzione: '2020-01-01' })} RETURNING id`;
    const [a, b] = await Promise.all([ricostruisciEventi(true), ricostruisciEventi(true)]);
    expect(a.totale + b.totale).toBe(1);   // uno crea, l'altro trova già tutto
    expect(await db`SELECT 1 FROM hr_employee_event WHERE employee_id = ${e.id} AND event_type = 'assunzione'`).toHaveLength(1);
  });

  it('bancali: cinque creazioni insieme sulla stessa spedizione hanno numeri tutti diversi', async () => {
    const [op] = await db`INSERT INTO pack_operator (name) VALUES ('Op prova') RETURNING id`;
    const [sess] = await db`INSERT INTO pack_operator_session (operator_id) VALUES (${op.id}) RETURNING id`;
    const [disp] = await db`INSERT INTO pack_dispatch (type) VALUES ('prova') RETURNING id`;
    const crea = () => packing.request('/api/pack/pallets', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dispatchId: disp.id, sessionId: sess.id }),
    });
    const risposte = await Promise.all(Array.from({ length: 5 }, crea));
    expect(risposte.map(r => r.status)).toEqual([201, 201, 201, 201, 201]);
    const numeri = (await db`SELECT p.number FROM pack_pallet p JOIN pack_dispatch_pallet dp ON dp.pallet_id = p.id WHERE dp.dispatch_id = ${disp.id}`).map(r => r.number as number).sort();
    expect(numeri).toEqual([1, 2, 3, 4, 5]);
  });
});
