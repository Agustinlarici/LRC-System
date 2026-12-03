// Cliente /v1/vision: firma X-IA-*, multipart, errori tipizzati. Senza rete né database (fetch finto).
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { ClienteVisione } from '../ia-client.js';
import { firma } from '../../ferrari/ia/firma.js';
import { ErroreContratto, ErroreIa, ErroreRete } from '../../ferrari/ia/client.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2, 3, 4, 0xff, 0xd9]);
const risposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });

describe('ClienteVisione', () => {
  it('firma la richiesta con X-IA-Ts/Nonce/Sig sul corpo completo e manda le foto come «imagenes»', async () => {
    let visto: { url: string; init: RequestInit } | null = null;
    const c = new ClienteVisione({
      url: 'http://pcia:8000', secret: 'segreto', adesso: () => 1_700_000_000_000,
      fetchImpl: (async (url: URL, init: RequestInit) => { visto = { url: String(url), init }; return risposta({ id: 'abc', estado: 'en_cola', repetido: false }, 202); }) as typeof fetch,
    });
    const r = await c.avvia([{ nome: 'CAM01.jpg', dati: JPEG }, { nome: 'CAM02.jpg', dati: JPEG }], 'qcs-7-1', '12345');
    expect(r.id).toBe('abc');
    expect(visto!.url).toBe('http://pcia:8000/v1/vision/analisi');
    const h = visto!.init.headers as Record<string, string>;
    const corpo = Buffer.from(visto!.init.body as Uint8Array);
    expect(h['X-IA-Ts']).toBe('1700000000');
    expect(h['X-IA-Sig']).toBe(firma('segreto', { metodo: 'POST', percorso: '/v1/vision/analisi', time: 1_700_000_000, nonce: h['X-IA-Nonce']!, corpo }));
    expect(h['X-Ferrari-Signature']).toBeUndefined();
    const testo = corpo.toString('latin1');
    expect(testo.match(/name="imagenes"; filename="CAM0[12]\.jpg"/g)).toHaveLength(2);
    expect(testo).toContain('name="id_idempotencia"');
    expect(testo).toContain('qcs-7-1');
    expect(testo).toContain('name="commessa"');
    expect(createHash('sha256').update(corpo).digest('hex')).toHaveLength(64);
  });

  it('senza commessa il campo non viene mandato', async () => {
    let corpo = '';
    const c = new ClienteVisione({ url: 'http://pcia:8000', secret: 's', fetchImpl: (async (_u: URL, init: RequestInit) => { corpo = Buffer.from(init.body as Uint8Array).toString('latin1'); return risposta({ id: 'x', estado: 'en_cola' }, 202); }) as typeof fetch });
    await c.avvia([{ nome: 'a.jpg', dati: JPEG }], 'qcs-1-1', null);
    expect(corpo).not.toContain('name="commessa"');
  });

  it('stato: firma anche il GET e valida la risposta', async () => {
    const c = new ClienteVisione({ url: 'http://pcia:8000/', secret: 's', fetchImpl: (async (url: URL) => { expect(String(url)).toBe('http://pcia:8000/v1/vision/analisi/abc'); return risposta({ id: 'abc', estado: 'listo', resultado: { modelo_paraurti: { modelo: 'F8' } } }); }) as typeof fetch });
    expect((await c.stato('abc')).estado).toBe('listo');
  });

  it('errori: rete → ErroreRete; 4xx/5xx → ErroreIa (solo 5xx ritentabile); risposta strana → ErroreContratto', async () => {
    const mk = (f: () => Promise<Response>) => new ClienteVisione({ url: 'http://pcia:8000', secret: 's', fetchImpl: f as unknown as typeof fetch });
    await expect(mk(async () => { throw new TypeError('fetch failed'); }).stato('a')).rejects.toBeInstanceOf(ErroreRete);
    const e400 = await mk(async () => risposta({ detail: 'commessa no válida' }, 400)).stato('a').catch(e => e);
    expect(e400).toBeInstanceOf(ErroreIa); expect(e400.ritentabile).toBe(false); expect(e400.message).toBe('commessa no válida');
    const e503 = await mk(async () => risposta({ detail: 'x' }, 503)).stato('a').catch(e => e);
    expect(e503.ritentabile).toBe(true);
    await expect(mk(async () => risposta({ id: 'a', estado: 'boh' })).stato('a')).rejects.toBeInstanceOf(ErroreContratto);
  });

  it('indirizzo non valido: errore subito', () => {
    expect(() => new ClienteVisione({ url: 'ftp://x', secret: 's' })).toThrow(ErroreContratto);
    expect(() => new ClienteVisione({ url: 'non un url', secret: 's' })).toThrow(ErroreContratto);
  });
});
