// Cliente HTTP di /v1/vision della PC IA (STR-AISystem, docs/VISION.md). La VM chiama, la PC IA non chiama mai la VM.
// Stessa firma HMAC dei /v1 di Ferrari ma con le intestazioni X-IA-Ts / X-IA-Nonce / X-IA-Sig e il segreto IA_VM_SECRET.
// Non conosce il database: si prova da solo con un `fetch` finto.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ErroreContratto, ErroreIa, ErroreRete, costruisciMultipart } from '../ferrari/ia/client.js';
import { firma } from '../ferrari/ia/firma.js';

export const MAX_FOTO_IA = 8;   // limite della PC IA (IA_VISION_V1_MAX_IMAGES)

const AvvioSchema = z.object({ id: z.string().min(1).max(200), estado: z.string(), repetido: z.boolean().optional() });
const StatoSchema = z.object({
  id: z.string(),
  estado: z.enum(['en_cola', 'procesando', 'listo', 'error', 'cancelado']),
  resultado: z.unknown().optional(),
  error: z.string().optional(),
});
export type AvvioVisione = z.infer<typeof AvvioSchema>;
export type StatoVisione = z.infer<typeof StatoSchema>;

export interface FotoIa { nome: string; dati: Buffer }
export interface OpzioniClienteVisione { url: string; secret: string; fetchImpl?: typeof fetch; adesso?: () => number; timeoutMs?: number }

export interface ClienteVisioneLike {
  avvia(foto: FotoIa[], idIdempotenza: string, commessa: string | null): Promise<AvvioVisione>;
  stato(id: string): Promise<StatoVisione>;
}

export class ClienteVisione implements ClienteVisioneLike {
  private readonly base: URL;
  private readonly f: typeof fetch;
  private readonly adesso: () => number;
  private readonly timeoutMs: number;

  constructor(private readonly o: OpzioniClienteVisione) {
    let u: URL;
    try { u = new URL(o.url); } catch { throw new ErroreContratto(`Indirizzo della PC IA non valido: ${o.url}`); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ErroreContratto('L\'indirizzo della PC IA deve iniziare con http:// o https://');
    this.base = u;
    this.f = o.fetchImpl ?? fetch;
    this.adesso = o.adesso ?? Date.now;
    this.timeoutMs = o.timeoutMs ?? 30_000;
  }

  private async chiama<T>(metodo: string, sotto: string, schema: z.ZodType<T>, corpo: Buffer | string = '', tipo?: string): Promise<T> {
    const percorso = `${this.base.pathname.replace(/\/+$/, '')}${sotto}`;
    const time = Math.floor(this.adesso() / 1000);
    const nonce = randomUUID();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let r: Response;
    try {
      r = await this.f(new URL(percorso, this.base), {
        method: metodo,
        headers: {
          'X-IA-Ts': String(time), 'X-IA-Nonce': nonce, 'X-IA-Sig': firma(this.o.secret, { metodo, percorso, time, nonce, corpo }),
          ...(tipo ? { 'Content-Type': tipo } : {}), Accept: 'application/json',
        },
        body: corpo.length ? new Uint8Array(typeof corpo === 'string' ? Buffer.from(corpo) : corpo) : undefined,
        signal: ctrl.signal,
      });
    } catch (e) {
      const aborted = ctrl.signal.aborted || (e as Error).name === 'AbortError';
      throw new ErroreRete(aborted ? 'La PC IA non risponde in tempo' : `La PC IA non è raggiungibile (${(e as Error).message})`, aborted ? 'timeout' : 'rete');
    } finally {
      clearTimeout(timer);
    }
    let json: unknown;
    try { json = await r.json(); } catch { throw r.ok ? new ErroreContratto('Risposta della PC IA non valida (non è JSON)') : new ErroreIa(`La PC IA ha risposto ${r.status}`, r.status, 'risposta_non_json'); }
    if (!r.ok) {
      const d = (json as { detail?: unknown } | null)?.detail;
      throw new ErroreIa(typeof d === 'string' ? d.slice(0, 300) : `La PC IA ha risposto ${r.status}`, r.status, 'http_' + r.status);
    }
    const ok = schema.safeParse(json);
    if (!ok.success) throw new ErroreContratto(`Risposta della PC IA fuori contratto: ${ok.error.issues[0]?.path.join('.') || 'radice'}`);
    return ok.data;
  }

  avvia(foto: FotoIa[], idIdempotenza: string, commessa: string | null): Promise<AvvioVisione> {
    const parti = [
      { nome: 'id_idempotencia', tipo: 'text/plain', dati: Buffer.from(idIdempotenza) },
      ...(commessa ? [{ nome: 'commessa', tipo: 'text/plain', dati: Buffer.from(commessa) }] : []),
      ...foto.map(f => ({ nome: 'imagenes', nomeFile: f.nome, tipo: 'image/jpeg', dati: f.dati })),
    ];
    const { corpo, tipo } = costruisciMultipart(parti);
    return this.chiama('POST', '/v1/vision/analisi', AvvioSchema, corpo, tipo);
  }

  stato(id: string): Promise<StatoVisione> {
    return this.chiama('GET', `/v1/vision/analisi/${encodeURIComponent(id)}`, StatoSchema);
  }
}
