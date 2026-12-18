import { db } from '../../db/client.js';
import { logger } from '../../lib/logger.js';
import { todayRome } from '../../lib/date.js';

// Scrittura di una modifica alla scheda dipendente, con gli eventi automatici della timeline.
// La usano sia la rotta PATCH /employees/:id sia la sync automatica con Osti.

// Data (Date del DB o stringa) → YYYY-MM-DD; vuoto → null
const giorno = (v: unknown): string | null => {
  if (!v) return null;
  return (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
};
const dmy = (d: string | null): string | null => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : null);

// Campi della scheda che lasciano un evento «altro» quando cambiano. Riservati a HR e quindi esclusi
// (la timeline la vede anche il capo): codice_fiscale, nazionalita, tipo_nazionalita, note_hr, l68, import_warning.
// Reparto, mansione, livello, capo e cessazione hanno il loro evento dedicato (sopra).
type Kind = 'text' | 'date' | 'bool' | 'plants' | 'company' | 'tag' | 'account';
const CAMPI: Record<string, { label: string; kind?: Kind }> = {
  matricola: { label: 'Matricola' }, nome: { label: 'Nome' }, cognome: { label: 'Cognome' }, sesso: { label: 'Sesso' },
  data_nascita: { label: 'Data di nascita', kind: 'date' }, luogo_nascita: { label: 'Luogo di nascita' },
  email: { label: 'Email' }, telefono: { label: 'Telefono' },
  indirizzo: { label: 'Indirizzo' }, citta: { label: 'Città' }, provincia: { label: 'Provincia' }, cap: { label: 'CAP' },
  domicilio_indirizzo: { label: 'Domicilio: indirizzo' }, domicilio_citta: { label: 'Domicilio: città' },
  domicilio_provincia: { label: 'Domicilio: provincia' }, domicilio_cap: { label: 'Domicilio: CAP' },
  titolo_studio: { label: 'Titolo di studio' }, stato_civile: { label: 'Stato civile' },
  gruppo_orario: { label: 'Gruppo orario' }, nome_osti: { label: 'Nome Osti' }, nome_teamsystem: { label: 'Nome Team System' },
  badge: { label: 'Badge' }, transponder: { label: 'Transponder' }, terminale: { label: 'Terminale' },
  qualifica: { label: 'Qualifica' }, categoria: { label: 'Categoria' }, tipo_contratto: { label: 'Tipo contratto' },
  funzione_aziendale: { label: 'Funzione aziendale' }, part_time: { label: 'Part time' },
  indeterminato: { label: 'Indeterminato', kind: 'bool' }, indeterminato_data: { label: 'Data indeterminato', kind: 'date' },
  in_prova: { label: 'In prova', kind: 'bool' },
  plant_ids: { label: 'Plant', kind: 'plants' },
  contract_company_id: { label: 'Società contratto', kind: 'company' },
  tag_id: { label: 'Etichetta', kind: 'tag' },
  user_id: { label: 'Account collegato', kind: 'account' },
  data_assunzione: { label: "Data di assunzione", kind: 'date' },
  data_cessazione: { label: 'Data di cessazione', kind: 'date' },
  data_cessazione_bloccata: { label: 'Blocco data di cessazione', kind: 'bool' },
  note: { label: 'Note' },
};

// Valore normalizzato per confrontare vecchio e nuovo (vuoto = null; Date del DB = YYYY-MM-DD)
function norm(kind: Kind, v: unknown): string | null {
  if (kind === 'bool') return v ? '1' : '0';
  if (kind === 'plants') return Array.isArray(v) && v.length ? [...v].map(Number).sort((a, b) => a - b).join(',') : null;
  if (kind === 'date') return giorno(v);
  if (v == null) return null;
  return String(v).trim() || null;
}

// Nomi leggibili per gli id (plant, società, etichetta, account) coinvolti nei cambi
async function nomiPer(q: typeof db, cambi: { kind: Kind; prima: unknown; dopo: unknown }[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const idsDi = (kind: Kind): number[] => {
    const ids = new Set<number>();
    for (const c of cambi.filter(x => x.kind === kind)) {
      for (const v of [c.prima, c.dopo]) for (const id of Array.isArray(v) ? v : [v]) if (id != null && id !== '') ids.add(Number(id));
    }
    return [...ids];
  };
  const carica = async (kind: Kind, leggi: (ids: number[]) => Promise<{ id: number; nome: string }[]>) => {
    const ids = idsDi(kind);
    if (!ids.length) return;
    for (const r of await leggi(ids)) out.set(`${kind}:${r.id}`, r.nome);
  };
  await carica('plants',  async ids => await q`SELECT id, name AS nome FROM hr_plant WHERE id = ANY(${ids})` as unknown as { id: number; nome: string }[]);
  await carica('company', async ids => await q`SELECT id, name AS nome FROM hr_contract_company WHERE id = ANY(${ids})` as unknown as { id: number; nome: string }[]);
  await carica('tag',     async ids => await q`SELECT id, name AS nome FROM hr_employee_tag WHERE id = ANY(${ids})` as unknown as { id: number; nome: string }[]);
  await carica('account', async ids => await q`SELECT id, username AS nome FROM users WHERE id = ANY(${ids})` as unknown as { id: number; nome: string }[]);
  return out;
}

function mostra(kind: Kind, v: unknown, nomi: Map<string, string>): string | null {
  const n = norm(kind, v);
  if (n === null) return null;
  let t: string;
  if (kind === 'date') t = dmy(n) ?? n;
  else if (kind === 'bool') t = n === '1' ? 'Sì' : 'No';
  else if (kind === 'plants') t = n.split(',').map(id => nomi.get(`plants:${id}`) ?? id).join(', ');
  else if (kind === 'company' || kind === 'tag' || kind === 'account') t = nomi.get(`${kind}:${n}`) ?? n;
  else t = n;
  return t.length > 255 ? `${t.slice(0, 252)}...` : t;
}

export interface UpdateActor { id: number | null; display_name: string }

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function applyEmployeeUpdate(
  id: number,
  existing: Record<string, any>,
  updates: Record<string, any>,
  opts: {
    silent: boolean; actor: UpdateActor;
    tx?: typeof db;              // dentro una transazione (approvazione richieste di modifica)
    soloEventiBase?: boolean;    // sync Osti: ha già il suo evento riassuntivo, niente evento per campo
    riattivazioneComeModifica?: boolean;   // cessato → attivo perché la scadenza era stata dimenticata (non è un rientro): evento «Modifica: Stato»
  },
): Promise<void> {
  // Senza transazione del chiamante: UPDATE ed eventi vanno insieme (o niente), altrimenti una scheda
  // può restare «cessato» senza il suo evento, e `cessaScaduti` non la riprende più.
  if (!opts.tx) return db.begin(tx => applyEmployeeUpdate(id, existing, updates, { ...opts, tx: tx as unknown as typeof db }));
  const q = opts.tx;
  // Traccia nella timeline i cambi strutturali rilevanti prima di applicarli — con
  // nomi leggibili (non gli id grezzi) così la timeline ha senso per chi la legge.
  const events: { event_type: string; from_value: string | null; to_value: string | null; note?: string }[] = [];
  if (updates.reparto_id !== undefined && updates.reparto_id !== existing.reparto_id) {
    const ids = [existing.reparto_id, updates.reparto_id].filter((v): v is number => v != null);
    const names = ids.length
      ? new Map((await q`SELECT id, name FROM hr_department WHERE id = ANY(${ids})`).map((d: any) => [d.id, d.name]))
      : new Map();
    events.push({
      event_type: 'cambio_reparto',
      from_value: existing.reparto_id != null ? names.get(existing.reparto_id) ?? null : null,
      to_value: updates.reparto_id != null ? names.get(updates.reparto_id) ?? null : null,
    });
  }
  if (updates.mansione !== undefined && updates.mansione !== existing.mansione) {
    events.push({ event_type: 'cambio_mansione', from_value: existing.mansione, to_value: updates.mansione });
  }
  if (updates.livello !== undefined && updates.livello !== existing.livello) {
    events.push({ event_type: 'cambio_livello', from_value: existing.livello, to_value: updates.livello });
  }
  if (updates.capo_id !== undefined && updates.capo_id !== existing.capo_id) {
    const ids = [existing.capo_id, updates.capo_id].filter((v): v is number => v != null);
    const names = ids.length
      ? new Map((await q`SELECT id, (nome || ' ' || cognome) AS nome FROM hr_employee WHERE id = ANY(${ids})`).map((e: any) => [e.id, e.nome]))
      : new Map();
    events.push({
      event_type: 'cambio_capo',
      from_value: existing.capo_id != null ? names.get(existing.capo_id) ?? null : null,
      to_value: updates.capo_id != null ? names.get(updates.capo_id) ?? null : null,
    });
  }
  if (updates.stato === 'cessato' && existing.stato !== 'cessato') {
    updates.data_cessazione = updates.data_cessazione || todayRome();
    events.push({ event_type: 'cessazione', from_value: existing.stato, to_value: 'cessato' });
  }
  // Riattivazione: un dipendente che torna da 'cessato' non può restare con una
  // data di cessazione appesa, altrimenti resterebbe uno stato inconsistente.
  if (updates.stato !== undefined && updates.stato !== 'cessato' && existing.stato === 'cessato'
      && !(updates.data_cessazione && updates.data_cessazione >= todayRome())) {
    updates.data_cessazione = null;
  }
  // Data di cessazione già trascorsa: la persona è cessata (una data futura è solo la scadenza del contratto).
  // Vale per ogni modifica della data (scheda, sync Osti); chi ha già la data passata e non viene toccato
  // lo chiude `cessaScaduti` (job orario).
  const oggi = todayRome();
  if (updates.data_cessazione && String(updates.data_cessazione).slice(0, 10) < oggi
      && (updates.stato ?? existing.stato) !== 'cessato') {
    updates.stato = 'cessato';
    events.push({ event_type: 'cessazione', from_value: existing.stato, to_value: 'cessato' });
  }

  // Ogni altra modifica della scheda lascia un evento «altro» (da → a), uno per campo.
  // Non si duplica con gli eventi già sopra, né alla riattivazione (la data di cessazione si toglie da sola).
  if (!opts.soloEventiBase) {
    const riattivato = updates.stato !== undefined && updates.stato !== 'cessato' && existing.stato === 'cessato';
    const haCessazione = events.some(e => e.event_type === 'cessazione');
    if (updates.stato !== undefined && updates.stato !== existing.stato && updates.stato !== 'cessato') {
      events.push(riattivato && !opts.riattivazioneComeModifica
        ? { event_type: 'rientro', from_value: existing.stato, to_value: updates.stato }
        : { event_type: 'altro', from_value: existing.stato ?? null, to_value: updates.stato, note: 'Modifica: Stato' });
    }
    const cambi: { label: string; kind: Kind; prima: unknown; dopo: unknown }[] = [];
    for (const [campo, { label, kind = 'text' }] of Object.entries(CAMPI)) {
      if (updates[campo] === undefined) continue;
      if (campo === 'data_cessazione' && (riattivato || haCessazione)) continue;
      if (norm(kind, existing[campo]) !== norm(kind, updates[campo])) cambi.push({ label, kind, prima: existing[campo], dopo: updates[campo] });
    }
    if (cambi.length) {
      const nomi = await nomiPer(q, cambi);
      for (const c of cambi) {
        events.push({ event_type: 'altro', from_value: mostra(c.kind, c.prima, nomi), to_value: mostra(c.kind, c.dopo, nomi), note: `Modifica: ${c.label}` });
      }
    }
  }

  updates.updated_at = new Date();
  await q`UPDATE hr_employee SET ${db(updates)} WHERE id = ${id}`;

  if (opts.silent) events.length = 0;
  for (const ev of events) {
    const eventDate = ev.event_type === 'cessazione' && updates.data_cessazione
      ? updates.data_cessazione
      : todayRome();
    await q`
      INSERT INTO hr_employee_event ${db({
        employee_id: id,
        event_type: ev.event_type,
        event_date: eventDate,
        from_value: ev.from_value,
        to_value: ev.to_value,
        note: ev.note ?? null,
        created_by_user_id: opts.actor.id,
        created_by_name: opts.actor.display_name,
      })}
    `;
  }
}

// Modifica a mano della scheda: un «cessato» a cui si dà una data di cessazione futura (stato non toccato) è di nuovo
// in servizio fino a quella data. Senza questo resterebbe «cessato» con una cessazione futura.
export function schedaRiattivaCessato(statoAttuale: string | null, updates: Record<string, any>, oggi: string): boolean {
  if (statoAttuale !== 'cessato' || updates.stato !== undefined || !updates.data_cessazione) return false;
  return String(updates.data_cessazione).slice(0, 10) >= oggi;
}

const ACTOR_SISTEMA: UpdateActor = { id: null, display_name: 'Cessazione automatica' };

/**
 * Chi non è cessato ma ha una data di cessazione già trascorsa passa a «cessato» (con l'evento in timeline,
 * datato alla data di cessazione). Ritorna quante schede ha chiuso.
 */
export async function cessaScaduti(): Promise<number> {
  const oggi = todayRome();
  const rows = await db<{ id: number; stato: string; data_cessazione: string }[]>`
    SELECT id, stato, data_cessazione::text AS data_cessazione FROM hr_employee
    WHERE stato <> 'cessato' AND data_cessazione IS NOT NULL AND data_cessazione < ${oggi}`;
  let chiusi = 0;
  for (const r of rows) {
    try {
      await applyEmployeeUpdate(r.id, r, { stato: 'cessato', data_cessazione: r.data_cessazione }, { silent: false, actor: ACTOR_SISTEMA });
      chiusi++;
    } catch (err) {
      logger.error(`[hr] cessazione automatica scheda ${r.id} non riuscita: ${err instanceof Error ? err.message : err}`);   // le altre schede vanno avanti
    }
  }
  return chiusi;
}
