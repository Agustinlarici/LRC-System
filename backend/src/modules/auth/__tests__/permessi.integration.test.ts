// PUT /users/:id/permissions con PostgreSQL vero: cancellazione + reinserimento sono atomici.
// Si esegue solo con AUTH_TEST_DATABASE_URL (DB di prova con le migrazioni). Svuota users: mai su produzione.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

const URL = process.env.AUTH_TEST_DATABASE_URL;
const ADMIN_ID = 900101;
const UTENTE_ID = 900102;

describe.skipIf(!URL)('Permessi utente — sostituzione atomica (DB vero)', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let admin: string;

  const metti = (corpo: unknown) =>
    app.request(`/api/auth/users/${UTENTE_ID}/permissions`, {
      method: 'PUT',
      headers: { Cookie: `lrc_session=${admin}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
    });
  const permessi = async () => (await db`SELECT module_key, can_view, can_manage FROM user_module_permissions WHERE user_id = ${UTENTE_ID} ORDER BY module_key`);

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret-auth';
    const { authRoutes } = await import('../routes.js');
    db = (await import('../../../db/client.js')).db;
    app = new Hono().route('/api/auth', authRoutes);
    admin = jwt.sign({ id: ADMIN_ID, username: 'perm-admin', display_name: 'Admin', role: 'admin' }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => {
    await db.unsafe('DROP TRIGGER IF EXISTS perm_test_rompi ON user_module_permissions');
    await db`DELETE FROM users WHERE id IN (${ADMIN_ID}, ${UTENTE_ID})`;
    await db`INSERT INTO users (id, username, password_hash, display_name, role) VALUES (${ADMIN_ID}, 'perm-admin', 'x', 'Admin', 'admin'), (${UTENTE_ID}, 'perm-utente', 'x', 'Utente', 'operator')`;
    await db`INSERT INTO user_module_permissions (user_id, module_key, can_view, can_manage) VALUES (${UTENTE_ID}, 'packing', true, false), (${UTENTE_ID}, 'monitor', true, true)`;
  });

  it('sostituisce i permessi', async () => {
    const r = await metti({ permissions: [{ module_key: 'hr', can_view: true, can_manage: false }] });
    expect(r.status).toBe(200);
    expect(await permessi()).toEqual([{ module_key: 'hr', can_view: true, can_manage: false }]);
  });

  it('un modulo ripetuto non rompe nulla: vale l\'ultimo', async () => {
    const r = await metti({ permissions: [
      { module_key: 'hr', can_view: true, can_manage: false },
      { module_key: 'hr', can_view: true, can_manage: true },
    ] });
    expect(r.status).toBe(200);
    expect(await permessi()).toEqual([{ module_key: 'hr', can_view: true, can_manage: true }]);
  });

  it('se un inserimento fallisce a metà l\'utente conserva i permessi di prima', async () => {
    await db.unsafe(`
      CREATE OR REPLACE FUNCTION perm_test_rompi() RETURNS trigger AS $$ BEGIN IF NEW.module_key = 'hr_salary' THEN RAISE EXCEPTION 'errore simulato'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER perm_test_rompi BEFORE INSERT ON user_module_permissions FOR EACH ROW EXECUTE FUNCTION perm_test_rompi();`);
    const r = await metti({ permissions: [
      { module_key: 'hr', can_view: true, can_manage: false },
      { module_key: 'hr_salary', can_view: true, can_manage: false },
    ] });
    expect(r.status).toBe(500);
    expect((await permessi()).map(p => p.module_key).sort()).toEqual(['monitor', 'packing']);
  });
});
