// Quality Control Station: coda ordini → claim → upload → complete, con DB vero.
// Serve QCSTATION_TEST_DATABASE_URL: un DB con TUTTE le migrazioni (senza la variabile il file è saltato).
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL = process.env.QCSTATION_TEST_DATABASE_URL;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2, 3, 4, 0xff, 0xd9]);

describe.skipIf(!URL)('Quality Control Station (integrazione)', () => {
  let app: Hono;
  let db: typeof import('../../../db/client.js').db;
  let helpers: typeof import('../helpers.js');
  let admin: string, guest: string;
  let tok: string, tok2: string, tok3: string;

  const user = (path: string, init: RequestInit = {}, cookie = admin) =>
    app.request(`/api/quality-control-station${path}`, { ...init, headers: { cookie, 'content-type': 'application/json', ...(init.headers ?? {}) } });
  const station = (path: string, init: RequestInit = {}, token = tok) =>
    app.request(`/api/quality-control-station/device${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  const newJob = async (commessa: string, phase = 'delibera_finale') => (await (await user('/jobs', { method: 'POST', body: JSON.stringify({ commessa, phase }) })).json() as any).job;
  const put = (jobId: number, cam: string, body: Buffer = JPEG, token = tok) =>
    station(`/jobs/${jobId}/photos/${cam}`, { method: 'PUT', body: new Uint8Array(body), headers: { 'content-type': 'image/jpeg' } }, token);
  const complete = (jobId: number, body: unknown, token = tok) =>
    station(`/jobs/${jobId}/complete`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, token);

  beforeAll(async () => {
    process.env.DATABASE_URL = URL!;
    process.env.JWT_SECRET = 'test-secret';
    process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'ps-'));
    db = (await import('../../../db/client.js')).db;
    helpers = await import('../helpers.js');
    const { qualityControlStationRoutes, qualityControlStationDeviceRoutes } = await import('../routes.js');
    const { errorHandler } = await import('../../../middleware/error-handler.js');
    const { signToken, COOKIE_NAME } = await import('../../../lib/auth.js');
    app = new Hono();
    app.route('/api/quality-control-station/device', qualityControlStationDeviceRoutes);
    app.route('/api/quality-control-station', qualityControlStationRoutes);
    app.route('/api/photo-station/device', qualityControlStationDeviceRoutes);   // nombre anterior (compatibilidad)
    app.route('/api/photo-station', qualityControlStationRoutes);
    const { iknowRoutes } = await import('../iknow.js');
    app.route('/api/delibere', iknowRoutes);
    app.onError(errorHandler);

    await db`DELETE FROM users WHERE username LIKE 'ps_%'`;
    const mk = async (username: string, role: string) =>
      (await db`INSERT INTO users (username, password_hash, display_name, role) VALUES (${username}, 'x', ${username}, ${role}::user_role_enum) RETURNING id`)[0].id as number;
    const a = await mk('ps_admin', 'admin'); const g = await mk('ps_guest', 'guest');
    admin = `${COOKIE_NAME}=${signToken({ id: a, username: 'ps_admin', display_name: 'ps_admin', role: 'admin' })}`;
    guest = `${COOKIE_NAME}=${signToken({ id: g, username: 'ps_guest', display_name: 'ps_guest', role: 'guest' })}`;
  });
  beforeEach(async () => {
    await db`TRUNCATE photo_job_files, photo_jobs, photo_stations, photo_phases, photo_iknow_config, photo_feed_config, photo_iknow_calls RESTART IDENTITY CASCADE`;
    await db`DELETE FROM webthron_events_history WHERE cod_seriale LIKE 'TST%'`;
    await db`DELETE FROM spma_commessa WHERE commessa_code LIKE '99900%'`;
    await db`DELETE FROM spma_line WHERE name = 'PSTEST LINEA'`;
    await db`INSERT INTO photo_phases (key, label) VALUES ('delibera_finale', 'Delibera finale'), ('delibera_finale_proximiti', 'Delibera finale Proximiti')`;
    const mkStation = async (name: string, phases: string[]) => {
      const { token, hash } = helpers.newStationToken();
      await db`INSERT INTO photo_stations (name, token_hash, phases) VALUES (${name}, ${hash}, ${phases})`;
      return token;
    };
    // Entrambe servono 'delibera_finale' (come due PC in competizione); tok3 serve solo Proximiti
    tok = await mkStation('Camere', ['delibera_finale']); tok2 = await mkStation('Altra', ['delibera_finale']);
    tok3 = await mkStation('Proximiti', ['delibera_finale_proximiti']);
  });
  afterAll(async () => {
    await db`TRUNCATE photo_job_files, photo_jobs, photo_stations, photo_phases, photo_iknow_config, photo_feed_config, photo_iknow_calls RESTART IDENTITY CASCADE`;
    await db`DELETE FROM webthron_events_history WHERE cod_seriale LIKE 'TST%'`;
    await db`DELETE FROM users WHERE username LIKE 'ps_%'`;
  });

  it('percorso completo: ordine → claim → upload → complete', async () => {
    const job = await newJob('ORD-1');
    expect(job.status).toBe('pending');
    const claim = await (await station('/claim', { method: 'POST' })).json() as any;
    expect(claim.job).toMatchObject({ id: job.id, commessa: 'ORD-1' });

    const up = await (await put(job.id, 'CAM01')).json() as any;
    expect(up.sha256).toBe(helpers.sha256Hex(JPEG));
    const done = await complete(job.id, { status: 'ok', photos: [{ camera: 'CAM01', sha256: up.sha256 }] });
    expect(done.status).toBe(200);

    const detail = await (await user(`/jobs/${job.id}`)).json() as any;
    expect(detail.job.status).toBe('captured');
    expect(detail.files).toHaveLength(1);
    const img = await user(`/jobs/${job.id}/files/${detail.files[0].id}`);
    expect(img.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await img.arrayBuffer()).equals(JPEG)).toBe(true);
  });

  it('niente ordine → claim vuoto', async () => {
    expect((await (await station('/claim', { method: 'POST' })).json() as any).job).toBeNull();
  });

  it('due stazioni non prendono lo stesso ordine', async () => {
    await newJob('ORD-2');
    const [a, b] = await Promise.all([station('/claim', { method: 'POST' }, tok), station('/claim', { method: 'POST' }, tok2)]);
    const jobs = [(await a.json() as any).job, (await b.json() as any).job];
    expect(jobs.filter(Boolean)).toHaveLength(1);
  });

  it('la stessa stazione riceve di nuovo il suo ordine (riavvio a metà)', async () => {
    const job = await newJob('ORD-3');
    const c1 = await (await station('/claim', { method: 'POST' })).json() as any;
    const c2 = await (await station('/claim', { method: 'POST' })).json() as any;
    expect(c1.job.id).toBe(c2.job.id);
    expect(c1.job.id).toBe(job.id);
    const [row] = await db`SELECT attempts FROM photo_jobs WHERE id = ${job.id}`;
    expect(row.attempts).toBe(1);
  });

  it('una sola commessa aperta alla volta (409), ma si può rifare dopo la chiusura', async () => {
    const job = await newJob('ORD-4');
    const dup = await user('/jobs', { method: 'POST', body: JSON.stringify({ commessa: ' ORD-4\r\n', phase: 'delibera_finale' }) });
    expect(dup.status).toBe(409);
    expect((await user(`/jobs/${job.id}/cancel`, { method: 'POST' })).status).toBe(200);
    expect((await user('/jobs', { method: 'POST', body: JSON.stringify({ commessa: 'ORD-4', phase: 'delibera_finale' }) })).status).toBe(201);
  });

  it('complete con una foto non arrivata o diversa → 409 e ordine ancora aperto', async () => {
    const job = await newJob('ORD-5');
    await station('/claim', { method: 'POST' });
    await put(job.id, 'CAM01');
    const r = await complete(job.id, { status: 'ok', photos: [{ camera: 'CAM01', sha256: 'a'.repeat(64) }, { camera: 'CAM02', sha256: helpers.sha256Hex(JPEG) }] });
    expect(r.status).toBe(409);
    expect((await r.json() as any).missing).toEqual(['CAM01', 'CAM02']);
    expect((await db`SELECT status FROM photo_jobs WHERE id = ${job.id}`)[0].status).toBe('claimed');
  });

  it('upload: rifiuta non-JPEG, JPEG tagliato, nome camera col percorso, ordine altrui', async () => {
    const job = await newJob('ORD-6');
    await station('/claim', { method: 'POST' });
    expect((await put(job.id, 'CAM01', Buffer.from('<html>'))).status).toBe(400);
    expect((await put(job.id, 'CAM01', JPEG.subarray(0, 8))).status).toBe(400);
    expect((await put(job.id, '..%2Fx')).status).toBe(400);
    expect((await put(job.id, 'CAM01', JPEG, tok2)).status).toBe(409);
  });

  it('senza token valido (o revocato) la rotta stazione è chiusa', async () => {
    expect((await app.request('/api/quality-control-station/device/claim', { method: 'POST' })).status).toBe(401);
    expect((await station('/claim', { method: 'POST' }, 'f'.repeat(64))).status).toBe(401);
    await db`UPDATE photo_stations SET revoked_at = now()`;
    expect((await station('/claim', { method: 'POST' })).status).toBe(401);
  });

  it('permessi: il guest non vede né crea; il token stazione non apre le rotte utente', async () => {
    expect((await user('/jobs', {}, guest)).status).toBe(403);
    expect((await user('/jobs', { method: 'POST', body: JSON.stringify({ commessa: 'X', phase: 'delibera_finale' }) }, guest)).status).toBe(403);
    expect((await app.request('/api/quality-control-station/jobs', { headers: { authorization: `Bearer ${tok}` } })).status).toBe(401);
  });

  it('ordine preso da una stazione sparita: torna in coda, dopo 3 tentativi fallisce', async () => {
    const job = await newJob('ORD-7');
    for (let i = 1; i <= 3; i++) {
      const c = await (await station('/claim', { method: 'POST' }, i % 2 ? tok : tok2)).json() as any;
      expect(c.job.id).toBe(job.id);
      await db`UPDATE photo_jobs SET claimed_at = now() - interval '10 minutes' WHERE id = ${job.id}`;
    }
    await station('/claim', { method: 'POST' });
    const [row] = await db`SELECT status, error FROM photo_jobs WHERE id = ${job.id}`;
    expect(row.status).toBe('failed');
    expect(row.error).toBeTruthy();
    expect((await user(`/jobs/${job.id}/retry`, { method: 'POST' })).status).toBe(200);
    expect((await db`SELECT status, attempts FROM photo_jobs WHERE id = ${job.id}`)[0]).toMatchObject({ status: 'pending', attempts: 0 });
  });

  it('crea stazione: il token si vede una sola volta e nel DB c\'è solo l\'hash', async () => {
    const r = await (await user('/stations', { method: 'POST', body: JSON.stringify({ name: 'Nuova', phases: ['delibera_finale'] }) })).json() as any;
    expect(r.token).toHaveLength(64);
    const [row] = await db`SELECT token_hash FROM photo_stations WHERE id = ${r.station.id}`;
    expect(row.token_hash).toBe(helpers.sha256Hex(r.token));
    const list = JSON.stringify(await (await user('/stations')).json());
    expect(list).not.toContain(r.token);
    expect(list).not.toContain(row.token_hash);
  });

  it('ogni fase ha le sue stazioni: una stazione non prende ordini di altre fasi', async () => {
    const a = await newJob('ORD-9', 'delibera_finale');
    const b = await newJob('ORD-9', 'delibera_finale_proximiti');   // stessa commessa, altra fase: ammesso
    expect(b.id).not.toBe(a.id);
    const prox = await (await station('/claim', { method: 'POST' }, tok3)).json() as any;
    expect(prox.job).toMatchObject({ id: b.id, phase: 'delibera_finale_proximiti' });
    expect((await (await station('/claim', { method: 'POST' }, tok3)).json() as any).job.id).toBe(b.id);   // il suo, non quello di tok
    const main = await (await station('/claim', { method: 'POST' }, tok)).json() as any;
    expect(main.job).toMatchObject({ id: a.id, phase: 'delibera_finale' });
    // la stazione Proximiti non può caricare foto dell'ordine dell'altra fase
    expect((await put(a.id, 'CAM01', JPEG, tok3)).status).toBe(409);
  });

  it('una stazione senza fasi non prende niente', async () => {
    await newJob('ORD-10');
    const { token, hash } = helpers.newStationToken();
    await db`INSERT INTO photo_stations (name, token_hash) VALUES ('vuota', ${hash})`;
    expect((await (await station('/claim', { method: 'POST' }, token)).json() as any).job).toBeNull();
  });

  it('fase sconosciuta o disattivata → 400; fasi della stazione modificabili', async () => {
    const bad = await user('/jobs', { method: 'POST', body: JSON.stringify({ commessa: 'Z1', phase: 'inventata' }) });
    expect(bad.status).toBe(400);
    expect((await user('/phases/delibera_finale', { method: 'PUT', body: JSON.stringify({ active: false }) })).status).toBe(200);
    expect((await user('/jobs', { method: 'POST', body: JSON.stringify({ commessa: 'Z1', phase: 'delibera_finale' }) })).status).toBe(400);
    expect((await user('/stations', { method: 'POST', body: JSON.stringify({ name: 'X', phases: ['non_esiste'] }) })).status).toBe(400);
    const [st] = await db`SELECT id FROM photo_stations WHERE name = 'Camere'`;
    expect((await user(`/stations/${st.id}/phases`, { method: 'PUT', body: JSON.stringify({ phases: ['delibera_finale_proximiti'] }) })).status).toBe(200);
    expect((await db`SELECT phases FROM photo_stations WHERE id = ${st.id}`)[0].phases).toEqual(['delibera_finale_proximiti']);
  });

  it('creare una fase: solo chi gestisce; duplicato → 409', async () => {
    expect((await user('/phases', { method: 'POST', body: JSON.stringify({ key: 'nuova_fase', label: 'Nuova' }) })).status).toBe(201);
    expect((await user('/phases', { method: 'POST', body: JSON.stringify({ key: 'nuova_fase', label: 'Nuova' }) })).status).toBe(409);
    expect((await user('/phases', { method: 'POST', body: JSON.stringify({ key: 'Mala Fase', label: 'x' }) })).status).toBe(400);
    expect((await user('/phases', { method: 'POST', body: JSON.stringify({ key: 'altra', label: 'x' }) }, guest)).status).toBe(403);
  });

  it('fail: la stazione chiude l\'ordine con il motivo', async () => {
    const job = await newJob('ORD-8');
    await station('/claim', { method: 'POST' });
    const r = await station(`/jobs/${job.id}/fail`, { method: 'POST', body: JSON.stringify({ error: 'Nessuna camera' }), headers: { 'content-type': 'application/json' } });
    expect(r.status).toBe(200);
    expect((await db`SELECT status, error FROM photo_jobs WHERE id = ${job.id}`)[0]).toMatchObject({ status: 'failed', error: 'Nessuna camera' });
  });

  // ─── Chiamata di iKnow: POST /api/delibere/accettate ─────────────────────────────
  const IK_TOKEN = 'token-di-prova-iknow-1234';
  const body = (over: Record<string, unknown> = {}) => ({
    seriale: '123456789', commessa: '000000', fase: 'delibera_finale', componente: 'COMP-001', versione: 'DX',
    data_ora: '2026-10-27 10:00:00+01:00', ...over,
  });
  const iknow = (payload: unknown, token: string | null = IK_TOKEN) =>
    app.request('/api/delibere/accettate', {
      method: 'POST', body: JSON.stringify(payload),
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
  const setToken = async () => {
    const r = await user('/iknow-token', { method: 'PUT', body: JSON.stringify({ token: IK_TOKEN }) });
    await user('/feed', { method: 'PUT', body: JSON.stringify({ mode: 'api', esiti_ok: [] }) });   // origine = API
    return r;
  };

  it('iKnow: senza token configurato 503; token errato o assente 401', async () => {
    expect((await iknow(body())).status).toBe(503);
    expect((await setToken()).status).toBe(200);
    expect((await iknow(body(), 'token-sbagliato-0000000')).status).toBe(401);
    expect((await iknow(body(), null)).status).toBe(401);
    expect((await db`SELECT count(*)::int AS n FROM photo_jobs`)[0].n).toBe(0);
  });

  it('iKnow: chiamata valida → 200 e ordine in coda con i dati attesi (commessa con zeri)', async () => {
    await setToken();
    const r = await iknow(body());
    expect(r.status).toBe(200);
    expect((await r.json() as any).result).toBe('created');
    const [j] = await db`SELECT commessa, phase, source, seriale, componente, versione, status, event_at FROM photo_jobs`;
    expect(j).toMatchObject({ commessa: '000000', phase: 'delibera_finale', source: 'iknow', seriale: '123456789', componente: 'COMP-001', versione: 'DX', status: 'pending' });
    expect(new Date(j.event_at).toISOString()).toBe('2026-10-27T09:00:00.000Z');
    const claim = await (await station('/claim', { method: 'POST' })).json() as any;
    expect(claim.job).toMatchObject({ commessa: '000000', seriale: '123456789', componente: 'COMP-001', versione: 'DX' });
  });

  it('iKnow: la stessa chiamata riprovata non crea un doppione (200 anche così)', async () => {
    await setToken();
    await iknow(body());
    const again = await iknow(body());
    expect(again.status).toBe(200);
    expect((await again.json() as any).result).toBe('duplicate');
    // stesso seriale+componente con altra data_ora mentre il primo è ancora aperto: niente doppione e niente 500
    expect((await iknow(body({ data_ora: '2026-10-27 10:05:00+01:00' }))).status).toBe(200);
    expect((await db`SELECT count(*)::int AS n FROM photo_jobs`)[0].n).toBe(1);
  });

  it('iKnow: seriali o componenti diversi della stessa commessa sono ordini distinti', async () => {
    await setToken();
    await iknow(body()); await iknow(body({ seriale: '999' })); await iknow(body({ componente: 'COMP-002' }));
    expect((await db`SELECT count(*)::int AS n FROM photo_jobs`)[0].n).toBe(3);
  });

  it('iKnow: fase sconosciuta → 200, ordine messo da parte con il motivo; dopo averla creata si rilancia', async () => {
    await setToken();
    const r = await iknow(body({ fase: 'Nuova Fase' }));
    expect(r.status).toBe(200);
    expect((await r.json() as any).result).toBe('phase_unknown');
    const [j] = await db`SELECT id, status, error FROM photo_jobs`;
    expect(j.status).toBe('cancelled');
    expect(j.error).toContain('nuova_fase');
    await user('/phases', { method: 'POST', body: JSON.stringify({ key: 'nuova_fase', label: 'Nuova' }) });
    expect((await user(`/jobs/${j.id}/retry`, { method: 'POST' })).status).toBe(200);
    expect((await db`SELECT status FROM photo_jobs WHERE id = ${j.id}`)[0].status).toBe('pending');
  });

  it('iKnow: corpo non valido → 400', async () => {
    await setToken();
    expect((await iknow({ ...body(), seriale: undefined })).status).toBe(400);
    expect((await iknow(body({ data_ora: 'ieri' }))).status).toBe(400);
    expect((await iknow(body({ fase: '!!!' }))).status).toBe(400);
    expect((await app.request('/api/delibere/accettate', { method: 'POST', body: 'no json', headers: { authorization: `Bearer ${IK_TOKEN}` } })).status).toBe(400);
  });

  it('iKnow: il token solo lo cambia chi gestisce, e non si rilegge', async () => {
    expect((await user('/iknow-token', { method: 'PUT', body: JSON.stringify({ token: IK_TOKEN }) }, guest)).status).toBe(403);
    expect((await user('/iknow-token', { method: 'PUT', body: JSON.stringify({ token: 'corto' }) })).status).toBe(400);
    await setToken();
    const st = JSON.stringify(await (await user('/iknow')).json());
    expect(st).toContain('"configured":true');
    expect(st).not.toContain(IK_TOKEN);
  });

  it('iKnow: ogni chiamata lascia una riga nel registro, con esito corretto e mai il token', async () => {
    await iknow(body());                                              // token non configurato
    await setToken();
    await iknow(body(), 'token-sbagliato-0000000');                   // token errato: i campi non si leggono
    await iknow(body({ data_ora: 'ieri' }));                          // corpo non valido
    await iknow(body()); await iknow(body());                         // ok + duplicata
    await user('/feed', { method: 'PUT', body: JSON.stringify({ mode: 'off', esiti_ok: [] }) });
    await iknow(body({ seriale: 'ZZ' }));                             // origine non API
    const r = await (await user('/iknow/calls')).json() as any;
    expect(r.calls.map((x: any) => x.esito).reverse()).toEqual(
      ['token_non_configurato', 'token_errato', 'corpo_non_valido', 'ok', 'duplicata', 'ignorata_origine']);
    const errato = r.calls.find((x: any) => x.esito === 'token_errato');
    expect(errato).toMatchObject({ http_status: 401, seriale: null });
    expect(r.calls.find((x: any) => x.esito === 'ok')).toMatchObject({ http_status: 200, seriale: '123456789', commessa: '000000', job_id: expect.any(Number) });
    expect(r.calls.find((x: any) => x.esito === 'ignorata_origine').seriale).toBe('ZZ');
    expect(r.summary_24h).toMatchObject({ ok: 1, duplicata: 1, token_errato: 1 });
    expect(JSON.stringify(r)).not.toContain(IK_TOKEN);
  });

  it('iKnow: il registro lo vede chi ha accesso al modulo, non chi è guest', async () => {
    expect((await user('/iknow/calls')).status).toBe(200);
    expect((await user('/iknow/calls', {}, guest)).status).toBe(403);
  });

  // ─── Alimentatore dalla copia del DB di iKnow ───────────────────────────────────
  const hist = (over: Record<string, unknown> = {}) => db`
    INSERT INTO webthron_events_history (fase, modello, componente, cod_seriale, commessa, versione, esito_delibera, data_inserimento, data_cache)
    VALUES (${(over.fase as string) ?? 'DELIBERA FINALE'}, 'M1', ${(over.componente as string) ?? 'COMP-001'}, ${(over.seriale as string) ?? 'TST1'},
            ${(over.commessa as string | null) === null ? null : ((over.commessa as string) ?? '000111')}, ${(over.versione as string) ?? 'DX'},
            ${(over.esito as string) ?? 'ACCETTATA'}, ${(over.at as Date) ?? new Date()}, CURRENT_DATE)`;
  const feedOn = async (esiti = ['ACCETTATA']) => {
    const r = await user('/feed', { method: 'PUT', body: JSON.stringify({ mode: 'db', esiti_ok: esiti }) });
    await db`UPDATE photo_feed_config SET enabled_since = now() - interval '1 hour'`;
    return r;
  };
  const feedRun = async () => (await import('../feed.js')).runPhotoFeed();
  const count = async () => (await db`SELECT count(*)::int AS n FROM photo_jobs`)[0].n as number;

  it('copia iKnow: spenta di default, e per accenderla serve dire quali esiti valgono "accettata"', async () => {
    await hist();
    expect(await feedRun()).toBe(0);
    expect((await user('/feed', { method: 'PUT', body: JSON.stringify({ mode: 'db', esiti_ok: [] }) })).status).toBe(400);
    expect((await user('/feed', { method: 'PUT', body: JSON.stringify({ mode: 'db', esiti_ok: ['X'] }) }, guest)).status).toBe(403);
    expect(await count()).toBe(0);
  });

  it('copia iKnow: DELIBERA FINALE → ordine della fase "Delibera finale"; DELIBERA FINALE PROX → su Proximiti', async () => {
    await db`UPDATE photo_phases SET iknow_fase = 'DELIBERA FINALE PROX' WHERE key = 'delibera_finale_proximiti'`;
    await feedOn();
    await hist({ seriale: 'TST1' });
    await hist({ seriale: 'TST2', fase: 'DELIBERA FINALE PROX' });
    await hist({ seriale: 'TST3', fase: 'ASSEMBLAGGIO' });                 // fase non nel catalogo: ignorata
    await hist({ seriale: 'TST4', esito: 'RIFIUTATA' });                    // esito che non vale
    await hist({ seriale: 'TST5', at: new Date(Date.now() - 3 * 3600_000) });   // prima di enabled_since: storico
    expect(await feedRun()).toBe(2);
    const jobs = await db`SELECT phase, seriale, source, versione, commessa FROM photo_jobs ORDER BY seriale`;
    expect(jobs).toMatchObject([
      { phase: 'delibera_finale', seriale: 'TST1', source: 'iknow_db', versione: 'DX', commessa: '000111' },
      { phase: 'delibera_finale_proximiti', seriale: 'TST2', source: 'iknow_db' },
    ]);
    // ogni stazione prende solo il suo
    expect((await (await station('/claim', { method: 'POST' }, tok3)).json() as any).job.seriale).toBe('TST2');
    expect((await (await station('/claim', { method: 'POST' }, tok)).json() as any).job.seriale).toBe('TST1');
  });

  it('copia iKnow: girare di nuovo non duplica; commessa che arriva dopo viene presa al giro dopo', async () => {
    await feedOn();
    await hist({ seriale: 'TST6', commessa: null });
    expect(await feedRun()).toBe(0);
    await db`UPDATE webthron_events_history SET commessa = '000222' WHERE cod_seriale = 'TST6'`;
    expect(await feedRun()).toBe(1);
    expect(await feedRun()).toBe(0);
    expect(await count()).toBe(1);
  });

  it('copia iKnow → API: lo stesso evento arrivato dopo dall\'API non fa un secondo ordine', async () => {
    await setToken();
    await feedOn();                                                  // origine = copia DB
    const at = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
    await hist({ seriale: 'TST7', at });
    expect(await feedRun()).toBe(1);
    await user('/feed', { method: 'PUT', body: JSON.stringify({ mode: 'api', esiti_ok: [] }) });   // il giorno del passaggio all'API
    const r = await iknow(body({ seriale: 'TST7', commessa: '000111', data_ora: at.toISOString() }));
    expect((await r.json() as any).result).toBe('duplicate');
    expect(await count()).toBe(1);
  });

  it('copia iKnow: con iKnow spento (interruttore del sistema) non crea ordini', async () => {
    await feedOn();
    await hist({ seriale: 'TST8' });
    const sf = await import('../../../lib/system-flags.js');
    await sf.setIKnowFlags({ iknow_enabled: false });
    try { expect(await feedRun()).toBe(0); } finally { await sf.setIKnowFlags({ iknow_enabled: true }); }
    expect(await count()).toBe(0);
    expect(await feedRun()).toBe(1);
  });

  // ─── Interruttore origine: off / db / api ────────────────────────────────────────
  it('origine: per passare ad API serve il token; con origine db o off la chiamata API è ignorata (200, nessun ordine)', async () => {
    expect((await user('/feed', { method: 'PUT', body: JSON.stringify({ mode: 'api', esiti_ok: [] }) })).status).toBe(400);   // senza token
    await user('/iknow-token', { method: 'PUT', body: JSON.stringify({ token: IK_TOKEN }) });
    const r = await iknow(body());                                   // origine ancora 'off'
    expect(r.status).toBe(200);
    expect((await r.json() as any).result).toBe('ignored');
    await feedOn();                                                  // origine 'db'
    expect((await (await iknow(body())).json() as any).result).toBe('ignored');
    expect(await count()).toBe(0);
    const st = await (await user('/feed')).json() as any;
    expect(st.mode).toBe('db');
    expect(st.ignored_api_calls.count).toBeGreaterThanOrEqual(2);
  });

  it('origine: con api o off la copia del DB non crea nulla; passando a db non fotografa il passato', async () => {
    await setToken();                                                // origine 'api'
    await db`UPDATE photo_feed_config SET esiti_ok = '{ACCETTATA}'`;
    await hist({ seriale: 'TST9' });
    expect(await feedRun()).toBe(0);
    await user('/feed', { method: 'PUT', body: JSON.stringify({ mode: 'off', esiti_ok: ['ACCETTATA'] }) });
    expect(await feedRun()).toBe(0);
    await user('/feed', { method: 'PUT', body: JSON.stringify({ mode: 'db', esiti_ok: ['ACCETTATA'] }) });   // enabled_since = ora
    expect(await feedRun()).toBe(0);                                 // TST9 è precedente: storico
    await user('/feed', { method: 'PUT', body: JSON.stringify({ mode: 'api', esiti_ok: [] }) });
    expect((await (await iknow(body())).json() as any).result).toBe('created');
    expect(await count()).toBe(1);
  });

  // ─── Modello e linea desde la tabla SPMA (la que actualiza /spma/import) ───────────
  const spma = async (code: string, model: string, withLine = true) => {
    const [line] = await db`INSERT INTO spma_line (name) VALUES ('PSTEST LINEA') ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`;
    await db`INSERT INTO spma_commessa (commessa_code, model_code, line_id) VALUES (${code}, ${model}, ${withLine ? line.id : null})`;
  };
  const claimOf = async (commessa: string) => {
    await newJob(commessa);
    return (await (await station('/claim', { method: 'POST' })).json() as any).job;
  };

  it('spma: el pedido toma modello y linea de la commessa', async () => {
    await spma('9990001', 'F175');
    const job = await claimOf('9990001');
    expect(job).toMatchObject({ commessa: '9990001', modello: 'F175', linea: 'PSTEST LINEA' });
  });

  it('spma: una commessa con ceros delante ("0009990002") encuentra la de la tabla ("9990002") y al revés', async () => {
    await spma('9990002', 'F8');
    expect(await claimOf('0009990002')).toMatchObject({ modello: 'F8', linea: 'PSTEST LINEA' });
    await db`UPDATE photo_jobs SET status = 'captured'`;
    await spma('0009990003', 'F9');
    expect(await claimOf('9990003')).toMatchObject({ modello: 'F9' });
  });

  it('spma: si hay una coincidencia exacta gana sobre la que solo coincide sin ceros', async () => {
    await spma('9990004', 'EXACTA');
    await spma('09990004', 'SIN-CEROS');
    expect((await claimOf('9990004')).modello).toBe('EXACTA');
  });

  it('spma: sin commessa en la tabla, modelo "-" o sin linea → null, nunca error', async () => {
    expect(await claimOf('9990005')).toMatchObject({ modello: null, linea: null });
    await db`UPDATE photo_jobs SET status = 'captured'`;
    await spma('9990006', '-', false);
    expect(await claimOf('9990006')).toMatchObject({ modello: null, linea: null });
  });

  it('spma: la lista de pedidos de la pagina tambien muestra modello y linea', async () => {
    await spma('9990007', 'F175');
    await newJob('9990007');
    const j = ((await (await user('/jobs')).json() as any).jobs as any[]).find(x => x.commessa === '9990007');
    expect(j).toMatchObject({ modello: 'F175', linea: 'PSTEST LINEA' });
  });

  // ─── Compatibilidad: las PC Camere ya instaladas usan el nombre anterior (/api/photo-station) ──────
  it('el nombre anterior de la API sigue funcionando para las PC Camere ya instaladas', async () => {
    const job = await newJob('ORD-OLD');
    const oldClaim = await app.request('/api/photo-station/device/claim', { method: 'POST', headers: { authorization: `Bearer ${tok}` } });
    expect(oldClaim.status).toBe(200);
    expect(((await oldClaim.json()) as any).job).toMatchObject({ id: job.id, commessa: 'ORD-OLD' });
    // mismos controles de acceso con el nombre viejo: sin token 401, y el token de estación no abre las rutas de usuario
    expect((await app.request('/api/photo-station/device/claim', { method: 'POST' })).status).toBe(401);
    expect((await app.request('/api/photo-station/jobs', { headers: { authorization: `Bearer ${tok}` } })).status).toBe(401);
    expect((await app.request('/api/photo-station/jobs', { headers: { cookie: guest } })).status).toBe(403);
  });

  // ─── Anular de una vez todos los pedidos en cola ─────────────────────────────────────────
  const cancelPending = (body: unknown = {}, cookie = admin) =>
    user('/jobs/cancel-pending', { method: 'POST', body: JSON.stringify(body) }, cookie);

  it('anular en bloque: cancela solo los pedidos en cola; no toca los tomados ni los terminados', async () => {
    const a = await newJob('PEND-1');
    await newJob('PEND-2', 'delibera_finale_proximiti');
    await newJob('PEND-3');
    const taken = await newJob('TOMADO');                                  // en cola → lo toma la estación (claimed)
    await db`UPDATE photo_jobs SET status = 'claimed', station_id = (SELECT id FROM photo_stations LIMIT 1), claimed_at = now() WHERE id = ${taken.id}`;
    const done = await newJob('TERMINADO');
    await db`UPDATE photo_jobs SET status = 'captured', finished_at = now() WHERE id = ${done.id}`;

    const list = await (await user('/jobs')).json() as any;
    expect(list.pending_count).toBe(3);

    const r = await cancelPending();
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).cancelled).toBe(3);
    const states = await db`SELECT commessa, status, error FROM photo_jobs ORDER BY id`;
    expect(states.map(x => [x.commessa, x.status])).toEqual([
      ['PEND-1', 'cancelled'], ['PEND-2', 'cancelled'], ['PEND-3', 'cancelled'], ['TOMADO', 'claimed'], ['TERMINADO', 'captured'],
    ]);
    expect(states[0].error).toBe('Annullato in blocco');
    expect(((await (await user('/jobs')).json()) as any).pending_count).toBe(0);
    // la estación, al volver, ya no encuentra nada en cola
    expect((await (await station('/claim', { method: 'POST' }, tok3)).json() as any).job).toBeNull();
    expect(a.id).toBeGreaterThan(0);
  });

  it('anular en bloque: se puede limitar a una fase, y repetirlo no hace nada', async () => {
    await newJob('F-A', 'delibera_finale');
    await newJob('F-B', 'delibera_finale_proximiti');
    expect(((await (await cancelPending({ phase: 'delibera_finale_proximiti' })).json()) as any).cancelled).toBe(1);
    expect((await db`SELECT status FROM photo_jobs WHERE commessa = 'F-A'`)[0].status).toBe('pending');   // la otra fase sigue en cola
    expect(((await (await cancelPending({ phase: 'delibera_finale_proximiti' })).json()) as any).cancelled).toBe(0);
    expect(((await (await cancelPending()).json()) as any).cancelled).toBe(1);
  });

  it('anular en bloque: solo quien gestiona; la estación no puede; los anulados se pueden relanzar', async () => {
    const job = await newJob('PERM-1');
    expect((await cancelPending({}, guest)).status).toBe(403);
    expect((await app.request('/api/quality-control-station/jobs/cancel-pending', { method: 'POST', body: '{}', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' } })).status).toBe(401);
    expect((await db`SELECT status FROM photo_jobs WHERE id = ${job.id}`)[0].status).toBe('pending');     // nada se anulo
    expect((await cancelPending({ phase: 'Fase Mala' })).status).toBe(400);
    await cancelPending();
    expect((await user(`/jobs/${job.id}/retry`, { method: 'POST' })).status).toBe(200);                    // «Riprova» sigue funcionando
    expect((await db`SELECT status FROM photo_jobs WHERE id = ${job.id}`)[0].status).toBe('pending');
  });

  it('anular en bloque queda en el registro de auditoria con la cantidad', async () => {
    await newJob('AUD-1'); await newJob('AUD-2');
    await cancelPending();
    const [row] = await db`SELECT details FROM audit_log WHERE action = 'photo_job_cancel_pending' ORDER BY id DESC LIMIT 1`;
    expect(row.details).toMatchObject({ count: 2, phase: null });
  });

  // ─── Più stazioni sulla stessa fase: filtri per stazione + commessa opzionale ──────────────
  const stId = async (name: string) => (await db`SELECT id::int AS id FROM photo_stations WHERE name = ${name}`)[0].id as number;
  const setRules = async (name: string, rules: unknown[], cookie = admin) =>
    user(`/stations/${await stId(name)}/rules`, { method: 'PUT', body: JSON.stringify({ rules }) }, cookie);
  // Prende un ordine e lo chiude subito: senza chiuderlo la stessa stazione riceverebbe sempre lo stesso (riavvio a metà)
  const claimJob = async (token: string) => {
    const job = (await (await station('/claim', { method: 'POST' }, token)).json() as any).job;
    if (job) await db`UPDATE photo_jobs SET status = 'captured' WHERE id = ${job.id}`;
    return job;
  };
  const F = { field: 'modello', op: 'starts_with', value: 'F' };

  it('iKnow: senza commessa → 200, ordine identificato dal seriale; riprovata = doppione', async () => {
    await setToken();
    const p = body({ commessa: undefined, seriale: 'SER-77', modello: 'F8' });
    expect((await (await iknow(p)).json() as any).result).toBe('created');
    expect((await (await iknow(p)).json() as any).result).toBe('duplicate');
    // stesso seriale+componente+fase ancora aperto, anche con altra data_ora: nemmeno così si duplica
    expect((await (await iknow({ ...p, data_ora: '2026-10-27 11:00:00+01:00' })).json() as any).result).toBe('duplicate');
    const rows = await db`SELECT commessa, seriale, modello FROM photo_jobs`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ commessa: null, seriale: 'SER-77', modello: 'F8' });
    expect((await claimJob(tok)).commessa).toBeNull();
  });

  it('iKnow: commessa vuota = senza commessa; senza commessa né seriale → 400', async () => {
    await setToken();
    expect((await iknow(body({ commessa: '', seriale: 'SER-78' }))).status).toBe(200);
    expect((await db`SELECT commessa FROM photo_jobs WHERE seriale = 'SER-78'`)[0].commessa).toBeNull();
    expect((await iknow(body({ commessa: null, seriale: undefined }))).status).toBe(400);
  });

  it('iKnow: il modello arriva sull\'ordine e al claim; ha la precedenza su SPMA', async () => {
    await setToken();
    await iknow(body({ modello: 'F8 TRIBUTO' }));
    expect((await claimJob(tok)).modello).toBe('F8 TRIBUTO');
    const list = await (await user('/jobs')).json() as any;
    expect(list.jobs[0].modello).toBe('F8 TRIBUTO');
  });

  it('filtri: «modello comincia con F» e «NON comincia con F» dividono gli ordini tra due tavoli', async () => {
    await setToken();
    expect((await setRules('Camere', [F])).status).toBe(200);
    expect((await setRules('Altra', [{ ...F, negate: true }])).status).toBe(200);
    await iknow(body({ seriale: 'S1', commessa: 'C1', modello: 'F8' }));
    await iknow(body({ seriale: 'S2', commessa: 'C2', modello: 'SF90' }));
    await iknow(body({ seriale: 'S3', commessa: 'C3' }));                       // modello non ancora mandato
    // «Altra» (esclude F) prende SF90 e quello senza modello, mai F8
    const altra = [await claimJob(tok2), await claimJob(tok2)];
    expect(altra.map(j => j.seriale).sort()).toEqual(['S2', 'S3']);
    expect(await claimJob(tok2)).toBeNull();
    expect((await claimJob(tok)).seriale).toBe('S1');                            // «Camere» solo F8
    expect(await claimJob(tok)).toBeNull();
  });

  it('filtri: senza maiuscole, e campi diversi si sommano (E) mentre lo stesso campo è alternativo (O)', async () => {
    await setToken();
    await setRules('Camere', [{ field: 'modello', op: 'starts_with', value: 'f' }, { field: 'modello', op: 'equals', value: 'sf90' },
                              { field: 'componente', op: 'equals', value: 'COMP-001' }]);
    await iknow(body({ seriale: 'A1', modello: 'F12' }));                        // F + COMP-001: sì
    await iknow(body({ seriale: 'A2', modello: 'SF90' }));                       // uguale a sf90 + COMP-001: sì
    await iknow(body({ seriale: 'A3', modello: 'ROMA' }));                       // modello no
    await iknow(body({ seriale: 'A4', modello: 'F12', componente: 'COMP-002' })); // componente no
    const got = [await claimJob(tok), await claimJob(tok)];
    expect(got.map(j => j.seriale).sort()).toEqual(['A1', 'A2']);
    expect(await claimJob(tok)).toBeNull();
  });

  it('filtri: sulla commessa, sul seriale e sul componente; una stazione senza filtri prende tutto delle sue fasi', async () => {
    await setToken();
    await setRules('Camere', [{ field: 'commessa', op: 'starts_with', value: '99' }]);
    await iknow(body({ seriale: 'B1', commessa: '9901' }));
    await iknow(body({ seriale: 'B2', commessa: '1234' }));
    await iknow(body({ seriale: 'B3', commessa: undefined }));                   // senza commessa: il filtro positivo non coincide
    expect((await claimJob(tok)).seriale).toBe('B1');
    expect(await claimJob(tok)).toBeNull();
    expect((await claimJob(tok2)).seriale).toBe('B2');                           // «Altra» non ha filtri
    expect((await claimJob(tok2)).seriale).toBe('B3');
    await setRules('Camere', [{ field: 'seriale', op: 'equals', value: 'B4' }]);
    await iknow(body({ seriale: 'B4', commessa: 'X' }));
    expect((await claimJob(tok)).seriale).toBe('B4');
  });

  it('filtri: tolti i filtri la stazione torna a prendere tutto', async () => {
    await setToken();
    await setRules('Camere', [{ field: 'modello', op: 'equals', value: 'NESSUNO' }]);
    await iknow(body({ modello: 'F8' }));
    expect(await claimJob(tok)).toBeNull();
    await setRules('Camere', []);
    expect((await claimJob(tok)).modello).toBe('F8');
  });

  it('filtri: ordini che nessuna stazione accetta → unrouted_count; spariscono cambiando il filtro', async () => {
    await setToken();
    await setRules('Camere', [{ field: 'modello', op: 'equals', value: 'ZZ' }]);
    await setRules('Altra', [{ field: 'modello', op: 'equals', value: 'YY' }]);
    await iknow(body({ seriale: 'U1', modello: 'F8' }));
    await iknow(body({ seriale: 'U2', modello: 'ZZ' }));
    expect((await (await user('/jobs')).json() as any).unrouted_count).toBe(1);   // solo F8; ZZ lo prende «Camere»
    await setRules('Altra', []);
    expect((await (await user('/jobs')).json() as any).unrouted_count).toBe(0);
  });

  it('filtri: una stazione revocata non conta per gli ordini senza stazione', async () => {
    await setToken();
    await iknow(body({ seriale: 'R1' }));
    expect((await (await user('/jobs')).json() as any).unrouted_count).toBe(0);
    await db`UPDATE photo_stations SET revoked_at = now() WHERE phases && ARRAY['delibera_finale']`;
    expect((await (await user('/jobs')).json() as any).unrouted_count).toBe(1);
  });

  it('filtri: solo chi gestisce li cambia; valori non validi → 400; il registro ricorda il cambio', async () => {
    expect((await setRules('Camere', [F], guest)).status).toBe(403);
    expect((await station(`/stations/1/rules`, { method: 'PUT', body: '{}' })).status).toBeGreaterThanOrEqual(401);
    expect((await setRules('Camere', [{ field: 'nome', op: 'equals', value: 'x' }])).status).toBe(400);
    expect((await setRules('Camere', [{ field: 'modello', op: 'regex', value: '.*' }])).status).toBe(400);
    expect((await setRules('Camere', [{ field: 'modello', op: 'equals', value: '   ' }])).status).toBe(400);
    expect((await setRules('Camere', Array.from({ length: 21 }, () => F))).status).toBe(400);
    expect((await user('/stations/99999/rules', { method: 'PUT', body: JSON.stringify({ rules: [F] }) })).status).toBe(404);
    expect((await setRules('Camere', [F])).status).toBe(200);
    const st = (await (await user('/stations')).json() as any).stations.find((s: any) => s.name === 'Camere');
    expect(st.rules).toEqual([{ field: 'modello', op: 'starts_with', negate: false, value: 'F' }]);
    const [row] = await db`SELECT details FROM audit_log WHERE action = 'photo_station_rules' ORDER BY id DESC LIMIT 1`;
    expect(row.details.rules).toHaveLength(1);
  });

  it('filtri: l\'ordine manuale (senza modello) segue gli stessi filtri; il 409 per commessa doppia non cambia', async () => {
    await setRules('Camere', [F]);
    const job = await newJob('MAN-1');
    expect((await user('/jobs', { method: 'POST', body: JSON.stringify({ commessa: 'MAN-1', phase: 'delibera_finale' }) })).status).toBe(409);
    expect(await claimJob(tok)).toBeNull();
    expect((await claimJob(tok2)).id).toBe(job.id);
  });

  it('riprova: un ordine senza commessa si rilancia, ma non se ne esiste già uno aperto con lo stesso seriale', async () => {
    await setToken();
    await iknow(body({ commessa: undefined, seriale: 'RT-1' }));
    const [j] = await db`SELECT id::int AS id FROM photo_jobs`;
    await user(`/jobs/${j.id}/cancel`, { method: 'POST' });
    await iknow(body({ commessa: undefined, seriale: 'RT-1', data_ora: '2026-10-27 12:00:00+01:00' }));   // nuovo ordine aperto
    expect((await user(`/jobs/${j.id}/retry`, { method: 'POST' })).status).toBe(409);
  });

  it('filtri: «commessa NON vuota» esclude gli ordini senza commessa; «commessa vuota» prende solo quelli', async () => {
    await setToken();
    await setRules('Camere', [{ field: 'commessa', op: 'empty', negate: true }]);        // solo ordini CON commessa
    await setRules('Altra', [{ field: 'commessa', op: 'empty' }]);                       // solo ordini SENZA commessa
    await iknow(body({ seriale: 'V1', commessa: '5555' }));
    await iknow(body({ seriale: 'V2', commessa: undefined }));
    await iknow(body({ seriale: 'V3', commessa: '' }));
    expect((await claimJob(tok)).seriale).toBe('V1');
    expect(await claimJob(tok)).toBeNull();
    expect([(await claimJob(tok2)).seriale, (await claimJob(tok2)).seriale].sort()).toEqual(['V2', 'V3']);
    expect(await claimJob(tok2)).toBeNull();
  });

  it('filtri: «è vuoto» non vuole valore (si azzera) ma gli altri operatori sì; lo legge anche GET /stations', async () => {
    expect((await setRules('Camere', [{ field: 'commessa', op: 'equals', value: '' }])).status).toBe(400);
    expect((await setRules('Camere', [{ field: 'commessa', op: 'empty', negate: true, value: 'ignorato' }])).status).toBe(200);
    const st = (await (await user('/stations')).json() as any).stations.find((s: any) => s.name === 'Camere');
    expect(st.rules).toEqual([{ field: 'commessa', op: 'empty', negate: true, value: '' }]);
  });

  it('filtri: «è vuoto» vale anche per il modello (ordini senza modello) e per i campi con soli spazi', async () => {
    await setToken();
    await setRules('Camere', [{ field: 'modello', op: 'empty' }]);
    await iknow(body({ seriale: 'W1', modello: '   ' }));
    await iknow(body({ seriale: 'W2', modello: 'F8' }));
    expect((await claimJob(tok)).seriale).toBe('W1');
    expect(await claimJob(tok)).toBeNull();
  });

  // ─── Invio all'IA ────────────────────────────────────────────────────────────────
  const iaCfg = (enabled: boolean) => db`UPDATE photo_ia_config SET enabled = ${enabled} WHERE id = 1`;
  const setIaRules = async (name: string, rules: unknown[], cookie = admin) =>
    user(`/stations/${await stId(name)}/ia-rules`, { method: 'PUT', body: JSON.stringify({ rules }) }, cookie);
  const iaStato = async (id: number) => (await db`SELECT ia_status, ia_origin, ia_error, ia_result, ia_remote_id, ia_send_n, ia_attempts, status FROM photo_jobs WHERE id = ${id}`)[0]!;
  // Un ordine vero: claim → foto → complete (è il complete che decide se va all'IA)
  const scatta = async (commessa: string, token = tok) => {
    const job = await newJob(commessa);
    await station('/claim', { method: 'POST' }, token);
    const up = await (await put(job.id, 'CAM01', JPEG, token)).json() as any;
    await complete(job.id, { status: 'ok', photos: [{ camera: 'CAM01', sha256: up.sha256 }] }, token);
    return job.id as number;
  };
  const sbloccaIa = () => db`UPDATE photo_jobs SET ia_next_at = now() - interval '1 second' WHERE ia_status IN ('pending', 'analyzing')`;
  const FILTRO_A = { field: 'commessa', op: 'starts_with', value: 'A' };

  it('IA: spenta di default: anche con filtri che direbbero sì, niente va in coda', async () => {
    await iaCfg(false);
    await setIaRules('Camere', [FILTRO_A]);
    expect((await iaStato(await scatta('A1'))).ia_status).toBeNull();
  });

  it('IA: senza filtri niente va in automatico; con un filtro vanno solo gli ordini che coincidono', async () => {
    await iaCfg(true);
    expect((await iaStato(await scatta('A1'))).ia_status).toBeNull();                 // nessun filtro IA = niente (a differenza del tavolo)
    expect((await setIaRules('Camere', [FILTRO_A])).status).toBe(200);
    const si = await iaStato(await scatta('A2'));
    expect(si).toMatchObject({ ia_status: 'pending', ia_origin: 'auto', ia_send_n: 1 });
    expect((await iaStato(await scatta('B1'))).ia_status).toBeNull();
    const lista = await (await user('/stations')).json() as any;
    expect(lista.stations.find((s: any) => s.name === 'Camere').ia_rules).toHaveLength(1);
  });

  it('IA: i filtri IA non sono quelli del tavolo (il tavolo continua a prendere tutto)', async () => {
    await setIaRules('Camere', [{ field: 'commessa', op: 'equals', value: 'MAI' }]);
    await newJob('B7');
    expect((await station('/claim', { method: 'POST' })).status).toBe(200);
    expect((await (await station('/claim', { method: 'POST' })).json() as any).job.commessa).toBe('B7');
  });

  it('IA: filtri IA solo per chi gestisce; stazione inesistente 404; valore obbligatorio', async () => {
    expect((await setIaRules('Camere', [FILTRO_A], guest)).status).toBe(403);
    expect((await user('/stations/99999/ia-rules', { method: 'PUT', body: JSON.stringify({ rules: [] }) })).status).toBe(404);
    expect((await setIaRules('Camere', [{ field: 'commessa', op: 'equals', value: '' }])).status).toBe(400);
  });

  it('IA: pulsante a mano: manda anche se i filtri dicono no; spenta 409; ordine non scattato 409; due volte 409; guest 403', async () => {
    const id = await scatta('B1');
    await iaCfg(false);
    expect((await user(`/jobs/${id}/send-ia`, { method: 'POST' })).status).toBe(409);
    await iaCfg(true);
    expect((await user(`/jobs/${id}/send-ia`, { method: 'POST' }, guest)).status).toBe(403);
    expect((await user(`/jobs/${(await newJob('B2')).id}/send-ia`, { method: 'POST' })).status).toBe(409);
    expect((await user('/jobs/99999/send-ia', { method: 'POST' })).status).toBe(404);
    expect((await user(`/jobs/${id}/send-ia`, { method: 'POST' })).status).toBe(200);
    expect(await iaStato(id)).toMatchObject({ ia_status: 'pending', ia_origin: 'manual' });
    expect((await user(`/jobs/${id}/send-ia`, { method: 'POST' })).status).toBe(409);
  });

  it('IA: interruttore: serve indirizzo e segreto per accenderlo; lo cambia solo chi gestisce', async () => {
    await db`DELETE FROM ferrari_config WHERE key = 'ia_url'`;
    const prima = process.env.IA_VM_SECRET;
    process.env.IA_VM_SECRET = 'x';
    expect((await user('/ia-config', { method: 'PUT', body: JSON.stringify({ enabled: true }) })).status).toBe(400);   // senza indirizzo
    await db`INSERT INTO ferrari_config (key, value) VALUES ('ia_url', 'http://pcia:8000') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    delete process.env.IA_VM_SECRET;
    expect((await user('/ia-config', { method: 'PUT', body: JSON.stringify({ enabled: true }) })).status).toBe(400);   // senza segreto
    process.env.IA_VM_SECRET = 'x';
    expect((await user('/ia-config', { method: 'PUT', body: JSON.stringify({ enabled: true }) }, guest)).status).toBe(403);
    expect((await user('/ia-config', { method: 'PUT', body: JSON.stringify({ enabled: true }) })).status).toBe(200);
    expect(await (await user('/ia-config')).json()).toMatchObject({ enabled: true, url_configured: true, secret_configured: true });
    expect((await user('/ia-config', { method: 'PUT', body: JSON.stringify({ enabled: false }) })).status).toBe(200);
    if (prima === undefined) delete process.env.IA_VM_SECRET; else process.env.IA_VM_SECRET = prima;
  });

  describe('IA: ciclo di invio (PC IA finta)', () => {
    let ia: typeof import('../ia.js');
    let errori: typeof import('../../ferrari/ia/client.js');
    beforeAll(async () => { ia = await import('../ia.js'); errori = await import('../../ferrari/ia/client.js'); });
    beforeEach(async () => {
      await db`INSERT INTO ferrari_config (key, value) VALUES ('ia_url', 'http://pcia:8000') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
      await iaCfg(true);
    });
    const finta = (over: Partial<import('../ia-client.js').ClienteVisioneLike> = {}) => {
      const chiamate = { avvia: [] as { foto: number; idem: string; commessa: string | null }[], stato: 0 };
      const cliente: import('../ia-client.js').ClienteVisioneLike = {
        avvia: async (foto, idem, commessa) => { chiamate.avvia.push({ foto: foto.length, idem, commessa }); return { id: 'rem-1', estado: 'en_cola' }; },
        stato: async () => { chiamate.stato++; return chiamate.stato < 2 ? { id: 'rem-1', estado: 'procesando' } : { id: 'rem-1', estado: 'listo', resultado: { modelo_paraurti: { modelo: 'F8' } } }; },
        ...over,
      };
      const servizio = new ia.ServizioIaQcs({ creaCliente: () => cliente, segreto: () => 's', adesso: () => new Date(), leggiFoto: async () => JPEG });
      return { servizio, chiamate };
    };

    it('manda le foto, aspetta il risultato e lo salva; lo stato della cattura non cambia', async () => {
      await setIaRules('Camere', [FILTRO_A]);
      const id = await scatta('A100');
      const { servizio, chiamate } = finta();
      expect(await servizio.tick()).toEqual({ inviati: 1, seguiti: 0 });
      expect(chiamate.avvia).toEqual([{ foto: 1, idem: `qcs-${id}-1`, commessa: 'A100' }]);
      expect(await iaStato(id)).toMatchObject({ ia_status: 'analyzing', ia_remote_id: 'rem-1' });
      await sbloccaIa(); await servizio.tick();                                         // ancora in corso
      expect((await iaStato(id)).ia_status).toBe('analyzing');
      await sbloccaIa(); await servizio.tick();                                         // pronto
      expect(await iaStato(id)).toMatchObject({ ia_status: 'done', status: 'captured', ia_result: { modelo_paraurti: { modelo: 'F8' } } });
      const det = await (await user(`/jobs/${id}`)).json() as any;
      expect(det.job.ia_result.modelo_paraurti.modelo).toBe('F8');
      const lista = await (await user('/jobs')).json() as any;
      expect(lista.jobs[0].ia_status).toBe('done');
      expect(lista.jobs[0].ia_result).toBeUndefined();                                  // nell'elenco il risultato pesante non c'è
    });

    it('PC IA irraggiungibile: l\'ordine resta in coda con attesa crescente; poi riprova e ce la fa (stesso id di idempotenza)', async () => {
      const id = await scatta('B5'); await ia.accodaManuale(id);
      let n = 0; const ids: string[] = [];
      const { servizio } = finta({ avvia: async (_f, idem) => { ids.push(idem); if (++n === 1) throw new errori.ErroreRete('giù', 'rete'); return { id: 'rem-9', estado: 'en_cola' }; } });
      await servizio.tick();
      expect(await iaStato(id)).toMatchObject({ ia_status: 'pending', ia_attempts: 1, ia_error: 'giù' });
      expect(await servizio.tick()).toEqual({ inviati: 0, seguiti: 0 });               // attesa non finita: non ritenta subito
      await sbloccaIa(); await servizio.tick();
      expect(await iaStato(id)).toMatchObject({ ia_status: 'analyzing', ia_attempts: 0, ia_remote_id: 'rem-9' });
      expect(new Set(ids).size).toBe(1);
    });

    it('dopo troppi tentativi falliti → errore, e si può rimandare a mano con un nuovo id', async () => {
      const id = await scatta('B6'); await ia.accodaManuale(id);
      const ids: string[] = [];
      const { servizio } = finta({ avvia: async (_f, idem) => { ids.push(idem); throw new errori.ErroreIa('occupata', 503, 'http_503'); } });
      for (let i = 0; i < 6; i++) { await sbloccaIa(); await servizio.tick(); }
      expect(await iaStato(id)).toMatchObject({ ia_status: 'error' });
      expect((await iaStato(id)).ia_error).toContain('occupata');
      expect((await user(`/jobs/${id}/send-ia`, { method: 'POST' })).status).toBe(200);   // da errore si può rimandare
      expect(await iaStato(id)).toMatchObject({ ia_status: 'pending', ia_send_n: 2, ia_error: null });
      await servizio.tick();
      expect(ids.at(-1)).toBe(`qcs-${id}-2`);
    });

    it('richiesta rifiutata dalla PC IA (4xx) → errore subito, senza riprovare', async () => {
      const id = await scatta('B8'); await ia.accodaManuale(id);
      const { servizio } = finta({ avvia: async () => { throw new errori.ErroreIa('immagine non valida', 400, 'http_400'); } });
      await servizio.tick();
      expect(await iaStato(id)).toMatchObject({ ia_status: 'error', ia_error: 'immagine non valida', status: 'captured' });
    });

    it('errore dell\'analisi sulla PC IA → errore con il motivo; interruttore spento o senza segreto → non parte niente', async () => {
      const id = await scatta('B9'); await ia.accodaManuale(id);
      const { servizio, chiamate } = finta({ stato: async () => ({ id: 'rem-1', estado: 'error', error: 'dependencias de visión no instaladas' }) });
      await iaCfg(false);
      expect(await servizio.tick()).toEqual({ inviati: 0, seguiti: 0 });
      expect(chiamate.avvia).toHaveLength(0);
      await iaCfg(true);
      const senzaSegreto = new ia.ServizioIaQcs({ creaCliente: () => { throw new Error('non deve partire'); }, segreto: () => '', adesso: () => new Date(), leggiFoto: async () => JPEG });
      expect(await senzaSegreto.tick()).toEqual({ inviati: 0, seguiti: 0 });
      await servizio.tick(); await sbloccaIa(); await servizio.tick();
      expect(await iaStato(id)).toMatchObject({ ia_status: 'error', ia_error: 'dependencias de visión no instaladas' });
    });

    it('più di 8 foto → errore chiaro, non si manda niente', async () => {
      const id = await scatta('C1'); await ia.accodaManuale(id);
      for (let i = 2; i <= 9; i++) await db`INSERT INTO photo_job_files (job_id, camera, filename, bytes, sha256) VALUES (${id}, ${'CAM0' + i}, ${'x' + i + '.jpg'}, 1, ${'a'.repeat(64)})`;
      const { servizio, chiamate } = finta();
      await servizio.tick();
      expect((await iaStato(id)).ia_error).toMatch(/9 foto/);
      expect(chiamate.avvia).toHaveLength(0);
    });
  });
});
