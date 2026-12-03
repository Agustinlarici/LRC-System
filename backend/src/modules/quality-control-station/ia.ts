// Invio delle foto di un ordine alla PC IA (Vision AI, /v1/vision) e raccolta del risultato.
// Flusso: ordine `captured` → ia_status 'pending' (filtri «verso l'IA» della stazione, oppure pulsante a mano)
//         → il ciclo manda le foto → 'analyzing' → chiede il risultato → 'done' | 'error'.
// Il risultato è una PROPOSTA dell'IA: qui si salva e si mostra, non decide niente. Lo stato della cattura (`status`) non cambia mai.
// L'indirizzo della PC IA è quello già configurato per Ferrari (stessa macchina); l'interruttore è proprio (photo_ia_config).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { db } from '../../db/client.js';
import { logger } from '../../lib/logger.js';
import { attesaMs } from '../ferrari/ia/backoff.js';
import { ErroreContratto, ErroreIa, ErroreRete } from '../ferrari/ia/client.js';
import { leggiConfigIa } from '../ferrari/ia/config.js';
import { UPLOAD_DIR } from './helpers.js';
import { ClienteVisione, MAX_FOTO_IA, type ClienteVisioneLike } from './ia-client.js';
import { stationSendsToIa } from './rules.js';

export const INTERVALLO_GIRO_MS = 4_000;
const ATTESA_RISULTATO_MS = 3_000;            // tra una richiesta di risultato e la successiva
const TIMEOUT_ANALISI_MS = 15 * 60_000;       // oltre, l'analisi si considera persa
const PER_GIRO = 3;                           // invii e controlli al massimo per giro

const COMMESSA_OK = /^[\w .\-/]{1,64}$/;      // stesso filtro della PC IA: altrimenti la commessa non si manda (è solo un suggerimento)

export async function iaAttiva(): Promise<boolean> {
  const [c] = await db`SELECT enabled FROM photo_ia_config WHERE id = 1`;
  return c?.enabled === true;
}

const RESET_INVIO = db`ia_status = 'pending', ia_send_n = ia_send_n + 1, ia_attempts = 0, ia_next_at = now(), ia_error = NULL,
  ia_result = NULL, ia_remote_id = NULL, ia_sent_at = NULL, ia_done_at = NULL, updated_at = now()`;

/** Dopo `complete`: se i filtri «verso l'IA» della stazione dicono sì (e l'interruttore è acceso), l'ordine entra in coda. */
export async function accodaAutomatico(jobId: number, stationId: number): Promise<boolean> {
  const righe = await db`
    UPDATE photo_jobs j SET ${RESET_INVIO}, ia_origin = 'auto'
    WHERE j.id = ${jobId} AND j.status = 'captured' AND j.ia_status IS NULL
      AND (SELECT enabled FROM photo_ia_config WHERE id = 1)
      AND ${stationSendsToIa(db`${stationId}::int`)}
    RETURNING j.id`;
  return righe.length > 0;
}

export type EsitoManuale = 'accodato' | 'spenta' | 'non_trovato' | 'non_pronto' | 'gia_in_corso';

/** Pulsante «Manda all'IA»: vale anche se i filtri direbbero di no, e per rimandare un ordine già analizzato o fallito. */
export async function accodaManuale(jobId: number): Promise<EsitoManuale> {
  if (!(await iaAttiva())) return 'spenta';
  const [j] = await db`SELECT status, ia_status FROM photo_jobs WHERE id = ${jobId}`;
  if (!j) return 'non_trovato';
  if (j.status !== 'captured') return 'non_pronto';
  if (j.ia_status === 'pending' || j.ia_status === 'analyzing') return 'gia_in_corso';
  const righe = await db`
    UPDATE photo_jobs SET ${RESET_INVIO}, ia_origin = 'manual'
    WHERE id = ${jobId} AND status = 'captured' AND (ia_status IS NULL OR ia_status IN ('done', 'error')) RETURNING id`;
  return righe.length > 0 ? 'accodato' : 'gia_in_corso';
}

interface RigaIa { id: number; commessa: string | null; ia_send_n: number; ia_attempts: number; ia_remote_id: string | null; ia_sent_at: Date | null }

export interface DipendenzeIa {
  creaCliente: (url: string, secret: string, timeoutMs: number) => ClienteVisioneLike;
  segreto: () => string;
  adesso: () => Date;
  leggiFoto: (jobId: number, nomeFile: string) => Promise<Buffer>;
}
export const dipendenzeReali = (): DipendenzeIa => ({
  creaCliente: (url, secret, timeoutMs) => new ClienteVisione({ url, secret, timeoutMs }),
  segreto: () => process.env.IA_VM_SECRET ?? '',
  adesso: () => new Date(),
  leggiFoto: (jobId, nomeFile) => readFile(join(UPLOAD_DIR, String(jobId), nomeFile)),
});

export class ServizioIaQcs {
  private inGiro = false;
  constructor(private readonly d: DipendenzeIa = dipendenzeReali()) {}

  async tick(): Promise<{ inviati: number; seguiti: number }> {
    const r = { inviati: 0, seguiti: 0 };
    if (this.inGiro) return r;
    this.inGiro = true;
    try {
      if (!(await iaAttiva())) return r;
      const cfg = await leggiConfigIa();
      const secret = this.d.segreto();
      if (!cfg.url || !secret) return r;     // niente indirizzo o niente segreto: gli ordini restano in coda, nessun errore per ordine
      const cliente = this.d.creaCliente(cfg.url, secret, cfg.timeoutS * 1000);

      const seguire = await db<RigaIa[]>`
        SELECT id::int AS id, commessa, ia_send_n, ia_attempts, ia_remote_id, ia_sent_at FROM photo_jobs
        WHERE ia_status = 'analyzing' AND (ia_next_at IS NULL OR ia_next_at <= now()) ORDER BY id LIMIT ${PER_GIRO}`;
      for (const j of seguire) { await this.segui(cliente, j, cfg.maxTentativi); r.seguiti++; }

      const daInviare = await db<RigaIa[]>`
        SELECT id::int AS id, commessa, ia_send_n, ia_attempts, ia_remote_id, ia_sent_at FROM photo_jobs
        WHERE ia_status = 'pending' AND (ia_next_at IS NULL OR ia_next_at <= now()) ORDER BY id LIMIT ${PER_GIRO}`;
      for (const j of daInviare) { await this.invia(cliente, j, cfg.maxTentativi); r.inviati++; }
      return r;
    } finally {
      this.inGiro = false;
    }
  }

  private async invia(cliente: ClienteVisioneLike, j: RigaIa, maxTentativi: number): Promise<void> {
    try {
      const file = await db`SELECT camera, filename FROM photo_job_files WHERE job_id = ${j.id} ORDER BY camera`;
      if (file.length === 0) return this.errore(j.id, 'L\'ordine non ha foto da mandare');
      if (file.length > MAX_FOTO_IA) return this.errore(j.id, `L'ordine ha ${file.length} foto: l'IA ne accetta al massimo ${MAX_FOTO_IA}`);
      const foto = [];
      for (const f of file) foto.push({ nome: `${f.camera as string}.jpg`, dati: await this.d.leggiFoto(j.id, f.filename as string) });
      // Stesso invio ripetuto (rete caduta dopo la consegna) = stesso id: la PC IA risponde `repetido` e non analizza due volte.
      const a = await cliente.avvia(foto, `qcs-${j.id}-${j.ia_send_n}`, j.commessa && COMMESSA_OK.test(j.commessa) ? j.commessa : null);
      await db`UPDATE photo_jobs SET ia_status = 'analyzing', ia_remote_id = ${a.id}, ia_sent_at = now(), ia_attempts = 0,
                 ia_next_at = ${new Date(this.d.adesso().getTime() + ATTESA_RISULTATO_MS)}, updated_at = now() WHERE id = ${j.id} AND ia_status = 'pending'`;
    } catch (e) {
      await this.fallimento(j, e, maxTentativi);
    }
  }

  private async segui(cliente: ClienteVisioneLike, j: RigaIa, maxTentativi: number): Promise<void> {
    try {
      if (!j.ia_remote_id) return this.errore(j.id, 'Analisi senza identificativo');
      const s = await cliente.stato(j.ia_remote_id);
      if (s.estado === 'listo') {
        await db`UPDATE photo_jobs SET ia_status = 'done', ia_result = ${db.json((s.resultado ?? null) as never)}, ia_error = NULL, ia_done_at = now(),
                   updated_at = now() WHERE id = ${j.id} AND ia_status = 'analyzing'`;
      } else if (s.estado === 'error' || s.estado === 'cancelado') {
        await this.errore(j.id, s.estado === 'cancelado' ? 'Analisi annullata sulla PC IA' : (s.error ?? 'Errore sulla PC IA'));
      } else if (j.ia_sent_at && this.d.adesso().getTime() - j.ia_sent_at.getTime() > TIMEOUT_ANALISI_MS) {
        await this.errore(j.id, 'La PC IA non ha finito l\'analisi in tempo');
      } else {
        await db`UPDATE photo_jobs SET ia_next_at = ${new Date(this.d.adesso().getTime() + ATTESA_RISULTATO_MS)} WHERE id = ${j.id}`;
      }
    } catch (e) {
      await this.fallimento(j, e, maxTentativi);
    }
  }

  /** Rete o 5xx: si riprova con attesa crescente; richiesta rifiutata o fuori contratto: errore subito (riprovare non cambierebbe niente). */
  private async fallimento(j: RigaIa, e: unknown, maxTentativi: number): Promise<void> {
    const messaggio = (e as Error).message ?? 'Errore sconosciuto';
    if (e instanceof ErroreIa && e.http === 404) return this.errore(j.id, 'La PC IA non ha più questa analisi (riavviata?): rimandala');
    const ritentabile = e instanceof ErroreRete || (e instanceof ErroreIa && e.ritentabile);
    const tentativi = j.ia_attempts + 1;
    if (!ritentabile || tentativi >= maxTentativi) {
      logger.warn({ jobId: j.id, err: messaggio }, '[qcs-ia] invio fallito');
      return this.errore(j.id, e instanceof ErroreContratto || !ritentabile ? messaggio : `${messaggio} (dopo ${tentativi} tentativi)`);
    }
    await db`UPDATE photo_jobs SET ia_attempts = ${tentativi}, ia_error = ${messaggio},
               ia_next_at = ${new Date(this.d.adesso().getTime() + attesaMs(tentativi))}, updated_at = now() WHERE id = ${j.id}`;
  }

  private async errore(jobId: number, messaggio: string): Promise<void> {
    await db`UPDATE photo_jobs SET ia_status = 'error', ia_error = ${messaggio.slice(0, 300)}, ia_done_at = now(), updated_at = now()
             WHERE id = ${jobId} AND ia_status IN ('pending', 'analyzing')`;
  }
}

let servizio: ServizioIaQcs | null = null;
let timer: NodeJS.Timeout | null = null;

export function avviaInvioIa(): void {
  if (timer) return;
  servizio ??= new ServizioIaQcs();
  timer = setInterval(() => { servizio!.tick().catch(e => logger.error(`[qcs-ia] giro fallito: ${(e as Error).message}`)); }, INTERVALLO_GIRO_MS);
  timer.unref();
  logger.info('[qcs-ia] ciclo avviato (con l\'interruttore spento non fa niente)');
}

export function fermaInvioIa(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
