import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { requireModule, requireModuleAny, requireManage, type Env, type AuthUser } from '../../lib/auth.js';
import { parseBody } from '../../lib/validate.js';
import { auditLog } from '../../lib/audit.js';
import { todayRome } from '../../lib/date.js';
import { hrAnalyticsRoutes } from './analytics.js';
import { hrDocumentRoutes } from './documents.js';
import { hrOstiRoutes } from './osti.js';
import { hrContractRoutes, allineaUltimoContratto, creaContrattoDaScheda, decidiRiallineo } from './contracts.js';
import { hrVestiarioRoutes } from './vestiario-routes.js';
import { applyEmployeeUpdate, cessaScaduti, schedaRiattivaCessato } from './employee-update.js';
import { ricostruisciEventi } from './ricostruzione-eventi.js';
import { runOstiSync, isOstiSyncRunning } from './osti-sync.js';
import { logger } from '../../lib/logger.js';

export const hrRoutes = new Hono<Env>();
hrRoutes.route('/analytics', hrAnalyticsRoutes);
hrRoutes.route('/documents', hrDocumentRoutes);
hrRoutes.route('/osti', hrOstiRoutes);
hrRoutes.route('/contracts', hrContractRoutes);
hrRoutes.route('/vestiario', hrVestiarioRoutes);

// «Esegui ora»: lo stesso giro orario dello scheduler (sync automatica con Osti, poi cessazione di chi ha la data
// trascorsa), lanciato a mano da HR senza aspettare il minuto 50/55. Sola lettura su Osti.
// Crea gli eventi che mancano nello storico (contratti, date della scheda, malattie/infortuni approvati).
// Senza ?esegui=1 è solo una simulazione: conta e non scrive. Solo aggiunte, mai cancellazioni.
hrRoutes.post('/events/ricostruisci', requireManage('hr'), async (c) => {
  const user = c.get('user');
  const esegui = c.req.query('esegui') === '1';
  const esito = await ricostruisciEventi(esegui);
  if (esegui) {
    await auditLog({ userId: user.id, username: user.username, action: 'hr.eventi.ricostruisci', entity: 'hr_employee_event', details: { totale: esito.totale, per_tipo: esito.per_tipo } });
  }
  return c.json(esito);
});

hrRoutes.post('/osti/sync-ora', requireManage('hr'), async (c) => {
  const user = c.get('user');
  if (isOstiSyncRunning()) throw new HTTPException(409, { message: 'Sync Osti già in corso: riprova tra qualche minuto' });
  let r;
  try {
    r = await runOstiSync();
  } catch (err) {
    if (err instanceof HTTPException) throw err;   // Osti non configurato (503)
    logger.error(`[hr] sync Osti manuale fallita: ${err instanceof Error ? err.message : err}`);
    throw new HTTPException(502, { message: 'Sync con Osti non riuscita (database non raggiungibile, in timeout o risposta non riconosciuta)' });
  }
  const cessati = await cessaScaduti();
  await auditLog({ userId: user.id, username: user.username, action: 'hr.osti.sync_ora', entity: 'hr_employee', details: { ...r, cessati } });
  return c.json({ ...r, cessati, detail: `${r.detail}; ${cessati} passati a cessato` });
});

// Eventi il cui inizio/fine deve riflettersi sullo stato del dipendente — altrimenti
// un evento "in corso" (senza end_date passata) resta invisibile ai filtri per stato
// finché qualcuno non lo aggiorna a mano dalla scheda dipendente.
const EVENT_TYPE_TO_STATO: Record<string, string> = {
  malattia: 'malattia',
  maternita_paternita: 'maternita_paternita',
};

// Chi non ha la gestione HR vede solo sé stesso e il proprio team (ricorsivo).
async function assertCanSee(user: AuthUser, employeeId: number): Promise<void> {
  if (hasHrManage(user)) return;
  if (!(await teamEmployeeIds(user)).includes(employeeId)) {
    throw new HTTPException(403, { message: 'Puoi vedere solo il tuo team' });
  }
}

// Campi che il capo non vede: restano di HR.
const SENSITIVE_FIELDS = ['codice_fiscale', 'nazionalita', 'tipo_nazionalita', 'note_hr', 'l68', 'import_warning'];
function stripSensitive<T extends Record<string, unknown>>(row: T): T {
  const copy: Record<string, unknown> = { ...row };
  for (const f of SENSITIVE_FIELDS) delete copy[f];
  return copy as T;
}

function hasHrManage(user: AuthUser): boolean {
  if (user.role === 'admin') return true;
  return user.permissions.some(p => p.module_key === 'hr' && p.can_manage);
}

function hasSalaryView(user: AuthUser, manage = false): boolean {
  if (user.role === 'admin') return true;
  const perm = user.permissions.find(p => p.module_key === 'hr_salary');
  return manage ? !!perm?.can_manage : !!(perm?.can_view || perm?.can_manage);
}

// ─── Richieste ferie/permessi ─────────────────────────────────────────────────
// Il capo richiede per sé o per chiunque sia sotto di lui (anche indirettamente);
// HR (gestione) vede tutto e decide. Ogni richiesta resta "in_attesa" finché HR non decide.

// Dipendente collegato all'utente + tutti i suoi subordinati (ricorsivo su capo_id).
async function teamEmployeeIds(user: AuthUser): Promise<number[]> {
  const rows = await db<{ id: number }[]>`
    WITH RECURSIVE team AS (
      SELECT id FROM hr_employee WHERE user_id = ${user.id}
      UNION
      SELECT e.id FROM hr_employee e JOIN team t ON e.capo_id = t.id
    )
    SELECT id FROM team
  `;
  return rows.map(r => r.id);
}

const requestSelect = db`
  SELECT r.id, r.employee_id, e.nome || ' ' || e.cognome AS employee_name,
         r.tipo, to_char(r.data_inizio, 'YYYY-MM-DD') AS data_inizio,
         to_char(r.data_fine, 'YYYY-MM-DD') AS data_fine, r.motivo, r.stato,
         ru.display_name AS requested_by_name, r.requested_by_user_id,
         du.display_name AS decided_by_name, r.decided_at, r.decision_note, r.created_at
  FROM hr_request r
  JOIN hr_employee e ON e.id = r.employee_id
  JOIN users ru ON ru.id = r.requested_by_user_id
  LEFT JOIN users du ON du.id = r.decided_by_user_id
`;

// Richieste da decidere (ferie/assenze + modifiche scheda): numero mostrato nella sidebar di HR.
hrRoutes.get('/requests-pending-count', requireManage('hr'), async (c) => {
  const [row] = await db<{ n: number }[]>`
    SELECT ((SELECT COUNT(*) FROM hr_request WHERE stato = 'in_attesa')
          + (SELECT COUNT(*) FROM hr_change_request WHERE stato = 'in_attesa'))::int AS n
  `;
  return c.json({ count: row?.n ?? 0 });
});

hrRoutes.get('/requests', requireModuleAny('hr', 'hr_team'), async (c) => {
  const user = c.get('user');
  if (hasHrManage(user)) {
    return c.json(await db`${requestSelect} ORDER BY (r.stato = 'in_attesa') DESC, r.created_at DESC LIMIT 500`);
  }
  const ids = await teamEmployeeIds(user);
  return c.json(await db`
    ${requestSelect}
    WHERE r.requested_by_user_id = ${user.id} ${ids.length ? db`OR r.employee_id IN ${db(ids)}` : db``}
    ORDER BY (r.stato = 'in_attesa') DESC, r.created_at DESC LIMIT 500
  `);
});

// Persone per cui l'utente può fare una richiesta (HR: tutti gli attivi).
hrRoutes.get('/requests/employees', requireModuleAny('hr', 'hr_team'), async (c) => {
  const user = c.get('user');
  if (hasHrManage(user)) {
    return c.json(await db`
      SELECT id, nome || ' ' || cognome AS name FROM hr_employee WHERE stato <> 'cessato' ORDER BY cognome, nome
    `);
  }
  const ids = await teamEmployeeIds(user);
  if (!ids.length) return c.json([]);
  return c.json(await db`
    SELECT id, nome || ' ' || cognome AS name FROM hr_employee
    WHERE id IN ${db(ids)} AND stato <> 'cessato' ORDER BY cognome, nome
  `);
});

const requestSchema = z.object({
  employee_id: z.number().int(),
  tipo:        z.enum(['ferie', 'permesso', 'malattia', 'infortunio']),
  data_inizio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  data_fine:   z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  motivo:      z.string().max(1000).optional().nullable(),
}).refine(b => b.data_fine >= b.data_inizio, { message: 'La data fine precede la data inizio' });

hrRoutes.post('/requests', requireModuleAny('hr', 'hr_team'), async (c) => {
  const user = c.get('user');
  const body = await parseBody(c, requestSchema);

  if (!hasHrManage(user) && !(await teamEmployeeIds(user)).includes(body.employee_id)) {
    throw new HTTPException(403, { message: 'Puoi fare richieste solo per te e per il tuo team' });
  }
  const [emp] = await db`SELECT id FROM hr_employee WHERE id = ${body.employee_id} AND stato <> 'cessato'`;
  if (!emp) throw new HTTPException(404, { message: 'Dipendente non trovato' });

  const [row] = await db`
    INSERT INTO hr_request ${db({ ...body, motivo: body.motivo || null, requested_by_user_id: user.id })}
    RETURNING id
  `;
  await auditLog({ userId: user.id, username: user.username, action: 'hr.request.create', entity: 'hr_request', entityId: row.id, details: { employee_id: body.employee_id, tipo: body.tipo } });
  return c.json(row, 201);
});

const decisionSchema = z.object({
  stato: z.enum(['approvata', 'rifiutata']),
  decision_note: z.string().max(1000).optional().nullable(),
});

hrRoutes.post('/requests/:id/decide', requireModuleAny('hr', 'hr_team'), async (c) => {
  const user = c.get('user');
  if (!hasHrManage(user)) throw new HTTPException(403, { message: 'Solo HR può approvare o rifiutare' });
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const body = await parseBody(c, decisionSchema);

  const row = await db.begin(async (tx) => {
    const [r] = await tx`
      UPDATE hr_request SET stato = ${body.stato}, decision_note = ${body.decision_note || null},
             decided_by_user_id = ${user.id}, decided_at = now()
      WHERE id = ${id} AND stato = 'in_attesa'
      RETURNING id, employee_id, tipo, data_inizio, data_fine, motivo
    `;
    // Malattia e infortunio approvati entrano nella timeline (e la malattia in corso aggiorna lo stato).
    if (r && body.stato === 'approvata' && (r.tipo === 'malattia' || r.tipo === 'infortunio')) {
      await tx`
        INSERT INTO hr_employee_event ${tx({
          employee_id: r.employee_id, event_type: r.tipo, event_date: r.data_inizio, end_date: r.data_fine,
          note: r.motivo, created_by_user_id: user.id, created_by_name: user.display_name,
        })}
      `;
      const today = todayRome();
      const fine = new Date(r.data_fine).toISOString().slice(0, 10);
      if (r.tipo === 'malattia' && fine >= today) {
        await tx`UPDATE hr_employee SET stato = 'malattia' WHERE id = ${r.employee_id} AND stato <> 'cessato'`;
      }
    }
    return r;
  });
  if (!row) throw new HTTPException(409, { message: 'Richiesta non trovata o già decisa' });
  await auditLog({ userId: user.id, username: user.username, action: `hr.request.${body.stato}`, entity: 'hr_request', entityId: id });
  return c.json(row);
});

// Annulla una richiesta ancora in attesa (chi l'ha fatta, o HR).
hrRoutes.post('/requests/:id/cancel', requireModuleAny('hr', 'hr_team'), async (c) => {
  const user = c.get('user');
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const manage = hasHrManage(user);
  const [row] = await db`
    UPDATE hr_request SET stato = 'annullata'
    WHERE id = ${id} AND stato = 'in_attesa' AND (${manage} OR requested_by_user_id = ${user.id})
    RETURNING id
  `;
  if (!row) throw new HTTPException(409, { message: 'Richiesta non trovata, già decisa o non tua' });
  await auditLog({ userId: user.id, username: user.username, action: 'hr.request.cancel', entity: 'hr_request', entityId: id });
  return c.json(row);
});

// ─── Proposte di modifica scheda ──────────────────────────────────────────────
// Il capo propone, HR approva o rifiuta ogni campo separatamente. Solo questi campi
// sono proponibili: tutto il resto (livello, contratto, capo, stato, plant…) è di HR.
const PROPOSABLE_FIELDS = [
  'mansione', 'qualifica', 'reparto_id', 'gruppo_orario',
  'telefono', 'email', 'indirizzo', 'citta', 'provincia', 'cap',
  'note',
] as const;

const changeRequestSchema = z.object({
  employee_id: z.number().int(),
  motivo:      z.string().max(1000).optional().nullable(),
  changes:     z.record(z.string(), z.union([z.string().max(2000), z.number().int(), z.null()])),
});

hrRoutes.post('/change-requests', requireModuleAny('hr', 'hr_team'), async (c) => {
  const user = c.get('user');
  const body = await parseBody(c, changeRequestSchema);

  if (!hasHrManage(user) && !(await teamEmployeeIds(user)).includes(body.employee_id)) {
    throw new HTTPException(403, { message: 'Puoi proporre modifiche solo per te e per il tuo team' });
  }
  const [emp] = await db`SELECT * FROM hr_employee WHERE id = ${body.employee_id}`;
  if (!emp) throw new HTTPException(404, { message: 'Dipendente non trovato' });

  const allowed = new Set<string>(PROPOSABLE_FIELDS);
  const items: { campo: string; valore_attuale: string | null; valore_proposto: string | null; label_attuale: string | null; label_proposto: string | null }[] = [];
  const deptIds = new Set<number>();
  for (const [campo, raw] of Object.entries(body.changes)) {
    if (!allowed.has(campo)) throw new HTTPException(400, { message: `Campo non modificabile dal capo: ${campo}` });
    const value = raw === '' ? null : raw;
    const parsed = employeePatchSchema.safeParse({ [campo]: value });
    if (!parsed.success) throw new HTTPException(400, { message: `Valore non valido per ${campo}` });
    const proposto = value === null ? null : String(value);
    const attuale = emp[campo] == null ? null : String(emp[campo]);
    if (proposto === attuale) continue;
    if (campo === 'reparto_id') { if (value !== null) deptIds.add(Number(value)); if (emp.reparto_id != null) deptIds.add(emp.reparto_id); }
    items.push({ campo, valore_attuale: attuale, valore_proposto: proposto, label_attuale: attuale, label_proposto: proposto });
  }
  if (!items.length) throw new HTTPException(400, { message: 'Nessuna modifica rispetto ai dati attuali' });

  if (deptIds.size) {
    const names = new Map((await db`SELECT id, name FROM hr_department WHERE id = ANY(${[...deptIds]})`).map((d: any) => [String(d.id), d.name as string]));
    for (const it of items.filter(i => i.campo === 'reparto_id')) {
      if (it.valore_proposto && !names.has(it.valore_proposto)) throw new HTTPException(400, { message: 'Reparto non valido' });
      it.label_attuale = it.valore_attuale ? names.get(it.valore_attuale) ?? it.valore_attuale : null;
      it.label_proposto = it.valore_proposto ? names.get(it.valore_proposto) ?? it.valore_proposto : null;
    }
  }

  const id = await db.begin(async (tx) => {
    const [r] = await tx`
      INSERT INTO hr_change_request ${tx({ employee_id: body.employee_id, requested_by_user_id: user.id, motivo: body.motivo || null })}
      RETURNING id
    `;
    for (const it of items) await tx`INSERT INTO hr_change_request_item ${tx({ request_id: r.id, ...it })}`;
    return r.id as number;
  });
  await auditLog({ userId: user.id, username: user.username, action: 'hr.change_request.create', entity: 'hr_change_request', entityId: id, details: { employee_id: body.employee_id, campi: items.map(i => i.campo) } });
  return c.json({ id }, 201);
});

hrRoutes.get('/change-requests', requireModuleAny('hr', 'hr_team'), async (c) => {
  const user = c.get('user');
  const manage = hasHrManage(user);
  const ids = manage ? null : await teamEmployeeIds(user);
  const scope = manage ? db`` : db`WHERE r.requested_by_user_id = ${user.id} ${ids?.length ? db`OR r.employee_id IN ${db(ids)}` : db``}`;

  const rows = await db`
    SELECT r.id, r.employee_id, e.nome || ' ' || e.cognome AS employee_name, r.motivo, r.stato,
           ru.display_name AS requested_by_name, r.requested_by_user_id,
           du.display_name AS decided_by_name, r.decided_at, r.decision_note, r.created_at,
           CASE WHEN r.stato = 'in_attesa' THEN to_jsonb(e) END AS emp,
           (SELECT json_agg(json_build_object('id', i.id, 'campo', i.campo, 'valore_attuale', i.valore_attuale,
                    'valore_proposto', i.valore_proposto, 'label_attuale', i.label_attuale,
                    'label_proposto', i.label_proposto, 'stato', i.stato) ORDER BY i.id)
            FROM hr_change_request_item i WHERE i.request_id = r.id) AS items
    FROM hr_change_request r
    JOIN hr_employee e ON e.id = r.employee_id
    JOIN users ru ON ru.id = r.requested_by_user_id
    LEFT JOIN users du ON du.id = r.decided_by_user_id
    ${scope}
    ORDER BY (r.stato = 'in_attesa') DESC, r.created_at DESC LIMIT 300
  `;
  // "stale": il valore in scheda è cambiato dopo la proposta.
  return c.json(rows.map((r: any) => {
    const { emp, ...rest } = r;
    return {
      ...rest,
      items: (r.items ?? []).map((i: any) => ({
        ...i,
        stale: !!emp && (emp[i.campo] == null ? null : String(emp[i.campo])) !== i.valore_attuale,
      })),
    };
  }));
});

const changeDecisionSchema = z.object({
  items: z.array(z.object({ id: z.number().int(), approva: z.boolean() })).min(1),
  decision_note: z.string().max(1000).optional().nullable(),
});

hrRoutes.post('/change-requests/:id/decide', requireModuleAny('hr', 'hr_team'), async (c) => {
  const user = c.get('user');
  if (!hasHrManage(user)) throw new HTTPException(403, { message: 'Solo HR può approvare o rifiutare' });
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const body = await parseBody(c, changeDecisionSchema);

  await db.begin(async (tx) => {
    const [req] = await tx`SELECT id, employee_id FROM hr_change_request WHERE id = ${id} AND stato = 'in_attesa' FOR UPDATE`;
    if (!req) throw new HTTPException(409, { message: 'Richiesta non trovata o già decisa' });
    const pending = await tx`SELECT id, campo, valore_proposto FROM hr_change_request_item WHERE request_id = ${id}`;
    const decisions = new Map(body.items.map(i => [i.id, i.approva]));
    if (pending.length !== decisions.size || pending.some((p: any) => !decisions.has(p.id))) {
      throw new HTTPException(400, { message: 'Serve una decisione per ogni campo' });
    }

    const updates: Record<string, any> = {};
    for (const it of pending) {
      const approva = decisions.get(it.id)!;
      await tx`UPDATE hr_change_request_item SET stato = ${approva ? 'approvato' : 'rifiutato'} WHERE id = ${it.id}`;
      if (!approva) continue;
      const value = it.valore_proposto;
      updates[it.campo] = it.campo === 'reparto_id' ? (value == null ? null : Number(value)) : value;
    }

    if (Object.keys(updates).length) {
      const parsed = employeePatchSchema.safeParse(updates);
      if (!parsed.success) throw new HTTPException(400, { message: 'Uno dei valori proposti non è più valido' });
      const [existing] = await tx`SELECT * FROM hr_employee WHERE id = ${req.employee_id}`;
      // Stessa scrittura e stessi eventi della modifica diretta (employee-update.ts), nella stessa transazione
      await applyEmployeeUpdate(req.employee_id, existing, updates, { silent: false, actor: user, tx: tx as unknown as typeof db });
    }
    await tx`
      UPDATE hr_change_request SET stato = 'decisa', decision_note = ${body.decision_note || null},
             decided_by_user_id = ${user.id}, decided_at = now()
      WHERE id = ${id}
    `;
  });
  await auditLog({ userId: user.id, username: user.username, action: 'hr.change_request.decide', entity: 'hr_change_request', entityId: id, details: { items: body.items } });
  return c.json({ ok: true });
});

hrRoutes.post('/change-requests/:id/cancel', requireModuleAny('hr', 'hr_team'), async (c) => {
  const user = c.get('user');
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const manage = hasHrManage(user);
  const [row] = await db`
    UPDATE hr_change_request SET stato = 'annullata'
    WHERE id = ${id} AND stato = 'in_attesa' AND (${manage} OR requested_by_user_id = ${user.id})
    RETURNING id
  `;
  if (!row) throw new HTTPException(409, { message: 'Richiesta non trovata, già decisa o non tua' });
  await auditLog({ userId: user.id, username: user.username, action: 'hr.change_request.cancel', entity: 'hr_change_request', entityId: id });
  return c.json(row);
});

// ─── Cataloghi (reparto, plant, società contratto) — stessa forma per tutti ───

function mountCatalog(table: 'hr_department' | 'hr_plant' | 'hr_contract_company', label: string) {
  hrRoutes.get(`/${label}`, requireModuleAny('hr', 'hr_team'), async (c) => {
    const rows = await db`SELECT id, name, is_active FROM ${db(table)} ORDER BY name`;
    return c.json(rows);
  });

  hrRoutes.post(`/${label}`, requireManage('hr'), async (c) => {
    const body = await parseBody(c, z.object({ name: z.string().min(1).max(150) }));
    try {
      const [row] = await db`
        INSERT INTO ${db(table)} (name) VALUES (${body.name.trim()})
        RETURNING id, name, is_active
      `;
      return c.json(row, 201);
    } catch (err: any) {
      if (err?.code === '23505') throw new HTTPException(409, { message: `Esiste già una voce chiamata "${body.name.trim()}"` });
      throw err;
    }
  });

  hrRoutes.patch(`/${label}/:id`, requireManage('hr'), async (c) => {
    const id = parseInt(c.req.param('id') ?? '', 10);
    if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
    const body = await parseBody(c, z.object({
      name: z.string().min(1).max(150).optional(),
      is_active: z.boolean().optional(),
    }));
    if (!Object.keys(body).length) throw new HTTPException(400, { message: 'Nessun campo da aggiornare' });
    const [row] = await db`
      UPDATE ${db(table)} SET ${db(body)} WHERE id = ${id}
      RETURNING id, name, is_active
    `;
    if (!row) throw new HTTPException(404, { message: 'Voce non trovata' });
    return c.json(row);
  });
}

mountCatalog('hr_department', 'departments');
mountCatalog('hr_plant', 'plants');
mountCatalog('hr_contract_company', 'contract-companies');

// ─── Etichette (pallino colorato) — catalogo colore + significato ────────────

hrRoutes.get('/tags', requireModuleAny('hr', 'hr_team'), async (c) => {
  const rows = await db`SELECT id, name, color, description, sort_order, is_active FROM hr_employee_tag ORDER BY sort_order, name`;
  return c.json(rows);
});

const tagFieldsSchema = z.object({
  name:        z.string().min(1).max(60),
  color:       z.string().min(1).max(20),
  description: z.string().max(255).optional().nullable(),
  sort_order:  z.number().int().optional(),
  is_active:   z.boolean().optional(),
});

hrRoutes.post('/tags', requireManage('hr'), async (c) => {
  const body = await parseBody(c, tagFieldsSchema);
  const [row] = await db`
    INSERT INTO hr_employee_tag ${db(body)}
    RETURNING id, name, color, description, sort_order, is_active
  `;
  return c.json(row, 201);
});

hrRoutes.patch('/tags/:id', requireManage('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const body = await parseBody(c, tagFieldsSchema.partial());
  if (!Object.keys(body).length) throw new HTTPException(400, { message: 'Nessun campo da aggiornare' });
  const [row] = await db`
    UPDATE hr_employee_tag SET ${db(body)} WHERE id = ${id}
    RETURNING id, name, color, description, sort_order, is_active
  `;
  if (!row) throw new HTTPException(404, { message: 'Etichetta non trovata' });
  return c.json(row);
});

// Eliminare un'etichetta la toglie anche ai dipendenti che la avevano (restano senza etichetta)
hrRoutes.delete('/tags/:id', requireManage('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const user = c.get('user');
  const removed = await db.begin(async (sql) => {
    const tx = sql as unknown as typeof db;
    const cleared = await tx`UPDATE hr_employee SET tag_id = NULL WHERE tag_id = ${id} RETURNING id`;
    const [row] = await tx`DELETE FROM hr_employee_tag WHERE id = ${id} RETURNING id, name`;
    if (!row) throw new HTTPException(404, { message: 'Etichetta non trovata' });
    return { name: row.name, employees: cleared.length };
  });
  await auditLog({ userId: user.id, username: user.username, action: 'hr.tag.delete', entity: 'hr_employee_tag', entityId: id, details: removed });
  return c.json({ ok: true, employees: removed.employees });
});

// ─── Scadenze — regole di avviso su data_cessazione ──────────────────────────
// Ogni regola filtra i dipendenti per società contratto e/o in_prova (NULL su un
// filtro = qualsiasi) e dice quanti giorni prima della data_cessazione avvisare.
// Vince la prima regola attiva che corrisponde, in ordine di sort_order.

hrRoutes.get('/deadline-rules', requireModuleAny('hr', 'hr_team'), async (c) => {
  const rows = await db`
    SELECT r.id, r.label, r.contract_company_ids,
           (SELECT string_agg(cc.name, ', ' ORDER BY cc.name) FROM hr_contract_company cc WHERE cc.id = ANY(r.contract_company_ids)) AS contract_company_names,
           r.in_prova, r.giorni_avviso, r.sort_order, r.is_active
    FROM hr_deadline_rule r
    ORDER BY r.sort_order, r.id
  `;
  return c.json(rows);
});

const deadlineRuleFieldsSchema = z.object({
  label:                 z.string().max(150).optional().nullable(),
  contract_company_ids:  z.array(z.number().int().positive()).max(50).optional(),
  in_prova:              z.boolean().optional().nullable(),
  giorni_avviso:         z.number().int().min(0).max(3650),
  sort_order:            z.number().int().optional(),
  is_active:             z.boolean().optional(),
});

hrRoutes.post('/deadline-rules', requireManage('hr'), async (c) => {
  const body = await parseBody(c, deadlineRuleFieldsSchema);
  const [row] = await db`
    INSERT INTO hr_deadline_rule ${db(body)}
    RETURNING id, label, contract_company_ids, in_prova, giorni_avviso, sort_order, is_active
  `;
  return c.json(row, 201);
});

hrRoutes.patch('/deadline-rules/:id', requireManage('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const body = await parseBody(c, deadlineRuleFieldsSchema.partial());
  if (!Object.keys(body).length) throw new HTTPException(400, { message: 'Nessun campo da aggiornare' });
  const [row] = await db`
    UPDATE hr_deadline_rule SET ${db(body)} WHERE id = ${id}
    RETURNING id, label, contract_company_ids, in_prova, giorni_avviso, sort_order, is_active
  `;
  if (!row) throw new HTTPException(404, { message: 'Regola non trovata' });
  return c.json(row);
});

hrRoutes.delete('/deadline-rules/:id', requireManage('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const [row] = await db`DELETE FROM hr_deadline_rule WHERE id = ${id} RETURNING id`;
  if (!row) throw new HTTPException(404, { message: 'Regola non trovata' });
  return c.json({ ok: true });
});

// Presa in carico: "preso in carico", con chi e quando. Vale solo per la
// data_cessazione a cui era riferito (vedi migrate-hr-deadline-acks.sql).
hrRoutes.get('/deadline-acks', requireModuleAny('hr', 'hr_team'), async (c) => {
  // Le "prese in carico" sono un flusso HR: il capo non le vede.
  if (!hasHrManage(c.get('user'))) return c.json([]);
  const rows = await db`
    SELECT employee_id, to_char(data_cessazione, 'YYYY-MM-DD') AS data_cessazione,
           status, user_name, acted_at
    FROM hr_deadline_ack
  `;
  return c.json(rows);
});

const deadlineAckSchema = z.object({
  status: z.enum(['preso_in_carico']).nullable(),   // null = rimuovi la marcatura
});

hrRoutes.put('/deadline-acks/:employeeId', requireManage('hr'), async (c) => {
  const employeeId = parseInt(c.req.param('employeeId') ?? '', 10);
  if (isNaN(employeeId)) throw new HTTPException(400, { message: 'ID non valido' });
  const { status } = await parseBody(c, deadlineAckSchema);
  const user = c.get('user');

  if (status === null) {
    await db`DELETE FROM hr_deadline_ack WHERE employee_id = ${employeeId}`;
    return c.json({ ok: true });
  }
  const [emp] = await db<{ data_cessazione: string | null }[]>`
    SELECT to_char(data_cessazione, 'YYYY-MM-DD') AS data_cessazione FROM hr_employee WHERE id = ${employeeId}
  `;
  if (!emp) throw new HTTPException(404, { message: 'Dipendente non trovato' });
  if (!emp.data_cessazione) throw new HTTPException(400, { message: 'Il dipendente non ha una data di cessazione' });

  const [row] = await db`
    INSERT INTO hr_deadline_ack (employee_id, data_cessazione, status, user_id, user_name, acted_at)
    VALUES (${employeeId}, ${emp.data_cessazione}, ${status}, ${user.id}, ${user.display_name}, now())
    ON CONFLICT (employee_id) DO UPDATE SET
      data_cessazione = EXCLUDED.data_cessazione, status = EXCLUDED.status,
      user_id = EXCLUDED.user_id, user_name = EXCLUDED.user_name, acted_at = now()
    RETURNING employee_id, to_char(data_cessazione, 'YYYY-MM-DD') AS data_cessazione, status, user_name, acted_at
  `;
  return c.json(row);
});

// Scadenze in avviso o scadute non ancora prese in carico — numero mostrato nella
// sidebar. Stessa logica della pagina: vince la prima regola attiva che corrisponde;
// una scadenza già passata conta anche senza regola.
hrRoutes.get('/deadline-pending-count', requireModuleAny('hr', 'hr_team'), async (c) => {
  // Il contatore della sidebar è il lavoro di HR (scadenze non prese in carico).
  if (!hasHrManage(c.get('user'))) return c.json({ count: 0 });
  const [row] = await db<{ n: number }[]>`
    SELECT COUNT(*)::int AS n
    FROM hr_employee e
    LEFT JOIN LATERAL (
      SELECT r.giorni_avviso FROM hr_deadline_rule r
      WHERE r.is_active
        AND (cardinality(r.contract_company_ids) = 0 OR e.contract_company_id = ANY(r.contract_company_ids))
        AND (r.in_prova IS NULL OR r.in_prova = e.in_prova)
      ORDER BY r.sort_order, r.id
      LIMIT 1
    ) rule ON true
    LEFT JOIN hr_deadline_ack a ON a.employee_id = e.id AND a.data_cessazione = e.data_cessazione
    WHERE e.stato <> 'cessato' AND e.data_cessazione IS NOT NULL
      AND a.employee_id IS NULL
      AND (e.data_cessazione < CURRENT_DATE
           OR (rule.giorni_avviso IS NOT NULL AND e.data_cessazione - CURRENT_DATE <= rule.giorni_avviso))
  `;
  return c.json({ count: row?.n ?? 0 });
});

// ─── Dipendenti — lista + ficha ───────────────────────────────────────────────

const employeeSelect = db`
  SELECT
    e.id, e.matricola, e.nome, e.cognome, e.sesso, e.data_nascita, e.codice_fiscale,
    e.nazionalita, e.email, e.telefono, e.indirizzo, e.citta, e.provincia, e.cap, e.gruppo_orario,
    e.nome_osti, e.nome_teamsystem,
    e.badge, e.transponder, e.terminale, e.qualifica, e.indeterminato, e.indeterminato_data, e.part_time,
    e.luogo_nascita, e.domicilio_indirizzo, e.domicilio_citta, e.domicilio_provincia, e.domicilio_cap,
    e.titolo_studio, e.stato_civile, e.note_hr, e.tipo_nazionalita,
    e.l68, e.mansione, e.livello, e.categoria, e.tipo_contratto, e.funzione_aziendale,
    e.reparto_id, d.name AS reparto_name,
    e.plant_id, e.plant_ids,
    (SELECT string_agg(pl.name, ', ' ORDER BY pl.name) FROM hr_plant pl WHERE pl.id = ANY(e.plant_ids)) AS plant_name,
    e.contract_company_id, cc.name AS contract_company_name,
    e.capo_id, (capo.nome || ' ' || capo.cognome) AS capo_nome, (mg.nome || ' ' || mg.cognome) AS manager_nome,
    e.user_id, u.username AS account_username, e.data_assunzione, e.data_cessazione, e.data_cessazione_bloccata, e.stato, e.note,
    -- Inizio del contratto attuale (l'ultimo per data di inizio, come negli allineamenti); senza contratti = data assunzione
    COALESCE((SELECT k.data_inizio FROM hr_employee_contract k WHERE k.employee_id = e.id ORDER BY k.data_inizio DESC, k.id DESC LIMIT 1), e.data_assunzione) AS data_inizio_contratto,
    e.tag_id, tg.name AS tag_name, tg.color AS tag_color,
    e.in_prova, e.import_warning,
    (SELECT EXTRACT(EPOCH FROM ph.updated_at)::bigint FROM hr_employee_photo ph WHERE ph.employee_id = e.id) AS photo_version,
    e.created_at, e.updated_at,
    -- Età e anzianità a oggi, ferme alla cessazione se già passata: una fine contratto futura non conta
    -- (LEAST ignora i NULL: senza cessazione = oggi)
    ROUND(EXTRACT(EPOCH FROM AGE(LEAST(e.data_cessazione, CURRENT_DATE), e.data_assunzione)) / (365.25*86400))::int AS anzianita_anni,
    CASE WHEN e.data_nascita IS NOT NULL
      THEN EXTRACT(YEAR FROM AGE(LEAST(e.data_cessazione, CURRENT_DATE), e.data_nascita))::int
      ELSE NULL END AS eta,
    (SELECT COUNT(*)::int FROM hr_employee r WHERE r.capo_id = e.id AND r.stato != 'cessato') AS n_riporti,
    gc.giorni_totale, gc.giorni_interinale, gc.giorni_str, gc.giorni_esterni
  FROM hr_employee e
  -- Giorni di calendario dei contratti (primo e ultimo inclusi; senza fine, o con fine futura = fino a oggi).
  -- Senza tipo = interinale, come nella scheda. Contratti sovrapposti si sommano.
  LEFT JOIN LATERAL (
    SELECT
      COALESCE(SUM(g), 0)::int AS giorni_totale,
      COALESCE(SUM(g) FILTER (WHERE k.tipo IS NULL OR k.tipo = 'INTERINALE'), 0)::int AS giorni_interinale,
      COALESCE(SUM(g) FILTER (WHERE k.tipo = 'STR'), 0)::int AS giorni_str,
      COALESCE(SUM(g) FILTER (WHERE k.tipo = 'ESTERNO'), 0)::int AS giorni_esterni
    FROM hr_employee_contract k
    CROSS JOIN LATERAL (SELECT GREATEST(LEAST(COALESCE(k.data_fine, CURRENT_DATE), CURRENT_DATE) - k.data_inizio + 1, 0) AS g) x
    WHERE k.employee_id = e.id
  ) gc ON true
  LEFT JOIN hr_department d ON d.id = e.reparto_id
  LEFT JOIN hr_contract_company cc ON cc.id = e.contract_company_id
  LEFT JOIN hr_employee capo ON capo.id = e.capo_id
  -- Manager = persona di secondo livello: risalendo la catena dei responsabili fino al vertice (presidente),
  -- è quella subito sotto di lui. Il presidente non ha manager; un manager risulta manager di se stesso.
  LEFT JOIN LATERAL (
    WITH RECURSIVE su AS (
      SELECT x.id, x.capo_id, 0 AS lvl FROM hr_employee x WHERE x.id = e.id
      UNION ALL
      SELECT p.id, p.capo_id, su.lvl + 1 FROM hr_employee p JOIN su ON p.id = su.capo_id WHERE su.lvl < 20
    )
    SELECT m.nome, m.cognome FROM su JOIN hr_employee m ON m.id = su.id
    WHERE su.lvl = (SELECT MAX(lvl) - 1 FROM su) AND (SELECT MAX(lvl) FROM su) >= 1
  ) mg ON true
  LEFT JOIN hr_employee_tag tg ON tg.id = e.tag_id
  LEFT JOIN users u ON u.id = e.user_id
`;

// Un account può essere collegato a una sola scheda: altrimenti il capo vedrebbe i team di entrambe.
async function assertAccountFree(userId: number, exceptEmployeeId?: number): Promise<void> {
  const [u] = await db`SELECT id FROM users WHERE id = ${userId} AND is_active`;
  if (!u) throw new HTTPException(400, { message: 'Account non valido o disattivato' });
  const [other] = await db`
    SELECT nome || ' ' || cognome AS name FROM hr_employee
    WHERE user_id = ${userId} AND id <> ${exceptEmployeeId ?? 0} LIMIT 1
  `;
  if (other) throw new HTTPException(409, { message: `Questo account è già collegato a ${other.name}` });
}

hrRoutes.get('/employees', requireModuleAny('hr', 'hr_team'), async (c) => {
  const { search, reparto_id, stato, capo_id } = c.req.query();
  const user = c.get('user');
  const manage = hasHrManage(user);
  const ids = manage ? null : await teamEmployeeIds(user);
  if (ids && !ids.length) return c.json([]);
  const scopeFilter = ids ? db`AND e.id IN ${db(ids)}` : db``;

  const searchFilter = search
    ? db`AND (e.nome ILIKE ${'%' + search + '%'} OR e.cognome ILIKE ${'%' + search + '%'} OR e.matricola ILIKE ${'%' + search + '%'})`
    : db``;
  const repartoFilter = reparto_id ? db`AND e.reparto_id = ${parseInt(reparto_id, 10)}` : db``;
  const statoFilter   = stato      ? db`AND e.stato = ${stato}` : db``;
  const capoFilter    = capo_id    ? db`AND e.capo_id = ${parseInt(capo_id, 10)}` : db``;

  const rows = await db`
    ${employeeSelect}
    WHERE 1=1 ${scopeFilter} ${searchFilter} ${repartoFilter} ${statoFilter} ${capoFilter}
    ORDER BY e.cognome, e.nome
  `;
  return c.json(manage ? rows : rows.map(stripSensitive));
});

// Verifica: la «Fine contratto / cessazione» della scheda deve coincidere con la fine dell'ultimo contratto
// (il più recente per data di inizio). Contratto senza fine ⇒ la scheda non deve avere data di cessazione.
// Solo lettura; considera chi ha almeno un contratto registrato. Va prima di /employees/:id.
const discrepanze = (ids?: number[]) => db<{
  id: number; cognome: string; nome: string; matricola: string | null; stato: string; data_cessazione: string | null;
  data_cessazione_bloccata: boolean; contratto_inizio: string; contratto_fine: string | null; contratto_tipo: string | null;
}[]>`
    SELECT e.id, e.cognome, e.nome, e.matricola, e.stato,
           e.data_cessazione::text AS data_cessazione, e.data_cessazione_bloccata,
           k.data_inizio::text AS contratto_inizio, k.data_fine::text AS contratto_fine, k.tipo AS contratto_tipo
    FROM hr_employee e
    JOIN LATERAL (
      SELECT data_inizio, data_fine, tipo FROM hr_employee_contract
      WHERE employee_id = e.id ORDER BY data_inizio DESC, id DESC LIMIT 1
    ) k ON true
    WHERE e.data_cessazione IS DISTINCT FROM k.data_fine ${ids ? db`AND e.id IN ${db(ids)}` : db``}
    ORDER BY e.cognome, e.nome
  `;

hrRoutes.get('/employees/discrepanze-contratti', requireManage('hr'), async (c) => {
  const today = todayRome();
  // Per ogni riga: cosa farebbe «Aggiorna» (si tiene la data più avanti) o perché non si può
  return c.json((await discrepanze()).map(r => ({ ...r, ...decidiRiallineo(r, today) })));
});

// Aggiorna le persone scelte tenendo la data più avanti tra scheda e ultimo contratto. Lo stato si rilegge dal
// database: chi non è più incoerente (o non è più aggiornabile) viene saltato. Una persona per transazione.
hrRoutes.post('/employees/discrepanze-contratti/allinea', requireManage('hr'), async (c) => {
  const { ids } = await parseBody(c, z.object({ ids: z.array(z.number().int().positive()).min(1).max(5000) }));
  const user = c.get('user');
  const today = todayRome();
  let aggiornati = 0;
  const saltati: { id: number; nome: string; motivo: string }[] = [];
  for (const r of await discrepanze(ids)) {
    const nome = `${r.cognome} ${r.nome}`;
    const d = decidiRiallineo(r, today);
    if (!d.azione) { saltati.push({ id: r.id, nome, motivo: d.motivo }); continue; }
    try {
      const esito = await db.begin(async (tx) => {
        if (d.azione === 'contratto') {
          return allineaUltimoContratto(tx, r.id, d.dopo, user);
        } else {
          const [emp] = await tx`SELECT * FROM hr_employee WHERE id = ${r.id} FOR UPDATE`;
          await applyEmployeeUpdate(r.id, emp, { data_cessazione: d.dopo }, { silent: false, actor: user, tx: tx as unknown as typeof db });
          return null;
        }
      });
      if (esito && esito.esito !== 'allinea') { saltati.push({ id: r.id, nome, motivo: esito.esito === 'duplicato' ? 'esiste già un contratto con queste date' : 'contratto non aggiornabile' }); continue; }
      aggiornati++;
    } catch (err) {
      logger.error(`[hr] riallineo scheda ${r.id} non riuscito: ${err instanceof Error ? err.message : err}`);
      saltati.push({ id: r.id, nome, motivo: 'errore durante il salvataggio' });
    }
  }
  await auditLog({ userId: user.id, username: user.username, action: 'hr.contracts.riallinea', entity: 'hr_employee_contract', details: { aggiornati, saltati: saltati.length } });
  return c.json({ aggiornati, saltati });
});

hrRoutes.get('/employees/:id', requireModuleAny('hr', 'hr_team'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });

  const user = c.get('user');
  await assertCanSee(user, id);
  const [employee] = await db`${employeeSelect} WHERE e.id = ${id}`;
  if (!employee) throw new HTTPException(404, { message: 'Dipendente non trovato' });
  return c.json(hasHrManage(user) ? employee : stripSensitive(employee));
});

// ─── Foto dipendente ──────────────────────────────────────────────────────────

const PHOTO_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;

hrRoutes.get('/employees/:id/photo', requireModuleAny('hr', 'hr_team'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  await assertCanSee(c.get('user'), id);
  const [photo] = await db`SELECT mime, data FROM hr_employee_photo WHERE employee_id = ${id}`;
  if (!photo) throw new HTTPException(404, { message: 'Nessuna foto' });
  c.header('Content-Type', photo.mime);
  c.header('Cache-Control', 'private, max-age=86400');
  return c.body(photo.data as any);
});

hrRoutes.put('/employees/:id/photo', requireManage('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const [emp] = await db`SELECT id FROM hr_employee WHERE id = ${id}`;
  if (!emp) throw new HTTPException(404, { message: 'Dipendente non trovato' });

  let form: FormData;
  try { form = await c.req.formData(); }
  catch { throw new HTTPException(400, { message: 'Richiesta non valida: atteso un file' }); }
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) throw new HTTPException(400, { message: 'Nessun file ricevuto' });
  if (file.size > MAX_PHOTO_BYTES) throw new HTTPException(413, { message: 'Foto troppo grande (massimo 3 MB)' });
  if (!PHOTO_MIME.has(file.type)) throw new HTTPException(400, { message: 'Formato non supportato: usa JPG, PNG o WebP' });

  const data = Buffer.from(await file.arrayBuffer());
  await db`
    INSERT INTO hr_employee_photo (employee_id, mime, data, updated_at) VALUES (${id}, ${file.type}, ${data}, now())
    ON CONFLICT (employee_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now()
  `;
  return c.json({ ok: true });
});

hrRoutes.delete('/employees/:id/photo', requireManage('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  await db`DELETE FROM hr_employee_photo WHERE employee_id = ${id}`;
  return c.json({ ok: true });
});

// Elimina la scheda (con contratti, eventi e storico retributivo collegati). Solo HR.
hrRoutes.delete('/employees/:id', requireManage('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const user = c.get('user');
  const [existing] = await db`SELECT id, nome, cognome FROM hr_employee WHERE id = ${id}`;
  if (!existing) throw new HTTPException(404, { message: 'Dipendente non trovato' });
  try {
    await db`DELETE FROM hr_employee WHERE id = ${id}`;
  } catch (err) {
    // Solo la violazione di chiave esterna è «collegata ad altri dati»: un errore di rete o di DB non si maschera da 409
    if ((err as { code?: string }).code !== '23503') throw err;
    throw new HTTPException(409, { message: 'La scheda è collegata ad altri dati (es. è responsabile di qualcuno) e non si può eliminare' });
  }
  await auditLog({ userId: user.id, username: user.username, action: 'hr.employee.delete', entity: 'hr_employee', entityId: id, details: { nome: existing.nome, cognome: existing.cognome } });
  return c.json({ ok: true });
});

// Nomi e cognomi sempre con l'iniziale maiuscola e il resto minuscolo ("DE LUCA" → "De Luca", "D'ANGELO" → "D'Angelo")
const titleCase = (s: string) => s.trim().toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());

const employeeFieldsSchema = z.object({
  matricola:            z.string().max(30).optional().nullable(),
  nome:                 z.string().min(1).max(100).transform(titleCase),
  cognome:              z.string().min(1).max(100).transform(titleCase),
  sesso:                z.string().max(10).optional().nullable(),
  data_nascita:         z.string().optional().nullable(),
  codice_fiscale:       z.string().max(20).optional().nullable(),
  nazionalita:          z.string().max(100).optional().nullable(),
  email:                z.string().email().max(150).optional().nullable().or(z.literal('')),
  telefono:             z.string().max(30).optional().nullable(),
  indirizzo:            z.string().max(255).optional().nullable(),
  citta:                z.string().max(100).optional().nullable(),
  provincia:            z.string().max(50).optional().nullable(),
  cap:                  z.string().max(10).optional().nullable(),
  gruppo_orario:        z.string().max(100).optional().nullable(),
  nome_osti:            z.string().max(200).optional().nullable(),
  nome_teamsystem:      z.string().max(200).optional().nullable(),
  badge:                z.string().max(50).optional().nullable(),
  transponder:          z.string().max(50).optional().nullable(),
  terminale:            z.string().max(50).optional().nullable(),
  qualifica:            z.string().max(100).optional().nullable(),
  indeterminato:        z.boolean().optional().nullable(),
  indeterminato_data:   z.string().optional().nullable(),
  part_time:            z.string().max(30).optional().nullable(),
  luogo_nascita:        z.string().max(150).optional().nullable(),
  domicilio_indirizzo:  z.string().max(255).optional().nullable(),
  domicilio_citta:      z.string().max(100).optional().nullable(),
  domicilio_provincia:  z.string().max(50).optional().nullable(),
  domicilio_cap:        z.string().max(10).optional().nullable(),
  titolo_studio:        z.string().max(100).optional().nullable(),
  stato_civile:         z.string().max(50).optional().nullable(),
  note_hr:              z.string().optional().nullable(),
  tipo_nazionalita:     z.enum(['ITALIANO', 'UE', 'EXTRA UE']).optional().nullable(),
  mansione:            z.string().max(150).optional().nullable(),
  livello:              z.string().max(30).optional().nullable(),
  l68:                  z.boolean().optional(),
  categoria:            z.string().max(50).optional().nullable(),
  tipo_contratto:       z.string().max(50).optional().nullable(),
  funzione_aziendale:   z.string().max(150).optional().nullable(),
  reparto_id:           z.number().int().positive().optional().nullable(),
  plant_ids:            z.array(z.number().int().positive()).max(20).optional(),
  contract_company_id:  z.number().int().positive().optional().nullable(),
  capo_id:              z.number().int().positive().optional().nullable(),
  user_id:              z.number().int().positive().optional().nullable(),
  data_assunzione:      z.string(),
  data_cessazione:      z.string().optional().nullable(),
  data_cessazione_bloccata: z.boolean().optional(),
  stato:                z.enum(['attivo', 'aspettativa', 'malattia', 'maternita_paternita', 'cessato']).optional(),
  note:                 z.string().optional().nullable(),
  tag_id:               z.number().int().positive().optional().nullable(),
  in_prova:             z.boolean().optional(),
  import_warning:       z.string().optional().nullable(),
});

// Campi che non diventano NULL quando svuotati
const CAMPI_OBBLIGATORI = new Set(['nome', 'cognome', 'data_assunzione']);

hrRoutes.post('/employees', requireManage('hr'), async (c) => {
  const body = await parseBody(c, employeeFieldsSchema);
  const user = c.get('user');
  if (body.user_id) await assertAccountFree(body.user_id);
  const plantFields = body.plant_ids ? { plant_id: body.plant_ids[0] ?? null } : {};
  // Come nel PATCH: campo opzionale vuoto → NULL (due '' in matricola violerebbero l'UNIQUE)
  const campi = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, v === '' && !CAMPI_OBBLIGATORI.has(k) ? null : v]));

  // Scheda ed evento di assunzione insieme: niente schede senza evento
  const employee = await db.begin(async (tx) => {
    const [emp] = await tx`
      INSERT INTO hr_employee ${tx({ ...campi, ...plantFields })}
      RETURNING id
    `;
    await tx`
      INSERT INTO hr_employee_event ${tx({
        employee_id: emp.id,
        event_type: 'assunzione',
        event_date: body.data_assunzione,
        to_value: body.mansione ?? null,
        created_by_user_id: user.id,
        created_by_name: user.display_name,
      })}
    `;
    // Ogni persona ha almeno un contratto: quello della scheda (assunzione → cessazione)
    await creaContrattoDaScheda(tx, {
      id: emp.id, matricola: body.matricola ?? null, mansione: body.mansione ?? null, tipo_contratto: body.tipo_contratto ?? null,
      stato: body.stato ?? null, data_assunzione: body.data_assunzione, data_cessazione: body.data_cessazione || null,
    }, user, todayRome());
    return emp;
  });

  await auditLog({ userId: user.id, username: user.username, action: 'hr.employee.create', entity: 'hr_employee', entityId: employee.id });

  const [full] = await db`${employeeSelect} WHERE e.id = ${employee.id}`;
  return c.json(full, 201);
});

const employeePatchSchema = employeeFieldsSchema.partial();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function dataCessazioneOf(q: any, id: number): Promise<string | null> {
  const [r] = await q<{ d: string | null }[]>`SELECT data_cessazione::text AS d FROM hr_employee WHERE id = ${id}`;
  return r?.d ?? null;
}

hrRoutes.patch('/employees/:id', requireModule('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });

  const user = c.get('user');
  const manage = hasHrManage(user);
  if (!manage) {
    throw new HTTPException(403, { message: 'Solo HR modifica la scheda: usa "Proponi modifica"' });
  }

  const [existing] = await db`SELECT * FROM hr_employee WHERE id = ${id}`;
  if (!existing) throw new HTTPException(404, { message: 'Dipendente non trovato' });

  const body = await parseBody(c, employeePatchSchema);

  const updates: Record<string, any> = {};
  for (const [k, v] of Object.entries(body)) {
    // Campo di testo opzionale svuotato dall'utente → NULL, non stringa vuota
    // (altrimenti la ficha mostrerebbe un vuoto invece di "—").
    updates[k] = v === '' && !CAMPI_OBBLIGATORI.has(k) ? null : v;
  }
  if (updates.plant_ids) updates.plant_id = updates.plant_ids[0] ?? null;
  if (!Object.keys(updates).length) throw new HTTPException(400, { message: 'Nessun campo modificabile fornito' });
  if (updates.user_id) await assertAccountFree(updates.user_id, id);
  if (updates.capo_id === id) throw new HTTPException(400, { message: 'Una persona non può essere capo di se stessa' });
  if (updates.capo_id) {
    // Il nuovo responsabile non può essere un subordinato (diretto o indiretto) di questa persona
    const [cycle] = await db`
      WITH RECURSIVE chain AS (
        SELECT id, capo_id FROM hr_employee WHERE id = ${updates.capo_id}
        UNION
        SELECT e.id, e.capo_id FROM hr_employee e JOIN chain c ON e.id = c.capo_id
      )
      SELECT 1 AS found FROM chain WHERE id = ${id} LIMIT 1
    `;
    if (cycle) throw new HTTPException(400, { message: "Il responsabile scelto dipende già da questa persona: creerebbe un ciclo nell'organigramma" });
  }

  // Eventi in timeline (cambi strutturali, cessazione) e scrittura: vedi employee-update.ts
  // ?storico=0 (import da Excel "sostituisci tutto"): i dati cambiano senza lasciare eventi in timeline
  // Scheda e ultimo contratto si scrivono nella stessa transazione: «Fine contratto / cessazione» cambiata
  // (a mano o da Excel) ⇒ l'ultimo contratto prende la stessa data. ?storico=0: nessun evento nemmeno per il contratto.
  const senzaStorico = c.req.query('storico') === '0';
  // ?allinea=0: l'import Osti salva prima la scheda e poi registra i contratti (e allinea alla fine): qui non si tocca il contratto
  const allinea = c.req.query('allinea') !== '0';
  const allineamento = await db.begin(async (tx) => {
    // Rilettura con lock: due modifiche insieme (o una col sync Osti) non calcolano gli eventi «da → a» su un valore vecchio
    const [attuale] = await tx`SELECT * FROM hr_employee WHERE id = ${id} FOR UPDATE`;
    if (!attuale) throw new HTTPException(404, { message: 'Dipendente non trovato' });
    const prima = await dataCessazioneOf(tx, id);
    const riattiva = schedaRiattivaCessato(attuale.stato, updates, todayRome());
    if (riattiva) updates.stato = 'attivo';   // cessato con nuova cessazione futura = torna in servizio
    await applyEmployeeUpdate(id, attuale, updates, { silent: senzaStorico, actor: user, tx: tx as unknown as typeof db, riattivazioneComeModifica: riattiva });
    const dopo = await dataCessazioneOf(tx, id);
    return allinea && dopo !== prima ? allineaUltimoContratto(tx, id, dopo, user, senzaStorico) : null;
  });
  // Esiti che non allineano nulla (fine prima dell'inizio del contratto, contratto doppione) restano nel registro azioni
  if (allineamento && (allineamento.esito === 'allinea' || allineamento.esito === 'incompatibile' || allineamento.esito === 'duplicato')) {
    await auditLog({ userId: user.id, username: user.username, action: 'hr.contracts.allinea', entity: 'hr_employee_contract', entityId: allineamento.id ?? null, details: allineamento });
  }

  await auditLog({ userId: user.id, username: user.username, action: 'hr.employee.update', entity: 'hr_employee', entityId: id, details: updates });

  const [full] = await db`${employeeSelect} WHERE e.id = ${id}`;
  return c.json(full);
});

// ─── Timeline eventi ──────────────────────────────────────────────────────────

hrRoutes.get('/employees/:id/events', requireModuleAny('hr', 'hr_team'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });

  await assertCanSee(c.get('user'), id);
  const rows = await db`
    SELECT id, employee_id, event_type, event_date, end_date, from_value, to_value, note, created_by_name, created_at
    FROM hr_employee_event
    WHERE employee_id = ${id}
    -- Cronologia = ordine in cui gli eventi sono stati registrati (la data mostrata è quella dell'evento, non per forza l'ultima)
    ORDER BY created_at DESC, id DESC
  `;
  return c.json(rows);
});

// Contratti (STR, interinali, esterni) del dipendente: elenco per la scheda
hrRoutes.get('/employees/:id/contracts', requireModuleAny('hr', 'hr_team'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });

  await assertCanSee(c.get('user'), id);
  const rows = await db`
    SELECT id, employee_id, matricola, qualifica, tipo, modificato, data_inizio::text AS data_inizio, data_fine::text AS data_fine
    FROM hr_employee_contract
    WHERE employee_id = ${id}
    ORDER BY data_inizio DESC
  `;
  return c.json(rows);
});

const eventFieldsSchema = z.object({
  event_type: z.enum([
    'assunzione', 'cambio_reparto', 'cambio_mansione', 'cambio_livello', 'cambio_capo',
    'trasferimento', 'promozione', 'cessazione', 'malattia', 'maternita_paternita',
    'infortunio', 'congedo', 'rientro', 'altro',
  ]),
  event_date: z.string(),
  end_date:   z.string().optional().nullable(),
  from_value: z.string().max(255).optional().nullable(),
  to_value:   z.string().max(255).optional().nullable(),
  note:       z.string().optional().nullable(),
});

hrRoutes.post('/employees/:id/events', requireModule('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });

  const user = c.get('user');
  const manage = hasHrManage(user);
  const body = await parseBody(c, eventFieldsSchema);

  if (!manage) {
    throw new HTTPException(403, { message: 'Solo HR registra eventi: usa "Richieste" per malattia e infortunio' });
  }

  // Evento e cambio di stato insieme (con lock sulla scheda): niente evento senza lo stato, né il contrario
  const event = await db.begin(async (tx) => {
    const [existing] = await tx`SELECT id, stato FROM hr_employee WHERE id = ${id} FOR UPDATE`;
    if (!existing) throw new HTTPException(404, { message: 'Dipendente non trovato' });

    const [ev] = await tx`
      INSERT INTO hr_employee_event ${tx({
        employee_id: id,
        ...body,
        created_by_user_id: user.id,
        created_by_name: user.display_name,
      })}
      RETURNING id, employee_id, event_type, event_date, end_date, from_value, to_value, note, created_by_name, created_at
    `;

    // Un evento con stato associato (malattia, maternità/paternità) ancora in corso
    // — nessuna end_date, o end_date non ancora trascorsa — aggiorna lo stato del
    // dipendente, così compare subito nei filtri senza bisogno di un intervento manuale.
    const today = todayRome();
    const newStato = EVENT_TYPE_TO_STATO[body.event_type];
    if (newStato && existing.stato !== 'cessato' && (!body.end_date || body.end_date >= today)) {
      await tx`UPDATE hr_employee SET stato = ${newStato} WHERE id = ${id}`;
    } else if (body.event_type === 'rientro' && (existing.stato === 'malattia' || existing.stato === 'maternita_paternita')) {
      await tx`UPDATE hr_employee SET stato = 'attivo' WHERE id = ${id}`;
    }
    return ev;
  });

  await auditLog({ userId: user.id, username: user.username, action: 'hr.event.create', entity: 'hr_employee_event', entityId: event.id, details: { employee_id: id, event_type: body.event_type } });

  return c.json(event, 201);
});

// ─── Storico retributivo (permesso separato 'hr_salary') ─────────────────────

hrRoutes.get('/employees/:id/salary', requireModule('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const user = c.get('user');
  if (!hasSalaryView(user)) throw new HTTPException(403, { message: "Accesso ai dati retributivi negato" });

  const rows = await db`
    SELECT id, employee_id, data_decorrenza, livello_retributivo,
           retribuzione_annua_lorda::float8 AS retribuzione_annua_lorda, note, created_at
    FROM hr_employee_salary
    WHERE employee_id = ${id}
    ORDER BY data_decorrenza DESC
  `;
  return c.json(rows);
});

const salaryFieldsSchema = z.object({
  data_decorrenza:           z.string(),
  livello_retributivo:       z.string().max(50).optional().nullable(),
  retribuzione_annua_lorda:  z.number().nonnegative().optional().nullable(),
  note:                      z.string().optional().nullable(),
});

hrRoutes.post('/employees/:id/salary', requireModule('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const user = c.get('user');
  if (!hasSalaryView(user, true)) throw new HTTPException(403, { message: "Permessi di gestione dati retributivi negati" });

  const [existing] = await db`SELECT id FROM hr_employee WHERE id = ${id}`;
  if (!existing) throw new HTTPException(404, { message: 'Dipendente non trovato' });

  const body = await parseBody(c, salaryFieldsSchema);
  const [entry] = await db`
    INSERT INTO hr_employee_salary ${db({ employee_id: id, ...body, created_by_user_id: user.id })}
    RETURNING id, employee_id, data_decorrenza, livello_retributivo,
              retribuzione_annua_lorda::float8 AS retribuzione_annua_lorda, note, created_at
  `;

  await auditLog({ userId: user.id, username: user.username, action: 'hr.salary.create', entity: 'hr_employee_salary', entityId: entry.id, details: { employee_id: id } });

  return c.json(entry, 201);
});

// ─── Organigramma ─────────────────────────────────────────────────────────────

hrRoutes.get('/org-chart', requireModuleAny('hr', 'hr_team'), async (c) => {

  const rows = await db`
    SELECT
      e.id, e.nome, e.cognome, e.mansione, NULLIF(TRIM(e.funzione_aziendale), '') AS funzione_aziendale, e.stato, e.capo_id,
      (SELECT EXTRACT(EPOCH FROM ph.updated_at)::bigint FROM hr_employee_photo ph WHERE ph.employee_id = e.id) AS photo_version,
      (SELECT COUNT(*)::int FROM hr_employee r WHERE r.capo_id = e.id AND r.stato != 'cessato') AS n_riporti
    FROM hr_employee e
    WHERE e.stato != 'cessato'
    ORDER BY e.cognome, e.nome
  `;
  return c.json(rows);
});

// ─── Coppie di co-responsabili ────────────────────────────────────────────────
// Due persone che guidano insieme lo stesso team (es. co-responsabili di reparto):
// nell'organigramma compaiono una accanto all'altra, separate da una riga sottile,
// con lo stesso team sotto a entrambe — invece di avere ciascuna il proprio
// responsabile singolo e duplicare/spezzare la squadra tra i due.

hrRoutes.get('/capo-pairs', requireModuleAny('hr', 'hr_team'), async (c) => {
  const rows = await db`
    SELECT p.id, p.employee_a_id, (a.cognome || ' ' || a.nome) AS employee_a_nome,
           p.employee_b_id, (b.cognome || ' ' || b.nome) AS employee_b_nome
    FROM hr_capo_pair p
    JOIN hr_employee a ON a.id = p.employee_a_id
    JOIN hr_employee b ON b.id = p.employee_b_id
    ORDER BY a.cognome, a.nome
  `;
  return c.json(rows);
});

const capoPairFieldsSchema = z.object({
  employee_a_id: z.number().int().positive(),
  employee_b_id: z.number().int().positive(),
});

hrRoutes.post('/capo-pairs', requireManage('hr'), async (c) => {
  const body = await parseBody(c, capoPairFieldsSchema);
  if (body.employee_a_id === body.employee_b_id) {
    throw new HTTPException(400, { message: 'Le due persone devono essere diverse' });
  }
  // Ordine canonico (a < b) per evitare duplicati A-B / B-A
  const [a, b] = [body.employee_a_id, body.employee_b_id].sort((x, y) => x - y);
  try {
    const [row] = await db`
      INSERT INTO hr_capo_pair (employee_a_id, employee_b_id) VALUES (${a}, ${b})
      RETURNING id, employee_a_id, employee_b_id
    `;
    return c.json(row, 201);
  } catch (err: any) {
    if (err?.code === '23505') throw new HTTPException(409, { message: 'Questa coppia esiste già' });
    throw err;
  }
});

hrRoutes.delete('/capo-pairs/:id', requireManage('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const [row] = await db`DELETE FROM hr_capo_pair WHERE id = ${id} RETURNING id`;
  if (!row) throw new HTTPException(404, { message: 'Coppia non trovata' });
  return c.json({ ok: true });
});
