// Filtri per stazione («tavoli»): decidono quali ordini di una fase può prendere una stazione.
//  - Una stazione SENZA filtri prende tutto delle sue fasi (comportamento di prima).
//  - Filtri sullo stesso campo (non negati): basta che UNO coincida (O). Campi diversi: tutti devono coincidere (E).
//  - Un filtro negato (negate) esclude l'ordine se coincide.
//  - Campo vuoto nell'ordine (es. modello non ancora mandato da iKnow): i filtri positivi non coincidono, i negati sì.
//  - Operatore «empty»: coincide quando il campo è vuoto. «NON deve essere vuoto» = filtro negato con empty.
// Il confronto è senza maiuscole/minuscole e ignora gli spazi ai bordi. Niente regex: un'espressione sbagliata
// in una schermata di configurazione non deve poter bloccare la coda.
// La logica sta in SQL perché serve sia al claim (una stazione) sia al conteggio degli ordini senza stazione.
import { z } from 'zod';
import { db } from '../../db/client.js';

export const RULE_FIELDS = ['modello', 'componente', 'commessa', 'seriale'] as const;
export const RULE_OPS = ['equals', 'starts_with', 'empty'] as const;   // empty = campo vuoto (il valore non serve)
export const MAX_RULES = 20;

export const RuleBody = z.object({
  field: z.enum(RULE_FIELDS),
  op: z.enum(RULE_OPS),
  negate: z.boolean().default(false),
  value: z.string().trim().max(64).default(''),
}).refine(r => r.op === 'empty' || r.value.length > 0, { message: 'Valore obbligatorio', path: ['value'] })
  .transform(r => (r.op === 'empty' ? { ...r, value: '' } : r));
export const RulesBody = z.object({ rules: z.array(RuleBody).max(MAX_RULES) });

// Gli alias (j = ordine, p/q/n = filtri) sono costanti di questo file, mai dati dell'utente.
const ruleValue = (r: string) => db`(CASE ${db.unsafe(r)}.field
  WHEN 'modello' THEN j.modello WHEN 'componente' THEN j.componente
  WHEN 'commessa' THEN j.commessa WHEN 'seriale' THEN j.seriale END)`;

const ruleMatches = (r: string) => db`COALESCE(
  CASE ${db.unsafe(r)}.op
    WHEN 'empty' THEN COALESCE(btrim(${ruleValue(r)}), '') = ''
    WHEN 'equals' THEN upper(btrim(${ruleValue(r)})) = upper(btrim(${db.unsafe(r)}.value))
    ELSE left(upper(btrim(${ruleValue(r)})), length(btrim(${db.unsafe(r)}.value))) = upper(btrim(${db.unsafe(r)}.value))
  END, FALSE)`;

type TabellaFiltri = 'photo_station_rules' | 'photo_station_ia_rules';

// `tabella` è sempre una delle due costanti sopra, mai dati dell'utente.
const accepts = (tabella: TabellaFiltri, stationId: ReturnType<typeof db>) => db`(
  NOT EXISTS (
    SELECT 1 FROM ${db(tabella)} p WHERE p.station_id = ${stationId} AND NOT p.negate
      AND NOT EXISTS (SELECT 1 FROM ${db(tabella)} q WHERE q.station_id = ${stationId} AND NOT q.negate AND q.field = p.field AND ${ruleMatches('q')})
  )
  AND NOT EXISTS (SELECT 1 FROM ${db(tabella)} n WHERE n.station_id = ${stationId} AND n.negate AND ${ruleMatches('n')})
)`;

/** Condizione SQL: la stazione `stationId` accetta l'ordine `j`. Va usata in una query con l'alias `j` su photo_jobs. */
export const stationAccepts = (stationId: ReturnType<typeof db>) => accepts('photo_station_rules', stationId);

/** Condizione SQL: l'ordine `j`, preso dalla stazione `stationId`, va anche all'IA. A differenza del tavolo, SENZA filtri
 *  non va niente all'IA (decisione prudente: l'invio si accende solo scrivendo un filtro, o col pulsante a mano). */
export const stationSendsToIa = (stationId: ReturnType<typeof db>) => db`(
  EXISTS (SELECT 1 FROM photo_station_ia_rules e WHERE e.station_id = ${stationId}) AND ${accepts('photo_station_ia_rules', stationId)}
)`;

/** Ordini in coda che nessuna stazione attiva (non revocata) accetterebbe: restano fermi finché non si cambia un filtro. */
export async function countUnrouted(): Promise<number> {
  const [r] = await db`
    SELECT count(*)::int AS n FROM photo_jobs j
    WHERE j.status = 'pending'
      AND NOT EXISTS (
        SELECT 1 FROM photo_stations s
        WHERE s.revoked_at IS NULL AND j.phase = ANY(s.phases) AND ${stationAccepts(db`s.id`)}
      )
  `;
  return r!.n as number;
}
