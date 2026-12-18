import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { requireManage, type Env } from '../../lib/auth.js';
import { parseBody } from '../../lib/validate.js';
import { auditLog } from '../../lib/audit.js';
import { todayRome } from '../../lib/date.js';
import { applyEmployeeUpdate } from './employee-update.js';

// Import massivo dei contratti interinali (CSV del gestionale paghe: una riga = un contratto).
// Per ogni contratto nuovo si registra: la riga in hr_employee_contract (scheda → "Contratti")
// e gli eventi in timeline (assunzione con data fine + cessazione se già finito).
// Rieseguire lo stesso file non duplica nulla: stessa persona + stesse date = già presente.

export const hrContractRoutes = new Hono<Env>();

const titleCase = (s: string) => s.trim().toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// Nota che marca le schede create dall'import: serve a ritrovarle in seguito
const IMPORT_NOTE = "Creato dall'import massivo contratti interinali";
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const importSchema = z.object({
  rows: z.array(z.object({
    matricola:   z.string().max(30).optional().nullable(),
    cognome:     z.string().max(100),
    nome:        z.string().max(100),
    qualifica:   z.string().max(100).optional().nullable(),
    data_inizio: z.string().optional().nullable(),
    data_fine:   z.string().optional().nullable(),
  })).max(20000),
  // Scelta dell'utente per chi non è in anagrafica, per chiave persona: 'new' = crea scheda,
  // 'skip' = non importare più (si ricorda), 'later' = in sospeso (riappare al prossimo import), numero = collega a quella scheda. Senza scelta non si fa nulla.
  decisions: z.record(z.string(), z.union([z.literal('new'), z.literal('skip'), z.literal('later'), z.number().int()])).default({}),
  // dry_run: calcola l'esito e annulla tutto (nessuna scrittura)
  dry_run: z.boolean().default(false),
});

interface Contratto { matricola: string | null; qualifica: string | null; inizio: string; fine: string | null; tipo: string | null }

// Registra un contratto (riga in hr_employee_contract + eventi in timeline). false = già presente
// (stessa persona e stesse date): rieseguire non duplica nulla.
// Un contratto registrato «aperto» (senza fine) e poi chiuso in Osti con lo stesso inizio non diventa un
// secondo contratto: si aggiorna la riga esistente con la data di fine (e l'eventuale doppione aperto, che
// il sync vecchio lasciava accanto a quello chiuso, si toglie). Gli eventi «assunzione» e «cessazione» non si
// duplicano: se per quella data c'è già un evento dello stesso tipo (es. creato dall'aggiornamento della scheda) non se ne crea un altro.
export async function registraContratto(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any, employeeId: number, r: Contratto,
  user: { id: number | null; display_name: string }, today: string, etichetta: string,
): Promise<boolean> {
  // Una persona alla volta: sync Osti, import e ricostruzione insieme passerebbero tutti il controllo «esiste già»
  // e creerebbero contratti ed eventi doppi (il lock dura fino alla fine della transazione del chiamante)
  await tx`SELECT pg_advisory_xact_lock(hashtext('hr:contratti'), ${employeeId})`;
  // Contratto corretto a mano (stesse date d'origine o stesso inizio): la fonte non lo sovrascrive né lo duplica
  const [bloccato] = await tx<{ id: number }[]>`
    SELECT id FROM hr_employee_contract
    WHERE employee_id = ${employeeId} AND modificato
      AND (orig_inizio = ${r.inizio}::date OR data_inizio = ${r.inizio}::date)
    LIMIT 1`;
  if (bloccato) return false;
  // Contratto eliminato a mano: la fonte non lo ricrea. Stesso inizio e stessa fine (attuali o d'origine, se
  // erano state corrette); una fine vuota da una delle due parti = contratto aperto poi chiuso dalla fonte.
  const [eliminato] = await tx<{ id: number }[]>`
    SELECT id FROM hr_contract_eliminato
    WHERE employee_id = ${employeeId}
      AND ((orig_inizio = ${r.inizio}::date AND (orig_fine IS NULL OR ${r.fine}::date IS NULL OR orig_fine = ${r.fine}::date))
        OR (data_inizio = ${r.inizio}::date AND (data_fine IS NULL OR ${r.fine}::date IS NULL OR data_fine = ${r.fine}::date)))
    LIMIT 1`;
  if (eliminato) return false;
  let chiuso = false;
  if (r.fine) {
    const [upd] = await tx<{ id: number }[]>`
      UPDATE hr_employee_contract SET data_fine = ${r.fine}::date, tipo = COALESCE(tipo, ${r.tipo})
      WHERE employee_id = ${employeeId} AND data_inizio = ${r.inizio}::date AND data_fine IS NULL AND NOT modificato
        AND NOT EXISTS (SELECT 1 FROM hr_employee_contract x
                        WHERE x.employee_id = ${employeeId} AND x.data_inizio = ${r.inizio}::date AND x.data_fine = ${r.fine}::date)
      RETURNING id`;
    chiuso = !!upd;
    // Esiste già la riga chiusa: quella aperta con lo stesso inizio è un doppione
    await tx`
      DELETE FROM hr_employee_contract
      WHERE employee_id = ${employeeId} AND data_inizio = ${r.inizio}::date AND data_fine IS NULL AND NOT modificato
        AND EXISTS (SELECT 1 FROM hr_employee_contract x
                    WHERE x.employee_id = ${employeeId} AND x.data_inizio = ${r.inizio}::date AND x.data_fine = ${r.fine}::date)`;
  }
  const [ins] = await tx<{ id: number }[]>`
    INSERT INTO hr_employee_contract (employee_id, matricola, qualifica, data_inizio, data_fine, tipo)
    VALUES (${employeeId}, ${r.matricola}, ${r.qualifica}, ${r.inizio}, ${r.fine}, ${r.tipo})
    ON CONFLICT (employee_id, data_inizio, (COALESCE(data_fine, 'infinity'::date))) DO NOTHING
    RETURNING id`;
  if (!ins && !chiuso) {
    // Già presente: se mancava il tipo (contratto registrato prima della colonna) lo si completa
    if (r.tipo) {
      await tx`
        UPDATE hr_employee_contract SET tipo = ${r.tipo}
        WHERE employee_id = ${employeeId} AND data_inizio = ${r.inizio}
          AND COALESCE(data_fine, 'infinity'::date) = COALESCE(${r.fine}::date, 'infinity'::date) AND tipo IS NULL`;
    }
    return false;
  }
  const note = `${etichetta}${r.matricola ? ` · matricola ${r.matricola}` : ''}`;
  if (r.fine) {
    // L'assunzione registrata prima senza fine (contratto aperto) ora ha la sua data di fine
    await tx`
      UPDATE hr_employee_event SET end_date = ${r.fine}::date
      WHERE employee_id = ${employeeId} AND event_type = 'assunzione' AND event_date = ${r.inizio}::date AND end_date IS NULL`;
  }
  await tx`
    INSERT INTO hr_employee_event (employee_id, event_type, event_date, end_date, to_value, note, created_by_user_id, created_by_name)
    SELECT ${employeeId}::int, 'assunzione'::hr_event_type, ${r.inizio}::date, ${r.fine}::date, ${r.qualifica}::text, ${note}::text, ${user.id}::int, ${user.display_name}::text
    WHERE NOT EXISTS (SELECT 1 FROM hr_employee_event
                      WHERE employee_id = ${employeeId} AND event_type = 'assunzione' AND event_date = ${r.inizio}::date)`;
  if (r.fine && r.fine < today) {
    await tx`
      INSERT INTO hr_employee_event (employee_id, event_type, event_date, note, created_by_user_id, created_by_name)
      SELECT ${employeeId}::int, 'cessazione'::hr_event_type, ${r.fine}::date, ${`Fine ${etichetta.toLowerCase()}`}::text, ${user.id}::int, ${user.display_name}::text
      WHERE NOT EXISTS (SELECT 1 FROM hr_employee_event
                        WHERE employee_id = ${employeeId} AND event_type = 'cessazione' AND event_date = ${r.fine}::date)`;
  }
  return true;
}

interface Issue { type: string; name: string; note: string }
class DryRun extends Error {}
// true se le due parole differiscono per una sola lettera (sostituita, in più o in meno)
function lev1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
}
interface Person { id: number; cognome: string; nome: string; nome_osti: string | null; nome_teamsystem: string | null }
const NOMI_SEP = ' | ';
// Aggiunge un nome a quelli già collegati (max 200 caratteri, come Nome Osti)
function mergeNome(current: string | null | undefined, name: string): string {
  const names = (current ?? '').split(NOMI_SEP).filter(x => x.trim());
  if (names.some(n => norm(n) === norm(name))) return names.join(NOMI_SEP);
  const merged = [...names, name].join(NOMI_SEP);
  return merged.length <= 200 ? merged : name;
}

hrContractRoutes.post('/import', requireManage('hr'), async (c) => {
  const { rows, decisions, dry_run } = await parseBody(c, importSchema);
  const user = c.get('user');
  const today = todayRome();
  const issues: Issue[] = [];
  let skipped = 0;
  let ignoredCount = 0, laterCount = 0, laterContracts = 0;

  // Righe valide
  const valid: { matricola: string | null; cognome: string; nome: string; qualifica: string | null; inizio: string; fine: string | null }[] = [];
  for (const r of rows) {
    const label = `${r.cognome} ${r.nome}`.trim() || '(senza nome)';
    if (!r.cognome.trim() || !r.nome.trim()) { skipped++; issues.push({ type: 'Saltato', name: label, note: 'nome o cognome mancante' }); continue; }
    if (!r.data_inizio || !ISO.test(r.data_inizio)) { skipped++; issues.push({ type: 'Saltato', name: label, note: 'data assunzione mancante o non valida' }); continue; }
    if (r.data_fine && !ISO.test(r.data_fine)) { skipped++; issues.push({ type: 'Saltato', name: label, note: 'data licenziamento non valida' }); continue; }
    if (r.data_fine && r.data_fine < r.data_inizio) { skipped++; issues.push({ type: 'Saltato', name: label, note: `fine (${r.data_fine}) prima dell'inizio (${r.data_inizio})` }); continue; }
    valid.push({
      matricola: r.matricola?.trim() || null, cognome: r.cognome.trim(), nome: r.nome.trim(),
      qualifica: r.qualifica?.trim() || null, inizio: r.data_inizio, fine: r.data_fine || null,
    });
  }

  // Il nome completo è cognome + nome concatenati, come nell'import di Osti: nella scheda l'ultima parola
  // è il nome e il resto il cognome, nel CSV invece cognome e nome sono colonne separate (ABBATE | GIUSEPPE ALESSIO
  // contro "Abbate Giuseppe" | "Alessio"). Quindi si confronta l'insieme delle parole, senza badare a dove cade il taglio.
  const tokens = (s: string) => norm(s).split(' ').filter(Boolean);
  const sortedKey = (s: string) => tokens(s).sort().join(' ');
  // Il gestionale tronca i nomi ("MUHAMMA" per "MUHAMMAD"): stesse parole tranne l'ultima, una inizio dell'altra
  const truncOf = (short: string, long: string): boolean => {
    const a = tokens(short), b = tokens(long);
    if (a.length !== b.length || a.length === 0) return false;
    const last = a.length - 1;
    for (let k = 0; k < last; k++) if (a[k] !== b[k]) return false;
    return a[last].length >= 3 && a[last].length < b[last].length && b[last].startsWith(a[last]);
  };
  const fullNames = new Set(valid.map(r => norm(`${r.cognome} ${r.nome}`)));
  const canonicalFull = (r: { cognome: string; nome: string }): string => {
    const own = norm(`${r.cognome} ${r.nome}`);
    let best = own;
    for (const other of fullNames) if (truncOf(best, other)) best = other;
    return best;
  };

  let allEmployees: { id: number; label: string }[] = [];
  const newPeople: { key: string; name: string; contracts: number; suggestions: { id: number; label: string }[]; best: number | null }[] = [];
  let result: { created: number; linked: number; contracts: number; duplicates: number };
  try {
  result = await db.begin(async (tx) => {
    const employees = await tx<Person[]>`SELECT id, cognome, nome, nome_osti, nome_teamsystem FROM hr_employee`;
    // Chiavi di ricerca: nome completo della scheda e nomi Osti collegati (separati da |)
    const byKey = new Map<string, Person[]>();
    const addKey = (k: string, e: Person) => { const l = byKey.get(k) ?? []; if (!l.includes(e)) l.push(e); byKey.set(k, l); };
    const indexPerson = (e: Person) => {
      addKey(sortedKey(`${e.cognome} ${e.nome}`), e);
      for (const n of `${e.nome_osti ?? ''}|${e.nome_teamsystem ?? ''}`.split('|')) if (n.trim()) addKey(sortedKey(n), e);
    };
    employees.forEach(indexPerson);
    const ignored = new Set((await tx<{ chiave: string }[]>`SELECT chiave FROM hr_contract_ignored`).map(x => x.chiave));
    allEmployees = employees.map(e => ({ id: e.id, label: `${e.cognome} ${e.nome}` })).sort((a, b) => a.label.localeCompare(b.label));

    // Persona della riga: stesse parole (in qualsiasi ordine); altrimenti nome troncato da una parte o dall'altra
    const findPerson = (canon: string): Person[] => {
      const exact = byKey.get(sortedKey(canon));
      if (exact?.length) return exact;
      return employees.filter(e => {
        const full = norm(`${e.cognome} ${e.nome}`);
        return truncOf(canon, full) || truncOf(full, canon);
      });
    };
    // Suggerimenti come nell'import Osti: parole uguali o quasi uguali (una lettera di differenza, nome troncato),
    // anche quando il CSV ha parole in più o in meno (ARUMADURA ISHAN SANJEEVA DE SILVA ~ Arumadura Ishan Sanjeewa).
    const wordsMatch = (a: string, b: string) => a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b) || b.startsWith(a) || lev1(a, b)));
    const suggest = (canon: string): { list: { id: number; label: string }[]; best: number | null } => {
      const csv = tokens(canon);
      const scored: { id: number; label: string; score: number; strong: boolean }[] = [];
      for (const e of employees) {
        const emp = tokens(`${e.cognome} ${e.nome}`);
        const used = new Set<number>();
        let hit = 0;
        for (const w of csv) {
          const k = emp.findIndex((x, idx) => !used.has(idx) && wordsMatch(w, x));
          if (k >= 0) { used.add(k); hit++; }
        }
        // Basta una parola in comune (di solito il cognome): meglio un candidato debole da scartare che nessun suggerimento
        if (hit < 1) continue;
        const cover = hit / Math.min(csv.length, emp.length);
        scored.push({ id: e.id, label: `${e.cognome} ${e.nome}`, score: hit / Math.max(csv.length, emp.length), strong: hit >= 2 && cover >= 0.66 && cover === 1 });
      }
      scored.sort((a, b) => b.score - a.score);
      const top = scored.slice(0, 5);
      // Preselezione solo se c'è un solo candidato forte
      const strong = top.filter(t => t.strong && t.score >= 0.6);
      return { list: top.map(t => ({ id: t.id, label: t.label })), best: strong.length === 1 ? strong[0].id : null };
    };

    // Raggruppa per persona (stesse parole, nomi troncati unificati)
    const groups = new Map<string, { key: string; canon: string; rows: typeof valid }>();
    for (const r of valid) {
      const canon = canonicalFull(r);
      const k = sortedKey(canon);
      const g = groups.get(k) ?? { key: k, canon, rows: [] };
      g.rows.push(r);
      groups.set(k, g);
    }

    let created = 0, linked = 0, contracts = 0, duplicates = 0;
    for (const { key, canon, rows: list } of groups.values()) {
      const first = list[0];
      const label = `${first.cognome} ${first.nome}`;
      let found = findPerson(canon);
      const decision = decisions[key];
      // Scelta manuale: collegare a una scheda esistente
      if (!found.length && typeof decision === 'number') found = employees.filter(e => e.id === decision);
      if (found.length > 1) {
        skipped += list.length;
        issues.push({ type: 'Ambiguo', name: label, note: `${found.length} dipendenti con questo nome: ${list.length} contratti non importati` });
        continue;
      }

      let employeeId: number;
      if (found.length === 1) {
        employeeId = found[0].id; linked++;
        // Collegata a mano: si ricorda il nome del CSV, i prossimi import la trovano da sole
        if (typeof decision === 'number' && !dry_run) {
          const nome = mergeNome(found[0].nome_teamsystem, label);
          if (nome !== found[0].nome_teamsystem) {
            await tx`UPDATE hr_employee SET nome_teamsystem = ${nome} WHERE id = ${employeeId}`;
            found[0].nome_teamsystem = nome;
          }
        }
      } else {
        if (decision !== 'new') {
          // «Non importare più» scelto in un import precedente: non si ripropone
          if (decision === undefined && ignored.has(key)) { skipped += list.length; ignoredCount++; continue; }
          if (decision === 'skip' && !dry_run) {
            await tx`INSERT INTO hr_contract_ignored (chiave, nome) VALUES (${key}, ${label.slice(0, 200)}) ON CONFLICT (chiave) DO NOTHING`;
          }
          // Senza scelta (o "non importare"): si propone all'utente con i suggerimenti, nessuna scrittura
          skipped += list.length;
          const sug = suggest(canon);
          if (decision === undefined || decision === 'later') newPeople.push({ key, name: label, contracts: list.length, suggestions: sug.list, best: sug.best });
          if (decision === 'later') { laterCount++; laterContracts += list.length; continue; }
          issues.push({ type: 'Non in anagrafica', name: label, note: `${list.length} contratti non importati${sug.list.length ? ` · simile a: ${sug.list.map(x => x.label).join('; ')}` : ''}` });
          continue;
        }
        issues.push({ type: 'Creato', name: label, note: `nuova scheda interinale (${list.length} contratti)` });
        // Persona non ancora in anagrafica: si crea come interinale (cessata se tutti i contratti sono finiti)
        const longest = list.reduce((a, b) => (b.nome.length > a.nome.length ? b : a)).nome;
        const inizio = list.map(r => r.inizio).sort()[0];
        const ongoing = list.some(r => !r.fine || r.fine > today);
        const ultimaFine = list.map(r => r.fine ?? '').sort().pop() || null;
        const [emp] = await tx<{ id: number }[]>`
          INSERT INTO hr_employee ${tx({
            nome: titleCase(longest), cognome: titleCase(first.cognome),
            tipo_contratto: 'INTERINALE',
            data_assunzione: inizio,
            data_cessazione: ongoing ? null : ultimaFine,
            stato: ongoing ? 'attivo' : 'cessato',
            note: IMPORT_NOTE,
            nome_teamsystem: label.slice(0, 200),
          })}
          RETURNING id`;
        employeeId = emp.id; created++;
        const nuova: Person = { id: emp.id, cognome: titleCase(first.cognome), nome: titleCase(longest), nome_osti: null, nome_teamsystem: label.slice(0, 200) };
        employees.push(nuova);
        indexPerson(nuova);
      }

      for (const r of list) {
        if (await registraContratto(tx, employeeId, { ...r, tipo: 'INTERINALE' }, user, today, 'Contratto interinale')) contracts++;
        else duplicates++;
      }
    }
    if (laterCount) issues.push({ type: 'In sospeso', name: `${laterCount} persone`, note: `${laterContracts} contratti non importati: ricompaiono al prossimo import` });
    if (dry_run) throw new DryRun();
    return { created, linked, contracts, duplicates };
  });
  } catch (err) {
    if (!(err instanceof DryRun)) throw err;
    return c.json({ dry_run: true, new_people: newPeople, employees: allEmployees, ignored_count: ignoredCount, skipped, issues });
  }

  await auditLog({ userId: user.id, username: user.username, action: 'hr.contracts.import', entity: 'hr_employee_contract', details: result });
  return c.json({ ...result, skipped, ignored_count: ignoredCount, issues, new_people: newPeople });
});

// Svuota l'elenco delle persone «Non importare più»: al prossimo import ricompaiono
hrContractRoutes.delete('/ignored', requireManage('hr'), async (c) => {
  const user = c.get('user');
  const rows = await db`DELETE FROM hr_contract_ignored RETURNING chiave`;
  await auditLog({ userId: user.id, username: user.username, action: 'hr.contracts.ignored_reset', entity: 'hr_contract_ignored', details: { count: rows.length } });
  return c.json({ ripristinate: rows.length });
});

// Contratti di una persona già abbinata (import elenco Osti: più righe di Osti per la stessa persona =
// più contratti). Stessa registrazione dell'import interinali; non cambia stato né date della scheda.
const contrattiOstiSchema = z.object({
  contratti: z.array(z.object({
    matricola:   z.string().max(30).optional().nullable(),
    qualifica:   z.string().max(100).optional().nullable(),
    tipo:        z.enum(['STR', 'INTERINALE', 'ESTERNO']).optional().nullable(),
    data_inizio: z.string().regex(ISO),
    data_fine:   z.string().regex(ISO).optional().nullable(),
  }).refine(r => !r.data_fine || r.data_fine >= r.data_inizio, { message: 'data fine prima della data inizio' })).min(1).max(50),
});

hrContractRoutes.post('/employee/:id', requireManage('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const { contratti } = await parseBody(c, contrattiOstiSchema);
  const user = c.get('user');
  const today = todayRome();

  const [emp] = await db`SELECT id FROM hr_employee WHERE id = ${id}`;
  if (!emp) throw new HTTPException(404, { message: 'Dipendente non trovato' });

  const result = await db.begin(async (tx) => {
    let added = 0, duplicates = 0;
    for (const r of contratti) {
      const ok = await registraContratto(tx, id, {
        matricola: r.matricola?.trim() || null, qualifica: r.qualifica?.trim() || null,
        inizio: r.data_inizio, fine: r.data_fine || null, tipo: r.tipo ?? null,
      }, user, today, 'Contratto Osti');
      if (ok) added++; else duplicates++;
    }
    // Registrati i contratti, l'ultimo prende la data di cessazione della scheda (la scheda è già aggiornata: l'ordine conta)
    const [sc] = await tx<{ d: string | null }[]>`SELECT data_cessazione::text AS d FROM hr_employee WHERE id = ${id}`;
    await allineaUltimoContratto(tx, id, sc?.d ?? null, user, false, true);
    return { added, duplicates };
  });

  await auditLog({ userId: user.id, username: user.username, action: 'hr.contracts.osti', entity: 'hr_employee_contract', entityId: id, details: result });
  return c.json(result);
});

// Correzione a mano di un contratto (date, matricola, qualifica, tipo). Il contratto resta com'è deciso qui:
// né l'import interinali né la sync Osti lo toccano più (colonna «modificato»). Le date d'origine si
// ricordano alla prima modifica, così la sync riconosce la stessa riga e non ne crea una nuova.
const editSchema = z.object({
  matricola:   z.string().max(30).optional().nullable(),
  qualifica:   z.string().max(100).optional().nullable(),
  tipo:        z.enum(['STR', 'INTERINALE', 'ESTERNO']).optional().nullable(),
  data_inizio: z.string().regex(ISO),
  data_fine:   z.string().regex(ISO).optional().nullable(),
}).refine(r => !r.data_fine || r.data_fine >= r.data_inizio, { message: 'La data di fine è prima della data di inizio' });

// ─── Allineamento «Fine contratto / cessazione» della scheda ⇄ fine dell'ultimo contratto ───
// L'ultimo contratto è il più recente per data di inizio. Scheda → contratto: quando la data di cessazione
// della scheda cambia a mano (scheda, import Excel date). Contratto → scheda: quando si modifica o elimina un contratto.

export type EsitoAllineamento = 'nessun_contratto' | 'gia_uguale' | 'incompatibile' | 'allinea';

// Cosa fare con l'ultimo contratto quando la scheda ha la data `fine` (null = nessuna cessazione)
export function decidiAllineamento(ultimo: { data_inizio: string; data_fine: string | null } | undefined, fine: string | null): EsitoAllineamento {
  if (!ultimo) return 'nessun_contratto';
  if ((ultimo.data_fine ?? null) === (fine ?? null)) return 'gia_uguale';
  if (fine && fine < ultimo.data_inizio) return 'incompatibile';   // la fine non può precedere l'inizio del contratto
  return 'allinea';
}

interface Attore { id: number | null; display_name: string }

// Scheda → contratto. Chi non ha contratti non cambia. Il contratto resta «corretto a mano» (come dalla modifica
// del contratto): né l'import interinali né la sync Osti lo duplicano; da quel momento non ne seguono più le date.
// Gira nella transazione del chiamante. senzaEventi = import «senza storico»: nessun evento in timeline.
// nonRiaprire = non riaprire un contratto GIÀ FINITO quando la scheda non ha data di cessazione (usato dalla sync Osti);
// un contratto con fine futura (scadenza tolta, es. riga Osti in corso senza fine) invece si riapre.
// Fine contratto già trascorsa (l'ultimo giorno, oggi compreso, il contratto è ancora valido)
export const contrattoGiaFinito = (fine: string | null, today: string) => !!fine && fine < today;

export type RisultatoAllineamento = { esito: EsitoAllineamento | 'duplicato'; id?: number; prima?: string | null; dopo?: string | null };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function allineaUltimoContratto(tx: any, employeeId: number, fine: string | null, user: Attore, senzaEventi = false, nonRiaprire = false): Promise<RisultatoAllineamento> {
  const today = todayRome();
  const [ultimo] = await tx<{ id: number; matricola: string | null; qualifica: string | null; tipo: string | null; data_inizio: string; data_fine: string | null }[]>`
    SELECT id, matricola, qualifica, tipo, data_inizio::text AS data_inizio, data_fine::text AS data_fine
    FROM hr_employee_contract WHERE employee_id = ${employeeId}
    ORDER BY data_inizio DESC, id DESC LIMIT 1 FOR UPDATE`;
  const esito = decidiAllineamento(ultimo, fine);
  if (esito !== 'allinea') return { esito };
  // Sync Osti: scheda senza cessazione e ultimo contratto già chiuso = dati in contrasto, non si riapre da solo (resta in «Verifica date contratti»)
  if (nonRiaprire && !fine && contrattoGiaFinito(ultimo.data_fine, today)) return { esito: 'incompatibile', id: ultimo.id };
  const [dup] = await tx`
    SELECT id FROM hr_employee_contract
    WHERE employee_id = ${employeeId} AND id <> ${ultimo.id} AND data_inizio = ${ultimo.data_inizio}::date
      AND COALESCE(data_fine, 'infinity'::date) = COALESCE(${fine}::date, 'infinity'::date)`;
  if (dup) return { esito: 'duplicato', id: ultimo.id };
  await scriviCorrezioneContratto(tx, ultimo.id, { ...ultimo, data_fine: fine }, user, today, senzaEventi);
  return { esito, id: ultimo.id, prima: ultimo.data_fine, dopo: fine };
}

// Un «cessato» il cui ultimo contratto è già iniziato e resta aperto o finisce in futuro (es. interinale scaduto,
// poi il contratto è stato allungato a mano) torna «attivo». Un contratto che inizia in futuro non lo riattiva ancora.
export function contrattoRiattivaCessato(stato: string | null, ultimo: { data_inizio: string; data_fine: string | null }, today: string): boolean {
  return stato === 'cessato' && ultimo.data_inizio <= today && (!ultimo.data_fine || ultimo.data_fine >= today);
}

// Contratto → scheda (solo dopo la modifica dell'ultimo contratto): la scheda prende la sua fine.
// Non si tocca: data bloccata da HR, persona senza contratti. Una persona «cessato» il cui ultimo contratto è
// aperto o finisce in futuro torna attiva (evento «Modifica: Stato», non «rientro»; vedi contrattoRiattivaCessato). Elimina un contratto
// NON allinea la scheda: cancellare l'ultimo contratto non deve poter mettere a «cessato» chi è in servizio.
// Silenzioso: l'evento di fine contratto lo ha già scritto la modifica del contratto (niente doppioni).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function allineaSchedaAlContratto(tx: any, employeeId: number, user: Attore, today: string) {
  const [ultimo] = await tx<{ data_inizio: string; data_fine: string | null }[]>`
    SELECT data_inizio::text AS data_inizio, data_fine::text AS data_fine FROM hr_employee_contract
    WHERE employee_id = ${employeeId} ORDER BY data_inizio DESC, id DESC LIMIT 1`;
  if (!ultimo) return;
  const [emp] = await tx`SELECT *, data_cessazione::text AS cessazione_txt FROM hr_employee WHERE id = ${employeeId} FOR UPDATE`;
  if (!emp || emp.data_cessazione_bloccata) return;
  if (contrattoRiattivaCessato(emp.stato, ultimo, today)) {
    await applyEmployeeUpdate(employeeId, emp, { stato: 'attivo', data_cessazione: ultimo.data_fine }, { silent: false, actor: user, tx, riattivazioneComeModifica: true });
    return;
  }
  if ((emp.cessazione_txt ?? null) === ultimo.data_fine) return;
  if (emp.stato === 'cessato' && (!ultimo.data_fine || ultimo.data_fine > today)) return;   // contratto futuro: resta cessato fino all'inizio
  await applyEmployeeUpdate(employeeId, emp, { data_cessazione: ultimo.data_fine }, { silent: true, actor: user, tx });
}

// ─── Ogni persona ha almeno un contratto ───
// Contratto ricavato dalla scheda: inizio = data assunzione, fine = data cessazione (aperto se manca).
export type TipoContratto = 'STR' | 'INTERINALE' | 'ESTERNO';
export const tipoDaScheda = (t: string | null | undefined): TipoContratto =>
  /interin/i.test(t ?? '') ? 'INTERINALE' : /estern/i.test(t ?? '') ? 'ESTERNO' : 'STR';

export interface SchedaPerContratto {
  id: number; matricola: string | null; mansione: string | null; tipo_contratto: string | null; stato: string | null;
  data_assunzione: string | null; data_cessazione: string | null;
}

// Perché la scheda non può dare un contratto (null = si può creare)
export function problemaContrattoDaScheda(e: SchedaPerContratto): string | null {
  if (!e.data_assunzione) return 'manca la data di assunzione';
  if (e.data_cessazione && e.data_cessazione < e.data_assunzione) return 'la cessazione è prima dell\'assunzione';
  if (e.stato === 'cessato' && !e.data_cessazione) return 'cessato senza data di cessazione';
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function creaContrattoDaScheda(tx: any, e: SchedaPerContratto, user: Attore, today: string): Promise<boolean> {
  if (problemaContrattoDaScheda(e)) return false;
  return registraContratto(tx, e.id, {
    matricola: e.matricola, qualifica: e.mansione, inizio: e.data_assunzione!, fine: e.data_cessazione, tipo: tipoDaScheda(e.tipo_contratto),
  }, user, today, 'Contratto dalla scheda');
}

const SENZA_CONTRATTI = (q: typeof db) => q<(SchedaPerContratto & { cognome: string; nome: string })[]>`
  SELECT e.id, e.cognome, e.nome, e.matricola, e.mansione, e.tipo_contratto, e.stato,
         e.data_assunzione::text AS data_assunzione, e.data_cessazione::text AS data_cessazione
  FROM hr_employee e
  WHERE NOT EXISTS (SELECT 1 FROM hr_employee_contract k WHERE k.employee_id = e.id)
  ORDER BY e.cognome, e.nome`;

// Elenco delle schede senza contratti, con il contratto che si creerebbe (o il motivo per cui non si può)
hrContractRoutes.get('/mancanti', requireManage('hr'), async (c) => {
  const rows = await SENZA_CONTRATTI(db);
  return c.json(rows.map(e => ({
    id: e.id, cognome: e.cognome, nome: e.nome, stato: e.stato,
    inizio: e.data_assunzione, fine: e.data_cessazione, tipo: tipoDaScheda(e.tipo_contratto),
    problema: problemaContrattoDaScheda(e),
  })));
});

const mancantiSchema = z.object({ ids: z.array(z.number().int().positive()).min(1).max(5000) });

// Crea il contratto per le schede scelte. Date e tipo si rileggono dal database (non dal browser) e solo
// per chi è ancora senza contratti.
hrContractRoutes.post('/mancanti', requireManage('hr'), async (c) => {
  const { ids } = await parseBody(c, mancantiSchema);
  const user = c.get('user');
  const today = todayRome();
  const scelte = new Set(ids);
  const rows = (await SENZA_CONTRATTI(db)).filter(e => scelte.has(e.id));
  let creati = 0;
  const saltati: { id: number; nome: string; motivo: string }[] = [];
  for (const e of rows) {
    const nome = `${e.cognome} ${e.nome}`;
    const problema = problemaContrattoDaScheda(e);
    if (problema) { saltati.push({ id: e.id, nome, motivo: problema }); continue; }
    const ok = await db.begin(tx => creaContrattoDaScheda(tx, e, user, today));
    if (ok) creati++; else saltati.push({ id: e.id, nome, motivo: 'contratto eliminato in passato: non si ricrea' });
  }
  await auditLog({ userId: user.id, username: user.username, action: 'hr.contracts.mancanti', entity: 'hr_employee_contract', details: { creati, saltati: saltati.length } });
  return c.json({ creati, saltati });
});

// «Verifica date contratti» → «Aggiorna»: si tiene la data più avanti tra scheda e ultimo contratto.
// Solo quando entrambe le date ci sono: se ne manca una (contratto aperto o scheda senza cessazione) decide HR.
export interface RigaDiscrepanza {
  stato: string | null; data_cessazione: string | null; data_cessazione_bloccata: boolean | null;
  contratto_inizio: string; contratto_fine: string | null;
}
export type DecisioneRiallineo =
  | { azione: 'contratto' | 'scheda'; dopo: string; motivo: null }
  | { azione: null; dopo: null; motivo: string };

export function decidiRiallineo(r: RigaDiscrepanza, today: string): DecisioneRiallineo {
  const no = (motivo: string): DecisioneRiallineo => ({ azione: null, dopo: null, motivo });
  if (r.data_cessazione_bloccata) return no('data bloccata da HR');
  if (!r.data_cessazione || !r.contratto_fine) return no(r.contratto_fine ? 'la scheda non ha cessazione: da controllare' : 'contratto senza fine: da controllare');
  if (r.data_cessazione === r.contratto_fine) return no('già uguali');
  if (r.data_cessazione > r.contratto_fine) {
    if (r.data_cessazione < r.contratto_inizio) return no('la cessazione è prima dell\'inizio del contratto');
    return { azione: 'contratto', dopo: r.data_cessazione, motivo: null };
  }
  if (r.stato === 'cessato' && r.contratto_fine > today) return no('scheda cessata ma il contratto finisce in futuro: da controllare');
  return { azione: 'scheda', dopo: r.contratto_fine, motivo: null };
}

export interface DatiContratto {
  matricola?: string | null; qualifica?: string | null; tipo?: string | null;
  data_inizio: string; data_fine?: string | null;
}

// Scrive la correzione a mano di un contratto (con eventi della timeline). Usata dalla modifica dalla scheda
// e dall'allineamento con la data di cessazione della scheda.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function scriviCorrezioneContratto(tx: any, id: number, b: DatiContratto, user: { id: number | null; display_name: string }, today: string, senzaEventi = false, registraModifica = false) {
  const fine = b.data_fine || null;
  const [old] = await tx<{ employee_id: number; data_inizio: string; data_fine: string | null; orig_inizio: string | null; modificato: boolean }[]>`
    SELECT employee_id, data_inizio::text AS data_inizio, data_fine::text AS data_fine, orig_inizio::text AS orig_inizio, modificato
    FROM hr_employee_contract WHERE id = ${id} FOR UPDATE`;
  if (!old) throw new HTTPException(404, { message: 'Contratto non trovato' });
  const [dup] = await tx`
    SELECT id FROM hr_employee_contract
    WHERE employee_id = ${old.employee_id} AND id <> ${id} AND data_inizio = ${b.data_inizio}::date
      AND COALESCE(data_fine, 'infinity'::date) = COALESCE(${fine}::date, 'infinity'::date)`;
  if (dup) throw new HTTPException(409, { message: 'Esiste già un contratto con queste date' });
  await tx`
    UPDATE hr_employee_contract SET
      matricola = ${b.matricola?.trim() || null}, qualifica = ${b.qualifica?.trim() || null}, tipo = ${b.tipo ?? null},
      data_inizio = ${b.data_inizio}::date, data_fine = ${fine}::date,
      modificato = true,
      orig_inizio = CASE WHEN modificato THEN orig_inizio ELSE ${old.data_inizio}::date END,
      orig_fine   = CASE WHEN modificato THEN orig_fine   ELSE ${old.data_fine}::date END
    WHERE id = ${id}`;
  // Timeline: gli eventi creati da questo contratto seguono le nuove date (altrimenti «Ricostruisci eventi» li duplicherebbe)
  if (!senzaEventi && (old.data_inizio !== b.data_inizio || old.data_fine !== fine)) {
    await tx`
      UPDATE hr_employee_event SET event_date = ${b.data_inizio}::date, end_date = ${fine}::date
      WHERE employee_id = ${old.employee_id} AND event_type = 'assunzione' AND event_date = ${old.data_inizio}::date
        AND NOT EXISTS (SELECT 1 FROM hr_employee_event x WHERE x.employee_id = ${old.employee_id} AND x.event_type = 'assunzione' AND x.event_date = ${b.data_inizio}::date AND x.id <> hr_employee_event.id)`;
    if (old.data_fine && old.data_fine !== fine) {
      await tx`
        DELETE FROM hr_employee_event
        WHERE employee_id = ${old.employee_id} AND event_type = 'cessazione' AND event_date = ${old.data_fine}::date AND note LIKE 'Fine %'`;
    }
    if (fine && fine < today) {
      await tx`
        INSERT INTO hr_employee_event (employee_id, event_type, event_date, note, created_by_user_id, created_by_name)
        SELECT ${old.employee_id}::int, 'cessazione'::hr_event_type, ${fine}::date, 'Fine contratto (corretto a mano)'::text, ${user.id}::int, ${user.display_name}::text
        WHERE NOT EXISTS (SELECT 1 FROM hr_employee_event WHERE employee_id = ${old.employee_id} AND event_type = 'cessazione' AND event_date = ${fine}::date)`;
    }
  }
  // Correzione fatta a mano dalla scheda: una riga nella cronologia per ogni data cambiata (da → a), con l'ora in cui è stata fatta.
  // (Gli eventi «Assunzione» del contratto si aggiornano sul posto e non mostrano quando.) Non per l'allineamento automatico:
  // lì la modifica della data di cessazione è già registrata dalla scheda.
  if (registraModifica && !senzaEventi) {
    const dataIt = (v: string | null) => (v ? v.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1') : '—');
    const cambi = [
      { label: 'Inizio contratto', da: old.data_inizio, a: b.data_inizio },
      { label: 'Fine contratto', da: old.data_fine, a: fine },
    ].filter(c => c.da !== c.a);
    for (const c of cambi) {
      await tx`
        INSERT INTO hr_employee_event (employee_id, event_type, event_date, from_value, to_value, note, created_by_user_id, created_by_name)
        VALUES (${old.employee_id}, 'altro'::hr_event_type, ${today}::date, ${dataIt(c.da)}, ${dataIt(c.a)}, ${`Modifica: ${c.label}`}, ${user.id}, ${user.display_name})`;
    }
  }
  return { employee_id: old.employee_id, prima: { inizio: old.data_inizio, fine: old.data_fine } };
}

hrContractRoutes.patch('/:id', requireManage('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const b = await parseBody(c, editSchema);
  const user = c.get('user');
  const fine = b.data_fine || null;
  const today = todayRome();

  // Scrittura del contratto e allineamento della scheda nella stessa transazione
  const out = await db.begin(async (tx) => {
    const ultimoId = async () => (await tx<{ id: number }[]>`
      SELECT id FROM hr_employee_contract
      WHERE employee_id = (SELECT employee_id FROM hr_employee_contract WHERE id = ${id})
      ORDER BY data_inizio DESC, id DESC LIMIT 1`)[0]?.id;
    const eraUltimo = (await ultimoId()) === id;
    const r = await scriviCorrezioneContratto(tx, id, b, user, today, false, true);
    // La scheda segue solo se questo contratto era o è diventato l'ultimo (correggerne uno vecchio non la cambia)
    if (eraUltimo || (await ultimoId()) === id) await allineaSchedaAlContratto(tx, r.employee_id, user, today);
    return r;
  });

  await auditLog({ userId: user.id, username: user.username, action: 'hr.contracts.edit', entity: 'hr_employee_contract', entityId: id, details: { ...out, dopo: { inizio: b.data_inizio, fine } } });
  return c.json({ ok: true });
});

// Eliminazione di un contratto (es. registrato per errore). Toglie anche gli eventi della timeline creati
// da quel contratto (assunzione/fine contratto), se nessun altro contratto li usa, così «Ricostruisci eventi»
// non li fa riapparire. Inizio e fine (anche d'origine) si salvano in hr_contract_eliminato: import interinali e sync Osti
// (entrambi via registraContratto) non ricreano il contratto.
hrContractRoutes.delete('/:id', requireManage('hr'), async (c) => {
  const id = parseInt(c.req.param('id') ?? '', 10);
  if (isNaN(id)) throw new HTTPException(400, { message: 'ID non valido' });
  const user = c.get('user');

  const out = await db.begin(async (tx) => {
    // Ogni persona deve avere almeno un contratto: l'unico non si elimina (si correggono le date)
    const [n] = await tx<{ tot: number }[]>`
      SELECT COUNT(*)::int AS tot FROM hr_employee_contract
      WHERE employee_id = (SELECT employee_id FROM hr_employee_contract WHERE id = ${id})`;
    if (n && n.tot <= 1) throw new HTTPException(409, { message: "È l'unico contratto della persona: ognuno deve averne almeno uno. Correggi le date invece di eliminarlo." });
    const [old] = await tx<{ employee_id: number; data_inizio: string; data_fine: string | null; tipo: string | null; orig_inizio: string | null; orig_fine: string | null; modificato: boolean }[]>`
      DELETE FROM hr_employee_contract WHERE id = ${id}
      RETURNING employee_id, data_inizio::text AS data_inizio, data_fine::text AS data_fine, tipo, orig_inizio::text AS orig_inizio, orig_fine::text AS orig_fine, modificato`;
    if (!old) throw new HTTPException(404, { message: 'Contratto non trovato' });
    // Si ricordano le date: import CSV e sync Osti non lo ricreano (come per i contratti modificati)
    await tx`
      INSERT INTO hr_contract_eliminato (employee_id, data_inizio, data_fine, orig_inizio, orig_fine)
      VALUES (${old.employee_id}, ${old.data_inizio}::date, ${old.data_fine}::date,
              ${(old.modificato ? old.orig_inizio : null) ?? old.data_inizio}::date, ${old.modificato ? old.orig_fine : old.data_fine}::date)`;
    await tx`
      DELETE FROM hr_employee_event
      WHERE employee_id = ${old.employee_id} AND event_type = 'assunzione' AND event_date = ${old.data_inizio}::date
        AND NOT EXISTS (SELECT 1 FROM hr_employee_contract x WHERE x.employee_id = ${old.employee_id} AND x.data_inizio = ${old.data_inizio}::date)`;
    if (old.data_fine) {
      await tx`
        DELETE FROM hr_employee_event
        WHERE employee_id = ${old.employee_id} AND event_type = 'cessazione' AND event_date = ${old.data_fine}::date AND note LIKE 'Fine %'
          AND NOT EXISTS (SELECT 1 FROM hr_employee_contract x WHERE x.employee_id = ${old.employee_id} AND x.data_fine = ${old.data_fine}::date)`;
    }
    return { employee_id: old.employee_id, inizio: old.data_inizio, fine: old.data_fine, tipo: old.tipo };
  });

  await auditLog({ userId: user.id, username: user.username, action: 'hr.contracts.delete', entity: 'hr_employee_contract', entityId: id, details: out });
  return c.json({ ok: true });
});
