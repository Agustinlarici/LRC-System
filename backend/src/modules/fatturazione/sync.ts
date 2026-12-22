// Fatturazione: copia da BC delle righe di spedizione dei conti configurati (ultimi N giorni) in fatt_riga.
// Gira ogni ora (scheduler) o a mano; una sola esecuzione alla volta (fatt_sync_stato.in_corso_da).
import { db } from '../../db/client.js';
import { logger } from '../../lib/logger.js';
import { getShipments } from '../edi/dynamics-client.js';
import { getRigheDespachi, getFornitoriRiceventi, getFatturato, getListino, getColori, type DatiColore, type Fatturato } from './bc.js';
import { prezzoListino, type RigaListino } from './listino.js';
import { prezzoColore } from './colore.js';
import { haMarca, richiedeFornitori, type RegolaForn } from './regole-forn.js';
import { indicizza, normalizza, type Gruppi, type Passo, type Regola } from './regole-base.js';

const GIORNI = 90;
const PAGINA = 500;           // despachi per pagina letta da BC
const BLOCCO = 300;           // despachi per query verso BC
const STALE_MIN = 30;         // una sincronizzazione «in corso» da più di 30 min si considera morta

export async function avviaSync(): Promise<boolean> {
  const [r] = await db<{ id: number }[]>`
    UPDATE fatt_sync_stato SET in_corso_da = now(), errore = NULL
    WHERE id = 1 AND (in_corso_da IS NULL OR in_corso_da < now() - make_interval(mins => ${STALE_MIN}))
    RETURNING id`;
  return !!r;
}

/** Sincronizzazione completa (scheduler): -1 se ce n'e' gia' una in corso. */
export async function sincronizza(): Promise<number> {
  if (!(await avviaSync())) return -1;
  return sincronizzaGiaAvviata();
}

/** Da chiamare dopo avviaSync() riuscito. Senza periodo: ultimi 90 giorni; con periodo (da/a, YYYY-MM-DD) rilegge solo quei despachi da BC. */
export async function sincronizzaGiaAvviata(periodo?: { da?: string; a?: string }): Promise<number> {
  try {
    const conti = (await db<{ conto: string }[]>`SELECT conto FROM fatt_conto`).map(r => r.conto);
    const da = periodo?.da ?? new Date(Date.now() - GIORNI * 86_400_000).toISOString().slice(0, 10);
    const a = periodo?.a;
    // A pagine: un limite unico taglierebbe in silenzio i despachi più vecchi.
    const spedizioni: Awaited<ReturnType<typeof getShipments>> = [];
    for (let offset = 0; ; offset += PAGINA) {
      const pagina = await getShipments(conti, da, a, { limit: PAGINA, offset });
      spedizioni.push(...pagina);
      if (pagina.length < PAGINA) break;
    }
    // Regole per fornitore attive: solo se ce ne sono si interroga BC per distinta base e ricevimenti.
    const regoleForn = (await db<{ id: string; nome: string; attiva: boolean; marca: string; article_code: string; fornitore: string; prezzo: string }[]>`
      SELECT id, nome, attiva, marca, article_code, fornitore, prezzo::text FROM fatt_regola_forn WHERE attiva`)
      .map((r): RegolaForn => ({ ...r, id: Number(r.id), prezzo: Number(r.prezzo) }));
    const marche = [...new Set(regoleForn.map(r => r.marca))];
    const fornitoriCercati = [...new Set(regoleForn.map(r => r.fornitore))];
    // Le regole normali con un passo «[MARCA]» chiedono i fornitori anche se la descrizione non ha la marca.
    let regolePerArticolo: (articolo: string) => Regola[] = () => [];
    let gruppi: Gruppi = new Map();
    if (marche.length > 0) {
      const regole = (await db<{ id: string; nome: string; attiva: boolean; article_code: string; prezzo: string; condizioni: { passi: Passo[] }[] }[]>`
        SELECT id, nome, attiva, article_code, prezzo::text, condizioni FROM fatt_regola WHERE attiva`)
        .map((r): Regola => ({ id: Number(r.id), nome: r.nome, attiva: r.attiva, article_code: r.article_code, prezzo: Number(r.prezzo), passi: r.condizioni[0]?.passi ?? [] }));
      regolePerArticolo = indicizza(regole);
      gruppi = new Map((await db<{ nome: string; parole: string[] }[]>`SELECT nome, parole FROM fatt_gruppo`).map(x => [normalizza(x.nome), x.parole]));
    }
    let n = 0;
    for (let i = 0; i < spedizioni.length; i += BLOCCO) {
      const parte = spedizioni.slice(i, i + BLOCCO);
      const righe = await getRigheDespachi(parte.map(s => s.shipment_id));
      const info = new Map(parte.map(s => [s.shipment_id, s]));
      const forn = marche.length === 0 ? new Map<string, string[]>() : await getFornitoriRiceventi(
        righe.filter(r => r.commessa && (marche.some(m => haMarca(r.descrizione, m)) || richiedeFornitori(r.descrizione, r.article_code, regolePerArticolo(r.article_code), gruppi, regoleForn))).map(r => ({ article_code: r.article_code, commessa: r.commessa })),
        fornitoriCercati);
      // Fatturato: se BC non risponde la sincronizzazione continua (i prezzi non dipendono da questo) e le righe restano «non lette» (NULL).
      let fatt = new Map<string, Fatturato>();
      try { fatt = await getFatturato(righe.map(r => ({ order_no: r.order_no, order_line_no: r.order_line_no }))); }
      catch (e) { logger.warn(`[fatturazione] fatturato non letto da BC: ${e instanceof Error ? e.message : String(e)}`); }
      // Listino (Sales Price): prezzo dell'articolo per il cliente alla data di spedizione. Se BC non risponde si continua: le righe restano NULL e valgono le regole.
      let listino: Map<string, RigaListino[]> | null = null;
      try { listino = await getListino(righe.map(r => r.article_code)); }
      catch (e) { logger.warn(`[fatturazione] listino non letto da BC: ${e instanceof Error ? e.message : String(e)}`); }
      // Colore (LSA_COLORINCREM + LSA_FAMILYCOLOR): se BC non risponde si continua, le righe restano NULL e valgono le regole.
      let colori: DatiColore | null = null;
      try { colori = await getColori(righe.map(r => r.article_code)); }
      catch (e) { logger.warn(`[fatturazione] colore non letto da BC: ${e instanceof Error ? e.message : String(e)}`); }
      const dati = righe.flatMap(r => {
        const s = info.get(r.shipment_id);
        const f = fatt.get(`${r.order_no}|${r.order_line_no}`);
        const c = s && colori ? prezzoColore(colori.incrementi.get(r.article_code.trim().toUpperCase()) ?? [], colori.famiglie, r.descrizione, s.shipment_date) : null;
        const l = s && listino ? prezzoListino(listino.get(r.article_code.trim().toUpperCase()) ?? [], s.customer_account, s.shipment_date) : null;
        return s ? [{ shipment_id: r.shipment_id, line_no: r.line_no, shipment_date: s.shipment_date, customer_account: s.customer_account,
                      article_code: r.article_code, quantity: r.quantity, order_no: r.order_no, descrizione: r.descrizione,
                      descrizione_articolo: r.descrizione_articolo, lsa_model: r.lsa_model, commessa: r.commessa,
                      fornitori: (forn.get(`${r.commessa}|${r.article_code}`) ?? []).join(','),
                      fatt_importo: f?.importo ?? null, fatt_qta: f?.qta ?? null, fatt_n_sped: f?.nSped ?? null,
                      listino_stato: l?.stato ?? null, listino_prezzo: l?.prezzo ?? null,
                      colore_stato: c?.stato ?? null, colore_prezzo: c?.prezzo ?? null, colore_codice: c?.codice ?? null }] : [];
      });
      await db.begin(async raw => {
        const tx = raw as unknown as typeof db;
        await tx`DELETE FROM fatt_riga WHERE shipment_id = ANY(${parte.map(s => s.shipment_id)})`;
        for (let k = 0; k < dati.length; k += 500) await tx`INSERT INTO fatt_riga ${tx(dati.slice(k, k + 500))}`;
      });
      n += dati.length;
    }
    await db`UPDATE fatt_sync_stato SET ultima_sync = now(), in_corso_da = NULL, errore = NULL WHERE id = 1`;
    logger.info(`[fatturazione] sincronizzate ${n} righe di ${spedizioni.length} despachi`);
    return n;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db`UPDATE fatt_sync_stato SET in_corso_da = NULL, errore = ${msg.slice(0, 500)} WHERE id = 1`;
    throw e;
  }
}
