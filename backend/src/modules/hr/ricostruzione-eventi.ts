import { db } from '../../db/client.js';

// Ricostruzione dello storico: crea gli eventi che mancano partendo dai dati attuali (contratti, date della
// scheda, richieste di malattia/infortunio approvate). Solo aggiunte: non cancella e non modifica nulla,
// quindi si può rilanciare senza duplicare (un evento esiste se c'è già lo stesso tipo alla stessa data).

export interface EventoMancante {
  employee_id: number;
  persona: string;
  event_type: string;
  event_date: string;
  end_date: string | null;
  from_value: string | null;
  to_value: string | null;
  note: string;
}

export interface EsitoRicostruzione {
  eseguito: boolean;
  totale: number;
  per_tipo: Record<string, number>;
  esempi: { persona: string; tipo: string; data: string }[];
}

const AUTORE = 'Ricostruzione storico';

export async function eventiMancanti(q: typeof db = db): Promise<EventoMancante[]> {
  const rows = await q<EventoMancante[]>`
    SELECT c.employee_id, (e.cognome || ' ' || e.nome) AS persona, c.event_type,
           c.event_date::text AS event_date, c.end_date::text AS end_date, c.from_value, c.to_value, c.note
    FROM (
      -- assunzione di ogni contratto
      SELECT k.employee_id, 'assunzione' AS event_type, k.data_inizio AS event_date, k.data_fine AS end_date,
             NULL::text AS from_value, k.qualifica::text AS to_value,
             'Contratto ' || CASE k.tipo WHEN 'STR' THEN 'STR' WHEN 'ESTERNO' THEN 'esterno' ELSE 'interinale' END
               || COALESCE(' · matricola ' || k.matricola, '') || ' (ricostruito)' AS note
      FROM hr_employee_contract k
      UNION ALL
      -- fine di ogni contratto già concluso
      SELECT k.employee_id, 'cessazione', k.data_fine, NULL, NULL, NULL,
             'Fine contratto ' || CASE k.tipo WHEN 'STR' THEN 'STR' WHEN 'ESTERNO' THEN 'esterno' ELSE 'interinale' END || ' (ricostruito)'
      FROM hr_employee_contract k
      WHERE k.data_fine <= CURRENT_DATE
      UNION ALL
      -- assunzione dalla scheda: solo per chi non ha contratti né alcun evento di assunzione
      SELECT s.id, 'assunzione', s.data_assunzione, NULL, NULL, s.mansione::text, 'Dalla scheda (ricostruito)'
      FROM hr_employee s
      WHERE NOT EXISTS (SELECT 1 FROM hr_employee_contract k WHERE k.employee_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM hr_employee_event v WHERE v.employee_id = s.id AND v.event_type = 'assunzione')
      UNION ALL
      -- cessazione dalla scheda
      SELECT s.id, 'cessazione', s.data_cessazione, NULL, 'attivo', 'cessato', 'Dalla scheda (ricostruito)'
      FROM hr_employee s
      WHERE s.stato = 'cessato' AND s.data_cessazione IS NOT NULL AND s.data_cessazione <= CURRENT_DATE
      UNION ALL
      -- malattia e infortunio approvati
      SELECT r.employee_id, r.tipo::text, r.data_inizio, r.data_fine, NULL, NULL,
             COALESCE(NULLIF(r.motivo, '') || ' ', '') || '(ricostruito)'
      FROM hr_request r
      WHERE r.stato = 'approvata' AND r.tipo IN ('malattia', 'infortunio')
    ) c
    JOIN hr_employee e ON e.id = c.employee_id
    WHERE NOT EXISTS (
      SELECT 1 FROM hr_employee_event v
      WHERE v.employee_id = c.employee_id AND v.event_type::text = c.event_type AND v.event_date = c.event_date)
    ORDER BY e.cognome, e.nome, c.event_date
  `;
  // Stessa persona, stesso tipo e stessa data da più fonti (es. fine contratto e cessazione della scheda): ne vale uno
  const visti = new Set<string>();
  return rows.filter(r => {
    const key = `${r.employee_id}|${r.event_type}|${r.event_date}`;
    if (visti.has(key)) return false;
    visti.add(key);
    return true;
  });
}

export async function ricostruisciEventi(esegui: boolean): Promise<EsitoRicostruzione> {
  // Simulazione: solo conta. Esecuzione: lock + calcolo + inserimenti nella stessa transazione, così due «Esegui»
  // insieme non calcolano lo stesso elenco e non duplicano gli eventi.
  const eventi = esegui
    ? await db.begin(async (txRaw) => {
        const tx = txRaw as unknown as typeof db;
        await tx`SELECT pg_advisory_xact_lock(hashtext('hr:ricostruisci-eventi'))`;
        const daCreare = await eventiMancanti(tx);
        for (const e of daCreare) {
          await tx`
            INSERT INTO hr_employee_event ${tx({
              employee_id: e.employee_id, event_type: e.event_type, event_date: e.event_date, end_date: e.end_date,
              from_value: e.from_value, to_value: e.to_value, note: e.note,
              created_by_user_id: null, created_by_name: AUTORE,
            })}
          `;
        }
        return daCreare;
      })
    : await eventiMancanti();
  const per_tipo: Record<string, number> = {};
  for (const e of eventi) per_tipo[e.event_type] = (per_tipo[e.event_type] ?? 0) + 1;

  return {
    eseguito: esegui,
    totale: eventi.length,
    per_tipo,
    esempi: eventi.slice(0, 20).map(e => ({ persona: e.persona, tipo: e.event_type, data: e.event_date })),
  };
}
