/**
 * WebThron → PostgreSQL unified sync.
 *
 * Single source of truth: webthron_events_history.
 * webthron_prod_cache is a VIEW on history (WHERE data_cache = CURRENT_DATE).
 *
 * Sync scope covers both Andon (monitor_linea_combo) AND Buffer (buffer_linea_combo).
 *
 * WebThron è MariaDB con tabelle MyISAM: ogni SELECT blocca la tabella. Per questo tutte le
 * letture sono corte, sull'indice di `datain`, una alla volta e con un limite di tempo lato
 * server (vedi mysql-client.ts e webthron-guard.ts).
 *
 *   Incrementale (ogni 5 minuti):             pochi ms, solo gli eventi nuovi
 *   Rilettura notturna (01:00):               rebanadine di 4 ore sugli ultimi 2 giorni
 *   Aggiornamento fasi/combos (02:00):          rebanadine di 7 giorni sugli ultimi 90
 */

import { db } from '../../db/client.js';
import { queryWebthronEvents, getWebthronPool, BULK_SLICE_HOURS, WebthronEvent, LineaCombo, type LetturaEsito } from './mysql-client.js';
import { logger } from '../../lib/logger.js';
import { isIKnowEnabled } from '../../lib/system-flags.js';
import { startRun, endRun, failRun } from '../../lib/sync-stats.js';
import { isQuietHour, productionDayOf } from './webthron-time.js';
import { dedupeByKey } from './webthron-dedupe.js';
import { idDaEliminare, valutaEliminazione, finestraGiorni, RICONCILIA_MARGINE_MS } from './webthron-riconcilia.js';
import { trackedPass } from './tracked-pass.js';

export type ProdRow = WebthronEvent;

let lastSyncAt: Date | null = null;
let cacheDay: string = '';
let lastAttemptAt = 0;

function envInt(name: string, fallback: number): number {
  const n = parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

// Si rilegge un minuto prima dell'ultimo evento visto: con `datain > ultimo` un evento con lo stesso
// timestamp, arrivato dopo, andrebbe perso. L'upsert è idempotente, quindi riletture e riavvii non duplicano.
const OVERLAP_MS = envInt('WEBTHRON_SYNC_OVERLAP_SECONDS', 60) * 1000;


// Di notte (default 23:00–05:00, ora di Roma) non c'è produzione: un controllo ogni pochi minuti basta.
const QUIET_FROM_HOUR   = envInt('WEBTHRON_QUIET_FROM_HOUR', 23);
const QUIET_TO_HOUR     = envInt('WEBTHRON_QUIET_TO_HOUR', 5);
const QUIET_INTERVAL_MS = envInt('WEBTHRON_QUIET_INTERVAL_SECONDS', 300) * 1000;

// Passata `lastup` (schede modificate): `lastup` non ha indice, quindi si entra da `datain` negli ultimi
// N giorni (a settimane) e si filtra `lastup`. Di default a ogni ciclo (5 minuti), come la lettura su `datain`.
const LASTUP_DAYS     = Math.max(1, envInt('WEBTHRON_LASTUP_DAYS', 90));
const LASTUP_EVERY_MS = envInt('WEBTHRON_LASTUP_EVERY_SECONDS', 300) * 1000;
// Inizio dell'ultima passata riuscita: da lì si guarda `lastup` (in memoria, come lastSyncAt)
let lastLastupOkAt: Date | null = null;

// Aggiornamento fasi/combos: finestra totale e ampiezza di ogni rebanadina
const LOOKUP_DAYS       = Math.max(1, envInt('WEBTHRON_LOOKUP_DAYS', 90));
const LOOKUP_SLICE_DAYS = 7;

function dayItaly(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(d);
}

function todayItaly(): string {
  return dayItaly();
}

/** Returns midnight Rome time as a UTC Date (uses index on datain). */
function midnightRome(dateStr: string): Date {
  const offset = new Intl.DateTimeFormat('en', {
    timeZone: 'Europe/Rome', timeZoneName: 'shortOffset',
  }).formatToParts(new Date(`${dateStr}T12:00:00Z`))
    .find(p => p.type === 'timeZoneName')?.value ?? 'GMT+1';
  // offset looks like "GMT+2" or "GMT+1"
  const sign  = offset.includes('-') ? '-' : '+';
  const hours = offset.replace('GMT', '').replace('+', '').replace('-', '');
  return new Date(`${dateStr}T00:00:00${sign}${hours.padStart(2,'0')}:00`);
}

function getDeliberaFasi(): string[] {
  return (process.env.DELIBERA_FASI ?? 'DELIBERA FINALE,DELIBERA FINALE PROX')
    .split(',').map(s => s.trim()).filter(Boolean);
}

/**
 * All (fase, modello, componente) combos needed by Andon + Buffer.
 */
export async function getActiveLineeWithCombos(): Promise<LineaCombo[]> {
  const rows = await db`
    SELECT DISTINCT fase, modello, componente FROM (
      SELECT ml.fase, mlc.modello, mlc.componente
      FROM monitor_linea ml
      JOIN monitor_linea_combo mlc ON mlc.linea_id = ml.id
      WHERE ml.attivo = true

      UNION

      SELECT blf.fase, blc.modello, blc.componente
      FROM buffer_linea bl
      JOIN buffer_linea_fase  blf ON blf.linea_id = bl.id
      JOIN buffer_linea_combo blc ON blc.linea_id = bl.id
      WHERE bl.attivo = true

      UNION

      SELECT f.fase, m.modello, c.componente
      FROM iknow_tracked_fasi f
      CROSS JOIN iknow_tracked_modelli m
      CROSS JOIN iknow_tracked_componenti c
      WHERE f.active = true AND m.active = true AND c.active = true
    ) combined
    WHERE fase IS NOT NULL AND modello IS NOT NULL AND componente IS NOT NULL
  `;
  return rows as unknown as LineaCombo[];
}

/**
 * «Nuova commessa» (campo iKnow 174): se un seriale ha una scheda con commessa nuova, quella vale per
 * TUTTE le righe del seriale. Vince la scheda più recente (`data_inserimento`) che ne ha una.
 * Idempotente: tocca solo le righe che hanno ancora un'altra commessa. Ritorna le righe cambiate.
 */
async function applicaNuovaCommessa(seriali: string[]): Promise<number> {
  const uniche = [...new Set(seriali)];
  let cambiate = 0;
  for (let i = 0; i < uniche.length; i += SERIALI_CHUNK) {
    const blocco = uniche.slice(i, i + SERIALI_CHUNK);
    const res = await db`
      UPDATE webthron_events_history h SET commessa = s.nuova
      FROM (
        SELECT DISTINCT ON (cod_seriale) cod_seriale, nuova_commessa AS nuova
        FROM webthron_events_history
        WHERE cod_seriale = ANY(${blocco}) AND nuova_commessa IS NOT NULL
        ORDER BY cod_seriale, data_inserimento DESC, id DESC
      ) s
      WHERE h.cod_seriale = s.cod_seriale AND h.commessa IS DISTINCT FROM s.nuova
    `;
    cambiate += res.count;
  }
  return cambiate;
}

/** Salva su ogni scheda modificata la sua «nuova commessa» (anche null: se in iKnow l'hanno tolta, si azzera). */
async function salvaNuoveCommesse(rows: WebthronEvent[]): Promise<void> {
  for (let i = 0; i < rows.length; i += SERIALI_CHUNK) {
    const blocco = rows.slice(i, i + SERIALI_CHUNK);
    await db`
      UPDATE webthron_events_history h SET nuova_commessa = v.nuova
      FROM unnest(
        ${blocco.map(r => r.cod_seriale)}::text[],
        ${blocco.map(r => r.data_inserimento.toISOString())}::timestamptz[],
        ${blocco.map(r => r.nuova_commessa ?? null)}::text[]
      ) AS v(seriale, datain, nuova)
      WHERE h.cod_seriale = v.seriale AND h.data_inserimento = v.datain
        AND h.nuova_commessa IS DISTINCT FROM v.nuova
    `;
  }
}

/**
 * Sostituisce nello storico la commessa delle schede modificate in iKnow (lastup): è l'unico dato che si sovrascrive.
 * La commessa trovata nella scheda modificata si applica a TUTTE le righe dello storico con lo stesso
 * `cod_seriale` (tutte le fasi del pezzo). Se per lo stesso seriale ci sono più schede modificate, vince
 * quella con `lastup` più recente. Una commessa vuota (null) non cancella le altre righe del seriale:
 * si azzera solo la riga con `cod_seriale` + `data_inserimento` (datain) della scheda.
 * Se il seriale non c'è (scheda fuori dal periodo che abbiamo) non si inserisce nulla, ma si conta:
 * `nonTrovate` si vede nel log.
 * `sostituite` = righe davvero cambiate; una scheda trovata ma identica non conta né come cambiata né come non trovata.
 */
async function sostituisciModificate(rows: WebthronEvent[]): Promise<{ sostituite: number; nonTrovate: number }> {
  let sostituite = 0;
  let nonTrovate = 0;
  // Prima si salva la «nuova commessa» di ogni scheda: se il seriale ne ha una, vale al posto del campo 30
  await salvaNuoveCommesse(rows);
  // Una sola scheda per seriale: l'ultima modificata (`lastup`), preferendo quelle con commessa
  const perSeriale = new Map<string, WebthronEvent>();
  for (const r of rows) {
    const prev = perSeriale.get(r.cod_seriale);
    const meglio = !prev
      || (r.commessa != null && prev.commessa == null)
      || ((r.commessa != null) === (prev.commessa != null) && (r.lastup?.getTime() ?? 0) >= (prev.lastup?.getTime() ?? 0));
    if (meglio) perSeriale.set(r.cod_seriale, r);
  }
  for (const r of perSeriale.values()) {
    const commessa = r.commessa ?? null;
    const [esito] = await db`
      WITH esiste AS (
        SELECT 1 FROM webthron_events_history
        WHERE cod_seriale = ${r.cod_seriale}
        LIMIT 1
      ), nuova AS (
        SELECT COALESCE(
          (SELECT nuova_commessa FROM webthron_events_history
            WHERE cod_seriale = ${r.cod_seriale} AND nuova_commessa IS NOT NULL
            ORDER BY data_inserimento DESC, id DESC LIMIT 1),
          ${commessa}::text
        ) AS v
      ), cambiate AS (
        UPDATE webthron_events_history SET commessa = (SELECT v FROM nuova)
        WHERE cod_seriale = ${r.cod_seriale}
          AND ((SELECT v FROM nuova) IS NOT NULL OR data_inserimento = ${r.data_inserimento})
          AND commessa IS DISTINCT FROM (SELECT v FROM nuova)
        RETURNING 1
      )
      SELECT (SELECT count(*) FROM esiste)::int AS trovate, (SELECT count(*) FROM cambiate)::int AS cambiate
    `;
    sostituite += Number(esito?.cambiate ?? 0);
    if (Number(esito?.trovate ?? 0) === 0) nonTrovate++;
  }
  return { sostituite, nonTrovate };
}

/**
 * Legge da WebThron le schede modificate da `since` e ne sostituisce le righe nello storico.
 * Registrata come job «sync_lastup» (visibile in Sistema → Aggiornamenti). Ritorna le righe sostituite.
 * Con `swallow` l'errore non si propaga (incrementale: gli eventi nuovi non devono dipenderne).
 */
async function passataLastup(
  since: Date, fromDay: string, toDay: string, combos: LineaCombo[], deliberaFasi: string[], origine: string, swallow: boolean,
): Promise<number | null> {
  const n = await trackedPass('sync_lastup', async () => {
    const modificate = await queryWebthronEvents(combos, deliberaFasi, { mode: 'modified', since, fromDay, toDay });
    const { sostituite, nonTrovate } = await sostituisciModificate(modificate);
    const msg = `[LastupSync] ${origine}: ${modificate.length} schede modificate, ${sostituite} righe sostituite, ${nonTrovate} non trovate nello storico`;
    if (nonTrovate > 0 || sostituite > 0) logger.info(msg); else logger.debug(msg);
    return sostituite;
  }, {
    swallow,
    onError: err => logger.error(`[LastupSync] ${origine}: passata fallita, gli eventi nuovi proseguono: ${err instanceof Error ? err.message : String(err)}`),
  });
  return n;
}

/**
 * Passata su `lastup` per la carica dei 180 giorni: sostituisce nello storico le righe delle schede con
 * `datain` da `fromDay` (YYYY-MM-DD, ora di Roma) in poi modificate da `modificateDa` (di solito l'inizio
 * della carica: quello che era già cambiato prima è già stato riletto). Solo se il flag
 * `iknow_andon_lastup_enabled` è acceso. Ritorna le righe sostituite; lancia l'errore se WebThron non risponde.
 */
export async function sostituisciModificateDal(fromDay: string, modificateDa: Date): Promise<number> {
  if (!(await isIKnowEnabled('iknow_andon_lastup_enabled'))) return 0;
  const combos       = await getActiveLineeWithCombos();
  const deliberaFasi = getDeliberaFasi();
  if (combos.length === 0) return 0;
  const since = new Date(modificateDa.getTime() - OVERLAP_MS);
  return (await passataLastup(since, fromDay, todayItaly(), combos, deliberaFasi, `datain dal ${fromDay}`, false)) ?? 0;
}

// ─── Main sync ────────────────────────────────────────────────────────────────

export async function syncWebthronToPostgres(): Promise<void> {
  if (!process.env.WEBTHRON_HOST) {
    logger.debug('[WebthronSync] WEBTHRON_HOST non configurato — skip');
    return;
  }
  if (!(await isIKnowEnabled('iknow_andon_enabled'))) {
    logger.debug('[WebthronSync] iKnow Andon disabilitato — skip');
    return;
  }
  const today = todayItaly();

  if (today !== cacheDay) {
    cacheDay   = today;
    lastSyncAt = null;
  }

  // Fascia notturna: un solo controllo ogni pochi minuti invece che a ogni ciclo
  if (isQuietHour(new Date(), QUIET_FROM_HOUR, QUIET_TO_HOUR) && Date.now() - lastAttemptAt < QUIET_INTERVAL_MS) return;
  lastAttemptAt = Date.now();

  const combos       = await getActiveLineeWithCombos();
  const deliberaFasi = getDeliberaFasi();
  if (combos.length === 0) return;

  // Sempre un intervallo su `datain` (indice) — mai una scansione di tabella.
  // L'avanzamento è in memoria; dopo un riavvio riparte dall'ultimo evento già salvato oggi
  // (non da mezzanotte), così un riavvio del backend non rilegge tutta la giornata.
  const midnight = midnightRome(today);
  let since: Date;
  if (lastSyncAt) {
    since = new Date(lastSyncAt.getTime() - OVERLAP_MS);
  } else {
    const [last] = await db`
      SELECT MAX(data_inserimento) AS ultimo FROM webthron_events_history WHERE data_cache = ${today}::date
    `;
    const ultimo = (last?.ultimo as Date | null) ?? null;
    since = ultimo && ultimo > midnight ? new Date(ultimo.getTime() - OVERLAP_MS) : midnight;
  }
  const dateFilter = { mode: 'since' as const, since };
  const jobName = since > midnight ? 'sync_incremental' : 'sync_full';
  startRun(jobName);
  try {
    const rows = await queryWebthronEvents(combos, deliberaFasi, dateFilter);

    // Opzione: schede già lette ma modificate dopo (lastup), ogni LASTUP_EVERY_MS e solo sugli ultimi LASTUP_DAYS giorni.
    // Un errore qui non ferma l'incrementale: è registrato nel job «sync_lastup» e gli eventi nuovi entrano comunque.
    const adesso = new Date();
    if ((!lastLastupOkAt || adesso.getTime() - lastLastupOkAt.getTime() >= LASTUP_EVERY_MS - 10_000)  // 10 s di tolleranza sul timer
        && await isIKnowEnabled('iknow_andon_lastup_enabled')) {
      const sinceLastup = lastLastupOkAt ? new Date(lastLastupOkAt.getTime() - OVERLAP_MS) : since;
      const fromDay     = dayItaly(new Date(adesso.getTime() - LASTUP_DAYS * 86_400_000));
      const n = await passataLastup(sinceLastup, fromDay, today, combos, deliberaFasi, 'incrementale', true);
      if (n !== null) lastLastupOkAt = adesso;
    }

    if (rows.length === 0) {
      endRun(jobName, 0);
      logger.debug('[WebthronSync] Nessun nuovo evento');
      return;
    }

    const records = dedupeByKey(rows.map(r => ({
      fase:             r.fase,
      modello:          r.modello,
      componente:       r.componente,
      cod_seriale:      r.cod_seriale,
      commessa:         r.commessa ?? null,
      nuova_commessa:   r.nuova_commessa ?? null,
      esito_delibera:   r.esito_delibera ?? null,
      data_inserimento: r.data_inserimento,
      data_cache:       today,
      versione:         r.versione ?? null,
      operatore:        r.operatore ?? null,
      colore:           r.colore ?? null,
      protocollo_cesta: r.protocollo_cesta ?? null,
      vettore:          r.vettore ?? null,
      orario_spedizione: r.orario_spedizione ?? null,
    })));

    // Gli eventi riletti nella sovrapposizione esistono già: si completano solo i campi ancora vuoti
    // (nessuna riscrittura se non cambia nulla, per non gonfiare la tabella).
    const result = await db`
      INSERT INTO webthron_events_history ${db(records)}
      ON CONFLICT (fase, cod_seriale, data_inserimento)
      DO UPDATE SET
        commessa         = COALESCE(webthron_events_history.commessa,         EXCLUDED.commessa),
        nuova_commessa   = COALESCE(webthron_events_history.nuova_commessa,   EXCLUDED.nuova_commessa),
        versione         = COALESCE(webthron_events_history.versione,         EXCLUDED.versione),
        operatore        = COALESCE(webthron_events_history.operatore,        EXCLUDED.operatore),
        colore           = COALESCE(webthron_events_history.colore,           EXCLUDED.colore),
        protocollo_cesta = COALESCE(webthron_events_history.protocollo_cesta, EXCLUDED.protocollo_cesta),
        vettore          = COALESCE(webthron_events_history.vettore,          EXCLUDED.vettore),
        orario_spedizione = COALESCE(webthron_events_history.orario_spedizione, EXCLUDED.orario_spedizione)
      WHERE (webthron_events_history.commessa         IS NULL AND EXCLUDED.commessa         IS NOT NULL)
         OR (webthron_events_history.nuova_commessa   IS NULL AND EXCLUDED.nuova_commessa   IS NOT NULL)
         OR (webthron_events_history.versione         IS NULL AND EXCLUDED.versione         IS NOT NULL)
         OR (webthron_events_history.operatore        IS NULL AND EXCLUDED.operatore        IS NOT NULL)
         OR (webthron_events_history.colore           IS NULL AND EXCLUDED.colore           IS NOT NULL)
         OR (webthron_events_history.protocollo_cesta IS NULL AND EXCLUDED.protocollo_cesta IS NOT NULL)
         OR (webthron_events_history.vettore          IS NULL AND EXCLUDED.vettore          IS NOT NULL)
         OR (webthron_events_history.orario_spedizione IS NULL AND EXCLUDED.orario_spedizione IS NOT NULL)
    `;

    // Una commessa nuova vale per tutto il seriale: si allineano anche le righe nuove senza il campo 174
    await applicaNuovaCommessa(records.map(r => r.cod_seriale));

    // Le righe di `lastup` (schede vecchie) non sono in ordine con le nuove: si prende il massimo di `datain`
    const ultimoVisto = rows.reduce((max, r) => (r.data_inserimento > max ? r.data_inserimento : max), rows[0].data_inserimento);
    if (!lastSyncAt || ultimoVisto > lastSyncAt) lastSyncAt = ultimoVisto;
    endRun(jobName, result.count);
    if (result.count > 0) {
      logger.info(`[WebthronSync] +${result.count} eventi (${rows.length} letti) — ultimo: ${ultimoVisto.toISOString()}`);
    } else {
      logger.debug(`[WebthronSync] Nessun evento nuovo (${rows.length} riletti)`);
    }
  } catch (err) {
    failRun(jobName, err);
    throw err;
  }
}

// ─── Full-day sync to history ─────────────────────────────────────────────────
//
// Reads ALL events for a given date from WebThron and upserts them into
// webthron_events_history. Run once at end-of-day to catch late entries,
// corrections, or anything missed by the incremental sync during the day.
// La lettura è a rebanadine di 4 ore sull'indice di `datain` (vedi mysql-client.ts).

/** Righe per INSERT: 12 colonne × 2000 restano sotto il limite di 65.535 parametri di PostgreSQL. */
const INSERT_CHUNK = 2000;
/** Seriali/righe per UPDATE in blocco (un array per parametro: nessun limite di parametri). */
const SERIALI_CHUNK = 2000;

/**
 * Dopo una rilettura a giorni interi, toglie dallo storico le righe della finestra che in iKnow non ci sono più
 * (stessa chiave: fase + seriale + datain), così lo storico resta uguale a WebThron. Protezioni:
 * niente se la lettura è stata troncata; niente sulle ultime ore (potevano arrivare dopo la lettura);
 * niente se la quota da togliere è sospetta (vedi valutaEliminazione). Ritorna le righe eliminate.
 */
async function riconciliaFinestra(
  lette: WebthronEvent[], fromDay: string, toDay: string, esito: LetturaEsito, letturaIniziataAt: Date, origine: string,
): Promise<number> {
  if (esito.troncato) {
    logger.warn(`[Riconcilia] ${origine}: lettura troncata, non si elimina nulla`);
    return 0;
  }
  const { da, a } = finestraGiorni(fromDay, toDay);
  const fine = new Date(Math.min(a.getTime(), letturaIniziataAt.getTime() - RICONCILIA_MARGINE_MS));
  if (fine <= da) return 0;

  const nelloStorico = await db`
    SELECT id, fase, cod_seriale, data_inserimento FROM webthron_events_history
    WHERE data_inserimento >= ${da} AND data_inserimento < ${fine}
  ` as unknown as Array<{ id: number; fase: string; cod_seriale: string; data_inserimento: Date }>;

  const ids = idDaEliminare(nelloStorico, lette);
  const verdetto = valutaEliminazione(ids.length, nelloStorico.length);
  if (verdetto.motivo) logger.warn(`[Riconcilia] ${origine}: ${verdetto.motivo}`);
  if (!verdetto.ok) return 0;

  let eliminate = 0;
  for (let i = 0; i < ids.length; i += INSERT_CHUNK) {
    const res = await db`DELETE FROM webthron_events_history WHERE id = ANY(${ids.slice(i, i + INSERT_CHUNK)})`;
    eliminate += res.count;
  }
  logger.info(`[Riconcilia] ${origine}: ${eliminate} righe eliminate (non più in WebThron) su ${nelloStorico.length} nella finestra`);
  return eliminate;
}

/**
 * Legge un giorno intero da WebThron e lo scrive nello storico (upsert idempotente).
 * Non controlla gli interruttori: li controllano i chiamanti (rilettura notturna, carica iniziale).
 * Ritorna le righe lette; lancia l'errore se WebThron non risponde.
 */
export async function loadDayIntoHistory(dateStr: string): Promise<number> {
  const combos       = await getActiveLineeWithCombos();
  const deliberaFasi = getDeliberaFasi();
  if (combos.length === 0) return 0;

  const inizio = new Date();
  const esito: LetturaEsito = { troncato: false };
  const rows = await queryWebthronEvents(combos, deliberaFasi, { mode: 'range', from: dateStr, to: dateStr }, esito);
  if (rows.length === 0) return 0;   // lettura vuota: mai eliminare

  const records = dedupeByKey(rows.map(r => ({
    fase:             r.fase,
    modello:          r.modello,
    componente:       r.componente,
    cod_seriale:      r.cod_seriale,
    commessa:         r.commessa ?? null,
    nuova_commessa:   r.nuova_commessa ?? null,
    esito_delibera:   r.esito_delibera ?? null,
    data_inserimento: r.data_inserimento,
    data_cache:       dateStr,
    versione:         r.versione ?? null,
    operatore:        r.operatore ?? null,
    colore:           r.colore ?? null,
    protocollo_cesta: r.protocollo_cesta ?? null,
    vettore:          r.vettore ?? null,
    orario_spedizione: r.orario_spedizione ?? null,
  })));

  const changed = await upsertHistory(records);
  const eliminate = await riconciliaFinestra(rows, dateStr, dateStr, esito, inizio, dateStr);
  logger.info(`[FullDaySync] ${dateStr} — ${rows.length} eventi da WebThron, ${changed} modificati, ${eliminate} eliminati in history`);
  return rows.length;
}

type HistoryRecord = {
  fase: string; modello: string; componente: string; cod_seriale: string;
  commessa: string | null; nuova_commessa: string | null; esito_delibera: string | null; data_inserimento: Date; data_cache: string;
  versione: string | null; operatore: string | null; colore: string | null; protocollo_cesta: string | null;
  vettore: string | null; orario_spedizione: string | null;
};

/** Scrive le righe nello storico (upsert idempotente, a blocchi). Ritorna le righe modificate. */
async function upsertHistory(records: HistoryRecord[]): Promise<number> {
  let changed = 0;
  for (let i = 0; i < records.length; i += INSERT_CHUNK) {
    const result = await db`
      INSERT INTO webthron_events_history ${db(records.slice(i, i + INSERT_CHUNK))}
      ON CONFLICT (fase, cod_seriale, data_inserimento) DO UPDATE SET
        esito_delibera   = EXCLUDED.esito_delibera,
        commessa         = COALESCE(EXCLUDED.commessa,         webthron_events_history.commessa),
        nuova_commessa   = EXCLUDED.nuova_commessa,
        versione         = COALESCE(EXCLUDED.versione,         webthron_events_history.versione),
        operatore        = COALESCE(EXCLUDED.operatore,        webthron_events_history.operatore),
        colore           = COALESCE(EXCLUDED.colore,           webthron_events_history.colore),
        protocollo_cesta = COALESCE(EXCLUDED.protocollo_cesta, webthron_events_history.protocollo_cesta),
        vettore          = COALESCE(EXCLUDED.vettore,          webthron_events_history.vettore),
        orario_spedizione = COALESCE(EXCLUDED.orario_spedizione, webthron_events_history.orario_spedizione)
    `;
    changed += result.count;
  }
  // La riga rilegge la commessa del campo 30: dove il seriale ha una commessa nuova, la si rimette
  await applicaNuovaCommessa(records.map(r => r.cod_seriale));
  return changed;
}

/**
 * Legge un intervallo di giorni [from, to] (YYYY-MM-DD, estremi inclusi) da WebThron e lo scrive
 * nello storico. Le query restano a rebanadine di 4 ore (vedi mysql-client.ts); ogni riga prende
 * il proprio giorno di produzione. Non controlla gli interruttori: li controlla il chiamante.
 * Ritorna le righe lette; lancia l'errore se WebThron non risponde.
 */
export async function loadRangeIntoHistory(from: string, to: string): Promise<number> {
  const combos       = await getActiveLineeWithCombos();
  const deliberaFasi = getDeliberaFasi();
  if (combos.length === 0) return 0;

  const inizio = new Date();
  const esito: LetturaEsito = { troncato: false };
  const rows = await queryWebthronEvents(combos, deliberaFasi, { mode: 'range', from, to, sliceHours: BULK_SLICE_HOURS }, esito);
  if (rows.length === 0) return 0;   // lettura vuota: mai eliminare

  const records = dedupeByKey(rows.map(r => ({
    fase:             r.fase,
    modello:          r.modello,
    componente:       r.componente,
    cod_seriale:      r.cod_seriale,
    commessa:         r.commessa ?? null,
    nuova_commessa:   r.nuova_commessa ?? null,
    esito_delibera:   r.esito_delibera ?? null,
    data_inserimento: r.data_inserimento,
    data_cache:       productionDayOf(r.data_inserimento),
    versione:         r.versione ?? null,
    operatore:        r.operatore ?? null,
    colore:           r.colore ?? null,
    protocollo_cesta: r.protocollo_cesta ?? null,
    vettore:          r.vettore ?? null,
    orario_spedizione: r.orario_spedizione ?? null,
  })));

  const changed = await upsertHistory(records);
  const eliminate = await riconciliaFinestra(rows, from, to, esito, inizio, `${from} → ${to}`);
  logger.info(`[RangeSync] ${from} → ${to} — ${rows.length} eventi da WebThron, ${changed} modificati, ${eliminate} eliminati in history`);
  return rows.length;
}

export async function syncFullDayToHistory(dateStr: string): Promise<number> {
  if (!process.env.WEBTHRON_HOST) return 0;
  if (!(await isIKnowEnabled('iknow_nightly_enabled'))) {
    logger.debug('[WebthronSync] Rilettura notturna disabilitata — skip');
    return 0;
  }

  startRun('sync_full_day');
  try {
    const n = await loadDayIntoHistory(dateStr);
    endRun('sync_full_day', n);
    return n;
  } catch (err) {
    failRun('sync_full_day', err);
    logger.error(`[FullDaySync] Errore per ${dateStr}: ${err}`);
    return 0;
  }
}

// ─── Executive read ───────────────────────────────────────────────────────────

export async function getProdRowsFromPG(): Promise<ProdRow[]> {
  const rows = await db`
    SELECT fase, modello, componente, cod_seriale, commessa, esito_delibera, data_inserimento
    FROM webthron_events_history
    WHERE data_cache = CURRENT_DATE
    ORDER BY data_inserimento ASC
  `;
  return rows as unknown as ProdRow[];
}

// ─── Lookup table refresh (runs once per day at 02:00) ────────────────────────

export async function refreshLookupTables(): Promise<void> {
  if (!process.env.WEBTHRON_HOST) {
    logger.debug('[LookupRefresh] WEBTHRON_HOST non configurato — skip');
    return;
  }
  if (!(await isIKnowEnabled('iknow_lookup_enabled'))) {
    logger.debug('[LookupRefresh] Aggiornamento fasi/combos disabilitato — skip');
    return;
  }

  const TIMEOUT = 30 * 1000;   // rete di sicurezza lato client; il limite vero è max_statement_time
  const pool = getWebthronPool();

  startRun('lookup_refresh');
  try {
    logger.info('[LookupRefresh] Aggiornamento fasi e combos da WebThron...');

    // Rebanadine di 7 giorni sull'indice di datain (invece di una query unica sui 90 giorni, che
    // faceva scorrere milioni di righe dell'indice tipdoc). La guardia mette una pausa tra l'una e l'altra.
    // Gli estremi sono interi calcolati qui: si scrivono nella query senza placeholder.
    const rows: Array<{ fase: string; modello: string; componente: string }> = [];
    for (let offset = 0; offset < LOOKUP_DAYS; offset += LOOKUP_SLICE_DAYS) {
      const oldest = Math.min(offset + LOOKUP_SLICE_DAYS, LOOKUP_DAYS);
      const [part] = await (pool as any).execute({
        sql: `
          SELECT DISTINCT
            ikExtra62Tab.stringa AS fase,
            ikExtra43Tab.stringa AS modello,
            ikExtra45Tab.stringa AS componente
          FROM ubidocum ubi
          LEFT JOIN ikExtra    Extra62 ON ubi.iddocu = Extra62.iddocu AND Extra62.idcampo = 62 AND Extra62.idcomm = 0 AND Extra62.seq = 0
          LEFT JOIN ikExtra    Extra43 ON ubi.iddocu = Extra43.iddocu AND Extra43.idcampo = 43 AND Extra43.idcomm = 0 AND Extra43.seq = 0
          LEFT JOIN ikExtra    Extra45 ON ubi.iddocu = Extra45.iddocu AND Extra45.idcampo = 45 AND Extra45.idcomm = 0 AND Extra45.seq = 0
          LEFT JOIN ikExtraTab ikExtra62Tab ON ikExtra62Tab.id = Extra62.stringa
          LEFT JOIN ikExtraTab ikExtra43Tab ON ikExtra43Tab.id = Extra43.stringa
          LEFT JOIN ikExtraTab ikExtra45Tab ON ikExtra45Tab.id = Extra45.stringa
          WHERE ubi.tipdoc IN ('0080','1520','5004','5005','5006','5007','5010','5016','PX01','0160','0090','5019','1040','5009','5018','0480','5020')
            AND ubi.datain >  NOW() - INTERVAL ${oldest} DAY
            AND ubi.datain <= NOW() - INTERVAL ${offset} DAY
            AND ikExtra62Tab.stringa IS NOT NULL
            AND ikExtra43Tab.stringa IS NOT NULL
            AND ikExtra45Tab.stringa IS NOT NULL
          LIMIT 10000
        `,
        timeout: TIMEOUT,
      }) as [Array<{ fase: string; modello: string; componente: string }>];
      rows.push(...part);
    }

    // JS split into fasi (distinct) and combos (distinct modello+componente)
    const fasiSet   = new Set<string>();
    const combosMap = new Map<string, { modello: string; componente: string }>();
    for (const r of rows) {
      fasiSet.add(r.fase);
      combosMap.set(`${r.modello}|${r.componente}`, { modello: r.modello, componente: r.componente });
    }

    const now = new Date();

    if (fasiSet.size > 0) {
      const fasiRecords = [...fasiSet].map(fase => ({ fase, updated_at: now }));
      await db`
        INSERT INTO webthron_lookup_fasi ${db(fasiRecords)}
        ON CONFLICT (fase) DO UPDATE SET updated_at = EXCLUDED.updated_at
      `;
      const fasiValues = [...fasiSet];
      await db`DELETE FROM webthron_lookup_fasi WHERE fase != ALL(${fasiValues})`;
    }

    if (combosMap.size > 0) {
      const comboRecords = [...combosMap.values()].map(r => ({ ...r, updated_at: now }));
      await db`
        INSERT INTO webthron_lookup_combos ${db(comboRecords)}
        ON CONFLICT (modello, componente) DO UPDATE SET updated_at = EXCLUDED.updated_at
      `;
    }

    endRun('lookup_refresh', rows.length);
    logger.info(`[LookupRefresh] ${fasiSet.size} fasi, ${combosMap.size} combos salvati in PG`);
  } catch (err) {
    failRun('lookup_refresh', err);
    throw err;
  }
}
