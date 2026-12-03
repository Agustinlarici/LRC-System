// Quality Control Station: coda degli ordini di foto (vedi docs/QUALITY-CONTROL-STATION.md).
// Flusso: ordine creato (a mano o da iKnow) → la PC Camere lo prende (claim) → scatta →
// carica ogni foto → chiude l'ordine (complete). La PC Camere chiama la VM, mai il contrario.
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { parseBody } from '../../lib/validate.js';
import { auditLog } from '../../lib/audit.js';
import { requireModule, requireManage, type Env } from '../../lib/auth.js';
import { requireStation, type StationEnv } from './station-auth.js';
import { activePhaseRules, matchPhase } from './events.js';
import { lastRun } from './feed.js';
import { spmaInfo } from './spma-lookup.js';
import { ignoredApiCalls } from './iknow.js';
import { getLastRaw, listCalls } from './iknow-log.js';
import { countUnrouted, RulesBody, stationAccepts } from './rules.js';
import { accodaAutomatico, accodaManuale, iaAttiva } from './ia.js';
import { logger } from '../../lib/logger.js';
import { leggiConfigIa } from '../ferrari/ia/config.js';
import {
  CAMERA_RE, MAX_ATTEMPTS, MAX_PHOTO_BYTES, STALE_CLAIM_MINUTES, UPLOAD_DIR,
  isJpeg, newStationToken, normalizeCommessa, sha256Hex,
} from './helpers.js';

const ONLINE_SECONDS = 30;

function idParam(raw: string | undefined, label = 'ID'): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new HTTPException(400, { message: `${label} non valido` });
  return n;
}

// ═══ Lato utenti (interfaccia web) ═══════════════════════════════════════════════
export const qualityControlStationRoutes = new Hono<Env & StationEnv>();

const JOB_COLS = db`
  j.id::int AS id, j.commessa, j.phase, j.seriale, j.componente, j.versione, j.event_at, j.source, j.status, j.attempts, j.capture_status, j.capture_errors, j.error,
  j.ia_status, j.ia_origin, j.ia_error, j.ia_sent_at, j.ia_done_at,
  j.created_by, j.created_at, j.claimed_at, j.finished_at, s.name AS station_name,
  (SELECT count(*)::int FROM photo_job_files f WHERE f.job_id = j.id) AS photos,
  COALESCE(j.modello, NULLIF(sp.model_code, '-')) AS modello, sp.line_name AS linea
`;

// Modello e linea dalla tabella SPMA (stessa regola di spma-lookup.ts: codice esatto, altrimenti senza zeri iniziali)
const SPMA_JOIN = db`
  LEFT JOIN LATERAL (
    SELECT c.model_code, l.name AS line_name FROM spma_commessa c LEFT JOIN spma_line l ON l.id = c.line_id
    WHERE c.commessa_code = j.commessa OR (ltrim(j.commessa, '0') <> '' AND ltrim(c.commessa_code, '0') = ltrim(j.commessa, '0'))
    ORDER BY (c.commessa_code = j.commessa) DESC, c.id LIMIT 1
  ) sp ON TRUE
`;

qualityControlStationRoutes.get('/jobs', requireModule('photo_station'), async (c) => {
  const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 50) || 50, 1), 200);
  const jobs = await db`
    SELECT ${JOB_COLS} FROM photo_jobs j LEFT JOIN photo_stations s ON s.id = j.station_id ${SPMA_JOIN}
    ORDER BY j.id DESC LIMIT ${limit}
  `;
  // Total de pedidos en cola (la lista de arriba esta limitada): lo usa el boton "Annulla tutti i pendenti"
  const [{ n }] = await db`SELECT count(*)::int AS n FROM photo_jobs WHERE status = 'pending'`;
  // Ordini in coda che nessuna stazione accetta (filtri troppo stretti): restano fermi in silenzio
  return c.json({ jobs, pending_count: n, unrouted_count: await countUnrouted() });
});

// Anula DE UNA VEZ todos los pedidos en cola (status 'pending'): por ejemplo cuando la PC de cámaras estuvo apagada y
// se acumularon pedidos de piezas que ya no están. No toca los que la estación ya tomó ('claimed') ni los terminados;
// los anulados se pueden rilanciare uno por uno con «Riprova». Opcional: solo una fase.
qualityControlStationRoutes.post('/jobs/cancel-pending', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const { phase } = await parseBody(c, z.object({ phase: PHASE.optional() }));
  const rows = await db`
    UPDATE photo_jobs
    SET status = 'cancelled', error = 'Annullato in blocco', finished_at = now(), updated_at = now()
    WHERE status = 'pending' ${phase ? db`AND phase = ${phase}` : db``}
    RETURNING id::int AS id
  `;
  await auditLog({ userId: user.id, username: user.username, action: 'photo_job_cancel_pending', entity: 'photo_job',
                   details: { count: rows.length, phase: phase ?? null } });
  return c.json({ cancelled: rows.length });
});

qualityControlStationRoutes.get('/jobs/:id', requireModule('photo_station'), async (c) => {
  const id = idParam(c.req.param('id'));
  const [job] = await db`
    SELECT ${JOB_COLS} FROM photo_jobs j LEFT JOIN photo_stations s ON s.id = j.station_id ${SPMA_JOIN} WHERE j.id = ${id}
  `;
  if (!job) throw new HTTPException(404, { message: 'Ordine non trovato' });
  const files = await db`SELECT id, camera, bytes, sha256, created_at FROM photo_job_files WHERE job_id = ${id} ORDER BY camera`;
  const [ia] = await db`SELECT ia_result FROM photo_jobs WHERE id = ${id}`;   // solo nel dettaglio: nell'elenco pesa troppo
  return c.json({ job: { ...job, ia_result: ia?.ia_result ?? null }, files });
});

const PHASE = z.string().regex(/^[a-z0-9_]{1,40}$/, 'fase non valida (minuscole, numeri, _)');
const NewJob = z.object({ commessa: z.string().min(1).max(100), phase: PHASE });

// ─── Integrazione iKnow: token concordato con l'azienda (mai riletto, solo l'hash) ─────
qualityControlStationRoutes.get('/iknow', requireModule('photo_station'), async (c) => {
  const [cfg] = await db`SELECT updated_at, updated_by FROM photo_iknow_config WHERE id = 1`;
  const [last] = await db`SELECT max(created_at) AS last_call_at FROM photo_jobs WHERE source = 'iknow'`;
  return c.json({ configured: !!cfg, updated_at: cfg?.updated_at ?? null, updated_by: cfg?.updated_by ?? null, last_call_at: last?.last_call_at ?? null });
});

// Ultime chiamate ricevute da iKnow (anche quelle rifiutate), per capire se arrivano e perché falliscono
qualityControlStationRoutes.get('/iknow/calls', requireModule('photo_station'), async (c) => {
  const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 50) || 50, 1), 200);
  return c.json(await listCalls(limit));
});

// L'ultima chiamata di iKnow così com'è arrivata (una sola, in memoria, senza token)
qualityControlStationRoutes.get('/iknow/last-raw', requireModule('photo_station'), (c) => c.json({ last: getLastRaw() }));

qualityControlStationRoutes.put('/iknow-token', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const { token } = await parseBody(c, z.object({ token: z.string().regex(/^[\x21-\x7e]{16,200}$/, 'token: 16-200 caratteri, senza spazi') }));
  await db`
    INSERT INTO photo_iknow_config (id, token_hash, updated_by) VALUES (1, ${sha256Hex(token)}, ${user.display_name})
    ON CONFLICT (id) DO UPDATE SET token_hash = EXCLUDED.token_hash, updated_at = now(), updated_by = EXCLUDED.updated_by
  `;
  await auditLog({ userId: user.id, username: user.username, action: 'photo_iknow_token_set', entity: 'photo_iknow' });   // mai il token
  return c.json({ ok: true });
});

// ─── Alimentatore dalla copia del DB di iKnow (provvisorio, finché non c'è l'API) ───────
qualityControlStationRoutes.get('/feed', requireModule('photo_station'), async (c) => {
  const [cfg] = await db`SELECT mode, esiti_ok, enabled_since, updated_by FROM photo_feed_config WHERE id = 1`;
  // Esiti realmente presenti nelle fasi del catalogo (ultimi 7 giorni), per sceglierli senza indovinare
  const rules = await activePhaseRules();
  const names = (await db`
    SELECT fase, esito_delibera, count(*)::int AS n FROM webthron_events_history
    WHERE data_cache >= CURRENT_DATE - 7 AND esito_delibera IS NOT NULL GROUP BY fase, esito_delibera
  `).filter(r => matchPhase(rules, r.fase as string) !== null);
  const esiti_visti = [...new Set(names.map(r => r.esito_delibera as string))].sort();
  return c.json({
    mode: cfg?.mode ?? 'off', esiti_ok: cfg?.esiti_ok ?? [], enabled_since: cfg?.enabled_since ?? null,
    esiti_visti, last_run: lastRun, ignored_api_calls: ignoredApiCalls,
  });
});

qualityControlStationRoutes.put('/feed', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const { mode, esiti_ok } = await parseBody(c, z.object({
    mode: z.enum(['off', 'db', 'api']), esiti_ok: z.array(z.string().trim().min(1).max(200)).max(20),
  }));
  if (mode === 'db' && esiti_ok.length === 0) throw new HTTPException(400, { message: "Indica almeno un esito che vale come 'accettata'" });
  if (mode === 'api') {
    const [tok] = await db`SELECT 1 FROM photo_iknow_config WHERE id = 1`;
    if (!tok) throw new HTTPException(400, { message: 'Carica prima il token di iKnow' });
  }
  // enabled_since si fissa quando si passa a 'db': lo storico precedente non viene mai fotografato
  await db`
    INSERT INTO photo_feed_config (id, mode, enabled, esiti_ok, enabled_since, updated_by)
    VALUES (1, ${mode}, ${mode === 'db'}, ${esiti_ok}, ${mode === 'db' ? new Date() : null}, ${user.display_name})
    ON CONFLICT (id) DO UPDATE SET
      enabled_since = CASE WHEN EXCLUDED.mode = 'db' AND photo_feed_config.mode <> 'db' THEN now()
                           WHEN EXCLUDED.mode = 'db' THEN photo_feed_config.enabled_since ELSE NULL END,
      mode = EXCLUDED.mode, enabled = (EXCLUDED.mode = 'db'), esiti_ok = EXCLUDED.esiti_ok,
      updated_at = now(), updated_by = EXCLUDED.updated_by
  `;
  await auditLog({ userId: user.id, username: user.username, action: 'photo_feed_set', entity: 'photo_feed', details: { mode, esiti_ok } });
  return c.json({ ok: true });
});

// ─── Fasi (arrivano da iKnow): catalogo, ognuna con le sue stazioni ───────────────
qualityControlStationRoutes.get('/phases', requireModule('photo_station'), async (c) => {
  const phases = await db`SELECT key, label, iknow_fase, active FROM photo_phases ORDER BY key`;
  return c.json({ phases });
});

qualityControlStationRoutes.post('/phases', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const { key, label, iknow_fase } = await parseBody(c, z.object({ key: PHASE, label: z.string().trim().min(1).max(80), iknow_fase: z.string().trim().max(80).optional() }));
  const [p] = await db`INSERT INTO photo_phases (key, label, iknow_fase) VALUES (${key}, ${label}, ${iknow_fase || null}) ON CONFLICT (key) DO NOTHING RETURNING key`;
  if (!p) throw new HTTPException(409, { message: 'Fase già esistente' });
  await auditLog({ userId: user.id, username: user.username, action: 'photo_phase_create', entity: 'photo_phase', entityId: key, details: { label, iknow_fase } });
  return c.json({ ok: true }, 201);
});

qualityControlStationRoutes.put('/phases/:key', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const key = c.req.param('key') ?? '';
  const { active } = await parseBody(c, z.object({ active: z.boolean() }));
  const [p] = await db`UPDATE photo_phases SET active = ${active} WHERE key = ${key} RETURNING key`;
  if (!p) throw new HTTPException(404, { message: 'Fase non trovata' });
  await auditLog({ userId: user.id, username: user.username, action: 'photo_phase_active', entity: 'photo_phase', entityId: key, details: { active } });
  return c.json({ ok: true });
});

qualityControlStationRoutes.post('/jobs', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const { commessa: raw, phase } = await parseBody(c, NewJob);
  const commessa = normalizeCommessa(raw);
  if (!commessa || commessa.length > 64) throw new HTTPException(400, { message: 'Commessa non valida' });
  const [known] = await db`SELECT 1 FROM photo_phases WHERE key = ${phase} AND active`;
  if (!known) throw new HTTPException(400, { message: `Fase '${phase}' sconosciuta o disattivata` });
  const [job] = await db`
    INSERT INTO photo_jobs (commessa, phase, source, created_by)
    VALUES (${commessa}, ${phase}, 'manual', ${user.display_name})
    ON CONFLICT (commessa, phase, COALESCE(seriale, ''), COALESCE(componente, '')) WHERE status IN ('pending', 'claimed') DO NOTHING
    RETURNING id::int AS id, commessa, phase, status
  `;
  if (!job) throw new HTTPException(409, { message: `Esiste già un ordine aperto per la commessa ${commessa} nella fase ${phase}` });
  await auditLog({ userId: user.id, username: user.username, action: 'photo_job_create', entity: 'photo_job', entityId: job.id, details: { commessa, phase } });
  return c.json({ job }, 201);
});

qualityControlStationRoutes.post('/jobs/:id/cancel', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const id = idParam(c.req.param('id'));
  const [job] = await db`
    UPDATE photo_jobs SET status = 'cancelled', finished_at = now(), updated_at = now()
    WHERE id = ${id} AND status IN ('pending', 'claimed') RETURNING id
  `;
  if (!job) throw new HTTPException(409, { message: 'Ordine non annullabile (già concluso o inesistente)' });
  await auditLog({ userId: user.id, username: user.username, action: 'photo_job_cancel', entity: 'photo_job', entityId: id });
  return c.json({ ok: true });
});

qualityControlStationRoutes.post('/jobs/:id/retry', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const id = idParam(c.req.param('id'));
  const [job] = await db`
    UPDATE photo_jobs SET status = 'pending', attempts = 0, error = NULL, station_id = NULL, claimed_at = NULL,
           finished_at = NULL, updated_at = now()
    WHERE id = ${id} AND status IN ('failed', 'cancelled')
      AND NOT EXISTS (SELECT 1 FROM photo_jobs o WHERE o.commessa IS NOT DISTINCT FROM photo_jobs.commessa AND o.phase = photo_jobs.phase AND COALESCE(o.seriale, '') = COALESCE(photo_jobs.seriale, '') AND COALESCE(o.componente, '') = COALESCE(photo_jobs.componente, '') AND o.status IN ('pending', 'claimed'))
    RETURNING id
  `;
  if (!job) throw new HTTPException(409, { message: 'Ordine non rilanciabile (non fallito/annullato, o esiste già un ordine aperto per la commessa)' });
  await auditLog({ userId: user.id, username: user.username, action: 'photo_job_retry', entity: 'photo_job', entityId: id });
  return c.json({ ok: true });
});

qualityControlStationRoutes.get('/jobs/:id/files/:fileId', requireModule('photo_station'), async (c) => {
  const id = idParam(c.req.param('id'));
  const fileId = idParam(c.req.param('fileId'), 'File');
  const [f] = await db`SELECT filename FROM photo_job_files WHERE id = ${fileId} AND job_id = ${id}`;
  if (!f) throw new HTTPException(404, { message: 'Foto non trovata' });
  const data = await readFile(join(UPLOAD_DIR, String(id), f.filename)).catch(() => null);
  if (!data) throw new HTTPException(404, { message: 'File non trovato sul disco' });
  c.header('Content-Type', 'image/jpeg');
  c.header('Cache-Control', 'private, max-age=3600');
  return c.body(new Uint8Array(data));
});

// ─── Stazioni: elenco, creazione (token mostrato UNA volta), fasi servite, revoca ──
const StationBody = z.object({ name: z.string().trim().min(1).max(60), phases: z.array(PHASE).max(20).default([]) });

async function assertPhasesExist(phases: string[]) {
  if (phases.length === 0) return;
  const found = await db`SELECT key FROM photo_phases WHERE key IN ${db(phases)}`;
  const bad = phases.filter(p => !found.some(f => f.key === p));
  if (bad.length) throw new HTTPException(400, { message: `Fasi sconosciute: ${bad.join(', ')}` });
}
qualityControlStationRoutes.get('/stations', requireModule('photo_station'), async (c) => {
  const rows = await db`
    SELECT id, name, phases, created_at, last_seen_at, revoked_at,
           (revoked_at IS NULL AND last_seen_at > now() - make_interval(secs => ${ONLINE_SECONDS})) AS online,
           COALESCE((SELECT json_agg(json_build_object('field', r.field, 'op', r.op, 'negate', r.negate, 'value', r.value) ORDER BY r.id)
                     FROM photo_station_rules r WHERE r.station_id = photo_stations.id), '[]'::json) AS rules,
           COALESCE((SELECT json_agg(json_build_object('field', r.field, 'op', r.op, 'negate', r.negate, 'value', r.value) ORDER BY r.id)
                     FROM photo_station_ia_rules r WHERE r.station_id = photo_stations.id), '[]'::json) AS ia_rules
    FROM photo_stations ORDER BY id
  `;
  return c.json({ stations: rows });
});

qualityControlStationRoutes.post('/stations', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const { name, phases } = await parseBody(c, StationBody);
  await assertPhasesExist(phases);
  const { token, hash } = newStationToken();
  const [st] = await db`
    INSERT INTO photo_stations (name, token_hash, phases, created_by) VALUES (${name}, ${hash}, ${phases}, ${user.id}) RETURNING id, name, phases
  `;
  await auditLog({ userId: user.id, username: user.username, action: 'photo_station_create', entity: 'photo_station', entityId: st.id, details: { name, phases } });
  return c.json({ station: st, token }, 201);   // il token non si può rileggere
});

qualityControlStationRoutes.put('/stations/:id/phases', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const id = idParam(c.req.param('id'));
  const { phases } = await parseBody(c, z.object({ phases: z.array(PHASE).max(20) }));
  await assertPhasesExist(phases);
  const [st] = await db`UPDATE photo_stations SET phases = ${phases} WHERE id = ${id} AND revoked_at IS NULL RETURNING id`;
  if (!st) throw new HTTPException(404, { message: 'Stazione non trovata o revocata' });
  await auditLog({ userId: user.id, username: user.username, action: 'photo_station_phases', entity: 'photo_station', entityId: id, details: { phases } });
  return c.json({ ok: true });
});

// Filtri della stazione: sostituisce l'elenco intero (vuoto = la stazione prende tutto delle sue fasi)
qualityControlStationRoutes.put('/stations/:id/rules', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const id = idParam(c.req.param('id'));
  const { rules } = await parseBody(c, RulesBody);
  const ok = await db.begin(async (tx) => {
    const [st] = await tx`SELECT id FROM photo_stations WHERE id = ${id} AND revoked_at IS NULL FOR UPDATE`;
    if (!st) return false;
    await tx`DELETE FROM photo_station_rules WHERE station_id = ${id}`;
    for (const r of rules) {
      await tx`INSERT INTO photo_station_rules (station_id, field, op, negate, value) VALUES (${id}, ${r.field}, ${r.op}, ${r.negate}, ${r.value})`;
    }
    return true;
  });
  if (!ok) throw new HTTPException(404, { message: 'Stazione non trovata o revocata' });
  await auditLog({ userId: user.id, username: user.username, action: 'photo_station_rules', entity: 'photo_station', entityId: id, details: { rules } });
  return c.json({ ok: true });
});

// Filtri «verso l'IA»: tra gli ordini che questo tavolo prende, quali vanno anche all'IA. Vuoto = niente in automatico.
qualityControlStationRoutes.put('/stations/:id/ia-rules', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const id = idParam(c.req.param('id'));
  const { rules } = await parseBody(c, RulesBody);
  const ok = await db.begin(async (tx) => {
    const [st] = await tx`SELECT id FROM photo_stations WHERE id = ${id} AND revoked_at IS NULL FOR UPDATE`;
    if (!st) return false;
    await tx`DELETE FROM photo_station_ia_rules WHERE station_id = ${id}`;
    for (const r of rules) {
      await tx`INSERT INTO photo_station_ia_rules (station_id, field, op, negate, value) VALUES (${id}, ${r.field}, ${r.op}, ${r.negate}, ${r.value})`;
    }
    return true;
  });
  if (!ok) throw new HTTPException(404, { message: 'Stazione non trovata o revocata' });
  await auditLog({ userId: user.id, username: user.username, action: 'photo_station_ia_rules', entity: 'photo_station', entityId: id, details: { rules } });
  return c.json({ ok: true });
});

// Interruttore generale dell'invio all'IA (spento di default) + se la VM sa dove e come parlare con la PC IA.
qualityControlStationRoutes.get('/ia-config', requireModule('photo_station'), async (c) => {
  const cfg = await leggiConfigIa();
  return c.json({ enabled: await iaAttiva(), url_configured: cfg.url !== '', secret_configured: (process.env.IA_VM_SECRET ?? '') !== '' });
});

qualityControlStationRoutes.put('/ia-config', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const { enabled } = await parseBody(c, z.object({ enabled: z.boolean() }));
  if (enabled) {
    const cfg = await leggiConfigIa();
    if (!cfg.url) throw new HTTPException(400, { message: 'Prima scrivi l\'indirizzo della PC IA (pagina Ferrari → IA)' });
    if (!process.env.IA_VM_SECRET) throw new HTTPException(400, { message: 'Manca il segreto condiviso con la PC IA (IA_VM_SECRET) nel .env del server' });
  }
  await db`UPDATE photo_ia_config SET enabled = ${enabled}, updated_at = now() WHERE id = 1`;
  await auditLog({ userId: user.id, username: user.username, action: 'photo_ia_config', entity: 'photo_ia_config', details: { enabled } });
  return c.json({ ok: true, enabled });
});

// Pulsante «Manda all'IA»: manda (o rimanda) a mano le foto di un ordine già scattato.
qualityControlStationRoutes.post('/jobs/:id/send-ia', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const id = idParam(c.req.param('id'));
  const esito = await accodaManuale(id);
  const errori = {
    spenta: [409, 'L\'invio all\'IA è spento'], non_trovato: [404, 'Ordine non trovato'],
    non_pronto: [409, 'L\'ordine non ha ancora le foto scattate'], gia_in_corso: [409, 'L\'ordine è già in coda o in analisi'],
  } as const;
  if (esito !== 'accodato') throw new HTTPException(errori[esito][0], { message: errori[esito][1] });
  await auditLog({ userId: user.id, username: user.username, action: 'photo_job_send_ia', entity: 'photo_job', entityId: id });
  return c.json({ ok: true });
});

qualityControlStationRoutes.post('/stations/:id/revoke', requireManage('photo_station'), async (c) => {
  const user = c.get('user');
  const id = idParam(c.req.param('id'));
  const [st] = await db`UPDATE photo_stations SET revoked_at = now() WHERE id = ${id} AND revoked_at IS NULL RETURNING id`;
  if (!st) throw new HTTPException(404, { message: 'Stazione non trovata o già revocata' });
  await auditLog({ userId: user.id, username: user.username, action: 'photo_station_revoke', entity: 'photo_station', entityId: id });
  return c.json({ ok: true });
});

// ═══ Lato stazione (PC Camere) — solo token Bearer ═══════════════════════════════
export const qualityControlStationDeviceRoutes = new Hono<StationEnv>();
qualityControlStationDeviceRoutes.use('*', requireStation);

// Libera gli ordini presi da una stazione sparita: riprova, oppure fallisce dopo MAX_ATTEMPTS.
async function releaseStaleClaims() {
  await db`
    UPDATE photo_jobs
    SET status = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'failed' ELSE 'pending' END,
        error  = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'La stazione non ha concluso l''ordine' ELSE error END,
        finished_at = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN now() ELSE finished_at END,
        station_id = NULL, updated_at = now()
    WHERE status = 'claimed' AND claimed_at < now() - make_interval(mins => ${STALE_CLAIM_MINUTES})
  `;
}

// Prende solo ordini delle fasi abilitate a questa stazione.
// Chiamata a intervalli (3-5 s): serve anche da "sono vivo" per l'indicatore online.
qualityControlStationDeviceRoutes.post('/claim', async (c) => {
  const st = c.get('station');
  await releaseStaleClaims();
  // Un ordine già suo (l'app si è riavviata a metà): lo riconsegna invece di prenderne un altro.
  let [job] = await db`
    SELECT id::int AS id, commessa, modello, phase, seriale, componente, versione FROM photo_jobs WHERE status = 'claimed' AND station_id = ${st.id} ORDER BY id LIMIT 1
  `;
  if (!job) {
    [job] = await db`
      UPDATE photo_jobs SET status = 'claimed', station_id = ${st.id}, claimed_at = now(),
             attempts = attempts + 1, updated_at = now()
      WHERE id = (SELECT j.id FROM photo_jobs j WHERE j.status = 'pending' AND j.phase = ANY(${st.phases}::text[]) AND ${stationAccepts(db`${st.id}::int`)}
                  ORDER BY j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
      RETURNING id::int AS id, commessa, modello, phase, seriale, componente, versione
    `;
  }
  // Modello e linea della commessa dalla tabella SPMA, cercati ora (l'import può essere arrivato dopo l'ordine)
  // Senza commessa non c'è niente da cercare in SPMA; il modello mandato da iKnow ha la precedenza
  if (!job) return c.json({ job: null });
  const info = job.commessa ? await spmaInfo(job.commessa as string) : { modello: null, linea: null };
  return c.json({ job: { ...job, modello: (job.modello as string | null) ?? info.modello, linea: info.linea } });
});

async function ownJob(jobId: number, stationId: number) {
  const [job] = await db`SELECT id, status, station_id FROM photo_jobs WHERE id = ${jobId}`;
  if (!job) throw new HTTPException(404, { message: 'Ordine non trovato' });
  if (job.station_id !== stationId || job.status !== 'claimed') {
    throw new HTTPException(409, { message: 'Ordine non assegnato a questa stazione (annullato o scaduto)' });
  }
  return job;
}

// Foto grezza nel body (image/jpeg). Il server calcola l'hash: la stazione lo confronta col suo.
qualityControlStationDeviceRoutes.put('/jobs/:id/photos/:camera', async (c) => {
  const st = c.get('station');
  const id = idParam(c.req.param('id'));
  const camera = c.req.param('camera');
  if (!CAMERA_RE.test(camera)) throw new HTTPException(400, { message: 'Nome camera non valido' });
  const declared = Number(c.req.header('Content-Length') ?? 0);
  if (declared > MAX_PHOTO_BYTES) throw new HTTPException(413, { message: 'Foto troppo grande' });
  await ownJob(id, st.id);

  const buf = Buffer.from(await c.req.arrayBuffer());
  if (buf.length > MAX_PHOTO_BYTES) throw new HTTPException(413, { message: 'Foto troppo grande' });
  if (!isJpeg(buf)) throw new HTTPException(400, { message: 'Il file non è un JPEG valido' });

  const dir = join(UPLOAD_DIR, String(id));
  await mkdir(dir, { recursive: true });
  const filename = `${camera}.jpg`;
  const tmp = join(dir, `${filename}.tmp`);
  await writeFile(tmp, buf);
  await rename(tmp, join(dir, filename));
  const sha = sha256Hex(buf);
  await db`
    INSERT INTO photo_job_files (job_id, camera, filename, bytes, sha256)
    VALUES (${id}, ${camera}, ${filename}, ${buf.length}, ${sha})
    ON CONFLICT (job_id, camera) DO UPDATE SET filename = EXCLUDED.filename, bytes = EXCLUDED.bytes,
      sha256 = EXCLUDED.sha256, created_at = now()
  `;
  return c.json({ ok: true, bytes: buf.length, sha256: sha });
});

const Complete = z.object({
  status: z.enum(['ok', 'partial', 'failed']),
  photos: z.array(z.object({ camera: z.string().regex(CAMERA_RE), sha256: z.string().length(64) })).max(32),
  errors: z.array(z.object({ camera: z.string().max(40), error: z.string().max(300) })).max(32).default([]),
});

// Chiude l'ordine: ogni foto dichiarata deve essere arrivata intera (stesso hash). Altrimenti 409
// con l'elenco di quelle da ricaricare: l'ordine resta aperto.
qualityControlStationDeviceRoutes.post('/jobs/:id/complete', async (c) => {
  const st = c.get('station');
  const id = idParam(c.req.param('id'));
  await ownJob(id, st.id);
  const body = await parseBody(c, Complete);

  const stored = await db`SELECT camera, sha256 FROM photo_job_files WHERE job_id = ${id}`;
  const have = new Map<string, string>(stored.map(r => [r.camera as string, (r.sha256 as string).trim()]));
  const missing = body.photos.filter(p => have.get(p.camera) !== p.sha256).map(p => p.camera);
  if (missing.length) {
    return c.json({ message: 'Foto mancanti o incomplete: ricaricarle', missing }, 409);
  }
  const ok = body.status !== 'failed' && body.photos.length > 0;
  await db`
    UPDATE photo_jobs
    SET status = ${ok ? 'captured' : 'failed'}, capture_status = ${body.status},
        capture_errors = ${db.json(body.errors)},
        error = ${ok ? null : (body.errors[0]?.error ?? 'Nessuna foto acquisita')},
        finished_at = now(), updated_at = now()
    WHERE id = ${id}
  `;
  // Mai far fallire la chiusura per colpa dell'IA: le foto sono già arrivate; al peggio l'ordine si manda a mano.
  if (ok) await accodaAutomatico(id, st.id).catch(e => logger.error({ err: e, jobId: id }, '[qcs-ia] accodamento automatico fallito'));
  return c.json({ ok: true, status: ok ? 'captured' : 'failed' });
});

// La stazione non può nemmeno provare (es. nessuna camera): ordine fallito con il motivo.
qualityControlStationDeviceRoutes.post('/jobs/:id/fail', async (c) => {
  const st = c.get('station');
  const id = idParam(c.req.param('id'));
  await ownJob(id, st.id);
  const { error } = await parseBody(c, z.object({ error: z.string().trim().min(1).max(300) }));
  await db`UPDATE photo_jobs SET status = 'failed', error = ${error}, finished_at = now(), updated_at = now() WHERE id = ${id}`;
  return c.json({ ok: true });
});
