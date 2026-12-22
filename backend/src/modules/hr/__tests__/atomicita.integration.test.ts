// Atomicità delle scritture HR con PostgreSQL vero (rollback reale, non simulato).
// Si esegue solo con HR_TEST_DATABASE_URL (DB di prova con le migrazioni applicate):
//   HR_TEST_DATABASE_URL=postgres://utente@host:5432/db_di_prova npx vitest run atomicita
// ATTENZIONE: svuota le tabelle hr_* e users del DB indicato. Mai su quello di produzione.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

const URL = process.env.HR_TEST_DATABASE_URL;
const ADMIN_ID = 900001;
const actor = { id: ADMIN_ID, display_name: 'Admin prova' };

describe.skipIf(!URL)('HR — scheda ed eventi insieme (DB vero)', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let applyEmployeeUpdate: typeof import('../employee-update.js').applyEmployeeUpdate;
  let admin: string;

  const chiama = (metodo: string, percorso: string, corpo?: unknown) =>
    app.request(`/api/hr${percorso}`, {
      method: metodo,
      headers: { Cookie: `lrc_session=${admin}`, ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
  const nuovo = async (extra: Record<string, unknown> = {}) => {
    const [e] = await db`INSERT INTO hr_employee ${db({ nome: 'Mario', cognome: 'Rossi', data_assunzione: '2020-01-01', ...extra })} RETURNING *`;
    return e;
  };
  // Un trigger che fa fallire l'INSERT (o l'UPDATE) simula un errore a metà: connessione persa, vincolo, timeout
  const rompi = (tabella: string, quando: 'INSERT' | 'UPDATE', condizione = 'true') => db.unsafe(`
    CREATE OR REPLACE FUNCTION hr_test_rompi() RETURNS trigger AS $$ BEGIN IF ${condizione} THEN RAISE EXCEPTION 'errore simulato'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;
    CREATE TRIGGER hr_test_rompi BEFORE ${quando} ON ${tabella} FOR EACH ROW EXECUTE FUNCTION hr_test_rompi();`);
  const ripara = (tabella: string) => db.unsafe(`DROP TRIGGER IF EXISTS hr_test_rompi ON ${tabella}`);

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-hr';
    const { hrRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    applyEmployeeUpdate = (await import('../employee-update.js')).applyEmployeeUpdate;
    app = new Hono().route('/api/hr', hrRoutes);
    admin = jwt.sign({ id: ADMIN_ID, username: 'admin-test', display_name: 'Admin prova', role: 'admin' }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => {
    await ripara('hr_employee_event'); await ripara('hr_employee');
    await db`TRUNCATE hr_employee RESTART IDENTITY CASCADE`;
    await db`DELETE FROM users WHERE id = ${ADMIN_ID}`;
    await db`INSERT INTO users (id, username, password_hash, display_name, role) VALUES (${ADMIN_ID}, 'admin-test', 'x', 'Admin prova', 'admin')`;
  });

  it('età e anzianità si calcolano a oggi anche con una cessazione futura', async () => {
    const fra10anni = new Date(); fra10anni.setFullYear(fra10anni.getFullYear() + 10);
    const e = await nuovo({ data_nascita: '2000-01-01', data_cessazione: fra10anni.toISOString().slice(0, 10) });
    const scheda = await (await chiama('GET', `/employees/${e.id}`)).json() as { eta: number; anzianita_anni: number };
    const oggi = new Date();
    expect(scheda.eta).toBe(oggi.getFullYear() - 2000);
    expect(scheda.anzianita_anni).toBeLessThanOrEqual(oggi.getFullYear() - 2020 + 1);
  });

  it('applyEmployeeUpdate senza tx: se l\'evento fallisce la scheda NON resta «cessato»', async () => {
    const e = await nuovo();
    await rompi('hr_employee_event', 'INSERT');
    await expect(applyEmployeeUpdate(e.id, e, { stato: 'cessato', data_cessazione: '2020-06-30' }, { silent: false, actor })).rejects.toThrow('errore simulato');
    const [dopo] = await db`SELECT stato, data_cessazione FROM hr_employee WHERE id = ${e.id}`;
    expect(dopo.stato).toBe('attivo');
    expect(dopo.data_cessazione).toBeNull();

    await ripara('hr_employee_event');
    await applyEmployeeUpdate(e.id, e, { stato: 'cessato', data_cessazione: '2020-06-30' }, { silent: false, actor });
    const [ok] = await db`SELECT stato FROM hr_employee WHERE id = ${e.id}`;
    const ev = await db`SELECT event_type FROM hr_employee_event WHERE employee_id = ${e.id}`;
    expect(ok.stato).toBe('cessato');
    expect(ev.map(x => x.event_type)).toEqual(['cessazione']);
  });

  it('POST /employees: scheda ed evento di assunzione insieme; se l\'evento fallisce non resta la scheda', async () => {
    await rompi('hr_employee_event', 'INSERT');
    const ko = await chiama('POST', '/employees', { nome: 'Luigi', cognome: 'Verdi', data_assunzione: '2024-02-01' });
    expect(ko.status).toBe(500);
    expect(await db`SELECT 1 FROM hr_employee`).toHaveLength(0);

    await ripara('hr_employee_event');
    const ok = await chiama('POST', '/employees', { nome: 'Luigi', cognome: 'Verdi', data_assunzione: '2024-02-01' });
    expect(ok.status).toBe(201);
    const { id } = await ok.json() as { id: number };
    expect((await db`SELECT event_type FROM hr_employee_event WHERE employee_id = ${id}`).map(x => x.event_type)).toEqual(['assunzione']);
  });

  it('POST /employees: campi opzionali vuoti → NULL (due matricole vuote non si scontrano nell\'UNIQUE)', async () => {
    const a = await chiama('POST', '/employees', { nome: 'Anna', cognome: 'Neri', data_assunzione: '2024-02-01', matricola: '', telefono: '' });
    const b = await chiama('POST', '/employees', { nome: 'Bruno', cognome: 'Blu', data_assunzione: '2024-02-01', matricola: '' });
    expect([a.status, b.status]).toEqual([201, 201]);
    const righe = await db`SELECT matricola, telefono FROM hr_employee ORDER BY id`;
    expect(righe.map(r => r.matricola)).toEqual([null, null]);
    expect(righe[0].telefono).toBeNull();
  });

  it('POST /employees/:id/events: evento e cambio di stato insieme; se lo stato non si aggiorna non resta l\'evento', async () => {
    const e = await nuovo();
    await rompi('hr_employee', 'UPDATE', `NEW.stato = 'malattia'`);
    const ko = await chiama('POST', `/employees/${e.id}/events`, { event_type: 'malattia', event_date: '2999-01-01' });
    expect(ko.status).toBe(500);
    expect(await db`SELECT 1 FROM hr_employee_event WHERE employee_id = ${e.id}`).toHaveLength(0);

    await ripara('hr_employee');
    const ok = await chiama('POST', `/employees/${e.id}/events`, { event_type: 'malattia', event_date: '2999-01-01' });
    expect(ok.status).toBe(201);
    expect((await db`SELECT stato FROM hr_employee WHERE id = ${e.id}`)[0].stato).toBe('malattia');
  });

  it('DELETE /employees/:id: 409 solo se è collegata ad altri dati (chiave esterna); altrimenti si elimina', async () => {
    const capo = await nuovo({ nome: 'Capo', cognome: 'Bianchi' });
    await nuovo({ nome: 'Sub', cognome: 'Gialli', capo_id: capo.id });
    expect((await chiama('DELETE', `/employees/${capo.id}`)).status).toBe(409);
    expect(await db`SELECT 1 FROM hr_employee WHERE id = ${capo.id}`).toHaveLength(1);

    const libero = await nuovo({ nome: 'Solo', cognome: 'Verdi' });
    expect((await chiama('DELETE', `/employees/${libero.id}`)).status).toBe(200);
  });

  it('PATCH /employees/:id: modifica con evento «da → a» sul valore attuale', async () => {
    const e = await nuovo({ telefono: '111' });
    const r = await chiama('PATCH', `/employees/${e.id}`, { telefono: '222' });
    expect(r.status).toBe(200);
    const ev = await db`SELECT from_value, to_value, note FROM hr_employee_event WHERE employee_id = ${e.id}`;
    expect(ev).toEqual([expect.objectContaining({ from_value: '111', to_value: '222', note: 'Modifica: Telefono' })]);
  });
});
