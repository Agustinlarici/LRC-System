// Fatturazione: despachi (da BC) con prezzo di vendita stimato STR. Vedere = modulo 'fatturazione'; modificare regole/gruppi/conti = canManage.
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { parseBody } from '../../lib/validate.js';
import { auditLog } from '../../lib/audit.js';
import { requireModule, requireManage } from '../../lib/auth.js';
import { logger } from '../../lib/logger.js';
import { avviaSync, sincronizzaGiaAvviata } from './sync.js';
import { calcola, chiaveRegola, indicizza, normalizza, MAX_REGOLE, RegolaInputSchema, type Gruppi, type Passo, type Regola, type RegolaInput } from './regole-base.js';
import { importaRegole } from './import-regole.js';
import { listinoDaRiga, LISTINO_ID } from './listino.js';
import { coloreDaRiga } from './colore.js';
import { valutaFatturato, type StatoFatturato } from './fatturato.js';
import { calcolaRiga, MAX_REGOLE_FORN, RegolaFornInputSchema, type RegolaForn, type RegolaFornInput } from './regole-forn.js';
import { validateSpmaFile } from '../../lib/mime-check.js';

export const fatturazioneRoutes = new Hono();

// La catena di passi sta in condizioni[0] (stesso formato di prima, così il codice vecchio regge lo schema).
async function leggiRegole(): Promise<Regola[]> {
  const righe = await db<{ id: string; nome: string; attiva: boolean; article_code: string; prezzo: string; condizioni: { passi: Passo[] }[] }[]>`
    SELECT id, nome, attiva, article_code, prezzo::text, condizioni FROM fatt_regola ORDER BY article_code, id`;
  return righe.map(r => ({ id: Number(r.id), nome: r.nome, attiva: r.attiva, article_code: r.article_code, prezzo: Number(r.prezzo), passi: r.condizioni[0]?.passi ?? [] }));
}

async function leggiRegoleForn(): Promise<RegolaForn[]> {
  const righe = await db<{ id: string; nome: string; attiva: boolean; marca: string; article_code: string; fornitore: string; prezzo: string }[]>`
    SELECT id, nome, attiva, marca, article_code, fornitore, prezzo::text FROM fatt_regola_forn ORDER BY marca, article_code, fornitore`;
  return righe.map(r => ({ ...r, id: Number(r.id), prezzo: Number(r.prezzo) }));
}

const condizioniDa = (r: RegolaInput) => (r.passi.length > 0 ? [{ passi: r.passi }] : []);

async function leggiGruppi(): Promise<{ nome: string; parole: string[] }[]> {
  return db<{ nome: string; parole: string[] }[]>`SELECT nome, parole FROM fatt_gruppo ORDER BY nome`;
}
const mappaGruppi = (g: { nome: string; parole: string[] }[]): Gruppi => new Map(g.map(x => [normalizza(x.nome), x.parole]));

async function leggiConti(): Promise<string[]> {
  return (await db<{ conto: string }[]>`SELECT conto FROM fatt_conto ORDER BY conto`).map(r => r.conto);
}

const DataSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const arrotonda = (n: number) => Math.round(n * 100) / 100;

interface RigaDb { shipment_id: string; line_no: number; shipment_date: string | null; customer_account: string; article_code: string; quantity: string; order_no: string; descrizione: string; descrizione_articolo: string; lsa_model: string; commessa: string; fornitori: string; listino_stato: string | null; listino_prezzo: string | null; colore_stato: string | null; colore_prezzo: string | null; colore_codice: string | null }

// Stato dell'ultima sincronizzazione da BC.
fatturazioneRoutes.get('/stato', requireModule('fatturazione'), async (c) => {
  const [r] = await db<{ ultima_sync: string | null; in_corso: boolean; errore: string | null }[]>`
    SELECT ultima_sync, (in_corso_da IS NOT NULL AND in_corso_da > now() - interval '30 minutes') AS in_corso, errore FROM fatt_sync_stato WHERE id = 1`;
  return c.json(r ?? { ultima_sync: null, in_corso: false, errore: null });
});

// Sincronizzazione a mano (parte in background; lo stato si legge da /stato).
fatturazioneRoutes.post('/sincronizza', requireManage('fatturazione'), async (c) => {
  const user = c.get('user');
  // Periodo facoltativo: rilegge da BC solo i despachi di quelle date (senza corpo = ultimi 90 giorni).
  const periodo = z.object({ da: DataSchema.optional(), a: DataSchema.optional() })
    .refine(p => !p.da || !p.a || p.da <= p.a, { message: 'La data iniziale deve precedere quella finale' })
    .parse(await c.req.json().catch(() => ({})));
  if (!(await avviaSync())) return c.json({ avviata: false });
  sincronizzaGiaAvviata(periodo).catch(err => logger.error({ err }, 'fatturazione: sincronizzazione manuale fallita'));
  await auditLog({ userId: user.id, username: user.username, action: 'fatturazione.sincronizza', entity: 'fatt_riga' });
  return c.json({ avviata: true });
});

// Lista despachi (dalla copia locale) dei conti configurati, con totale STR stimato.
fatturazioneRoutes.get('/despachi', requireModule('fatturazione'), async (c) => {
  const q = z.object({ from: DataSchema.optional(), to: DataSchema.optional(), search: z.string().max(60).optional(),
    articolo: z.string().max(60).optional(), testo: z.string().max(60).optional(),
    descart: z.string().max(60).optional(), model: z.string().max(60).optional(), commessa: z.string().max(60).optional() }).parse(c.req.query());
  const like = (v: string) => '%' + v.replace(/[%_\\]/g, m => '\\' + m) + '%';
  const righe = await db<RigaDb[]>`
    SELECT shipment_id, line_no, shipment_date::text, customer_account, article_code, quantity::text, order_no, descrizione, fornitori, listino_stato, listino_prezzo::text, colore_stato, colore_prezzo::text, colore_codice
    FROM fatt_riga
    WHERE customer_account IN (SELECT conto FROM fatt_conto)
      ${q.from ? db`AND shipment_date >= ${q.from}` : db``}
      ${q.to ? db`AND shipment_date <= ${q.to}` : db``}
      ${q.search ? db`AND shipment_id ILIKE ${like(q.search)}` : db``}
      ${q.articolo || q.testo || q.descart || q.model || q.commessa ? db`AND shipment_id IN (SELECT shipment_id FROM fatt_riga WHERE true
        ${q.articolo ? db`AND article_code ILIKE ${like(q.articolo)}` : db``}
        ${q.testo ? db`AND descrizione ILIKE ${like(q.testo)}` : db``}
        ${q.descart ? db`AND descrizione_articolo ILIKE ${like(q.descart)}` : db``}
        ${q.model ? db`AND lsa_model ILIKE ${like(q.model)}` : db``}
        ${q.commessa ? db`AND commessa ILIKE ${like(q.commessa)}` : db``})` : db``}
    ORDER BY shipment_date DESC NULLS LAST, shipment_id DESC, line_no
    LIMIT 20000`;
  const [regole, gruppi, regoleForn] = await Promise.all([leggiRegole(), leggiGruppi(), leggiRegoleForn()]);
  const g = mappaGruppi(gruppi);
  const perArticolo = indicizza(regole);
  const per = new Map<string, { shipment_id: string; shipment_date: string | null; customer_account: string; line_count: number; totale_str: number; senza_regola: number }>();
  for (const r of righe) {
    const d = per.get(r.shipment_id) ?? { shipment_id: r.shipment_id, shipment_date: r.shipment_date, customer_account: r.customer_account, line_count: 0, totale_str: 0, senza_regola: 0 };
    const calc = calcolaRiga(r.descrizione, r.article_code, r.fornitori, perArticolo(r.article_code), g, regoleForn, listinoDaRiga(r), coloreDaRiga(r));
    d.line_count += 1; d.totale_str += calc.totale * Number(r.quantity); if (calc.applicate.length === 0) d.senza_regola += 1;
    per.set(r.shipment_id, d);
  }
  return c.json([...per.values()].slice(0, 200).map(d => ({ ...d, totale_str: arrotonda(d.totale_str) })));
});

// Dettaglio di un despacho: righe con descrizione, prezzo unitario stimato e regole applicate.
fatturazioneRoutes.get('/despachi/:id', requireModule('fatturazione'), async (c) => {
  const id = c.req.param('id');
  if (!id || id.length > 50) throw new HTTPException(400, { message: 'Despacho non valido' });
  const righe = await db<RigaDb[]>`
    SELECT shipment_id, line_no, shipment_date::text, customer_account, article_code, quantity::text, order_no, descrizione, descrizione_articolo, lsa_model, commessa, fornitori, listino_stato, listino_prezzo::text, colore_stato, colore_prezzo::text, colore_codice
    FROM fatt_riga WHERE shipment_id = ${id} AND customer_account IN (SELECT conto FROM fatt_conto) ORDER BY line_no`;   // solo i conti configurati
  if (righe.length === 0) throw new HTTPException(404, { message: 'Despacho non trovato' });
  const [regole, gruppi, regoleForn] = await Promise.all([leggiRegole(), leggiGruppi(), leggiRegoleForn()]);
  const g = mappaGruppi(gruppi);
  const perArticolo = indicizza(regole);
  const out = righe.map(r => {
    const calc = calcolaRiga(r.descrizione, r.article_code, r.fornitori, perArticolo(r.article_code), g, regoleForn, listinoDaRiga(r), coloreDaRiga(r));
    const quantity = Number(r.quantity);
    return { line_no: r.line_no, article_code: r.article_code, quantity, order_no: r.order_no, descrizione: r.descrizione, descrizione_articolo: r.descrizione_articolo, lsa_model: r.lsa_model, commessa: r.commessa,
             prezzo_str: calc.totale, totale_riga: arrotonda(calc.totale * quantity), regole: calc.applicate };
  });
  return c.json({ shipment_id: id, shipment_date: righe[0]!.shipment_date, customer_account: righe[0]!.customer_account, righe: out, totale_str: arrotonda(out.reduce((s, r) => s + r.totale_riga, 0)) });
});

// Tutte le righe di tutte le spedizioni in una tabella sola (stesse colonne del dettaglio) con il valore fatturato letto da BC e il confronto col totale STR.
// Le regole si calcolano in codice, quindi si leggono fino a MAX_RIGHE_TABELLA righe del filtro e poi si pagina; `troncato` avvisa se ce ne sono di piu'.
const MAX_RIGHE_TABELLA = 20000;
interface RigaTabella extends RigaDb { fatt_importo: string | null; fatt_qta: string | null; fatt_n_sped: number | null }
const StatoFattSchema = z.enum(['coincide', 'differisce', 'non_fatturato', 'parziale', 'non_letto']);
fatturazioneRoutes.get('/righe', requireModule('fatturazione'), async (c) => {
  const parsed = z.object({ from: DataSchema.optional(), to: DataSchema.optional(), search: z.string().max(60).optional(),
    articolo: z.string().max(60).optional(), testo: z.string().max(60).optional(), descart: z.string().max(60).optional(),
    model: z.string().max(60).optional(), commessa: z.string().max(60).optional(), cliente: z.string().max(60).optional(),
    stato: StatoFattSchema.optional(), regole: z.enum(['con', 'senza']).optional(),
    testo_vuoto: z.enum(['si', 'no']).optional(), commessa_vuota: z.enum(['si', 'no']).optional(),   // descrizione / commessa vuota (si) o compilata (no)
    limit: z.coerce.number().int().min(1).max(500).default(200), offset: z.coerce.number().int().min(0).default(0) }).safeParse(c.req.query());
  if (!parsed.success) throw new HTTPException(400, { message: 'Filtri non validi' });
  const q = parsed.data;
  const like = (v: string) => '%' + v.replace(/[%_\\]/g, m => '\\' + m) + '%';
  const righe = await db<RigaTabella[]>`
    SELECT shipment_id, line_no, shipment_date::text, customer_account, article_code, quantity::text, order_no, descrizione, descrizione_articolo, lsa_model, commessa, fornitori,
           fatt_importo::text, fatt_qta::text, fatt_n_sped, listino_stato, listino_prezzo::text, colore_stato, colore_prezzo::text, colore_codice
    FROM fatt_riga
    WHERE customer_account IN (SELECT conto FROM fatt_conto)
      ${q.from ? db`AND shipment_date >= ${q.from}` : db``}
      ${q.to ? db`AND shipment_date <= ${q.to}` : db``}
      ${q.search ? db`AND shipment_id ILIKE ${like(q.search)}` : db``}
      ${q.cliente ? db`AND customer_account = ${q.cliente}` : db``}
      ${q.articolo ? db`AND article_code ILIKE ${like(q.articolo)}` : db``}
      ${q.testo ? db`AND descrizione ILIKE ${like(q.testo)}` : db``}
      ${q.descart ? db`AND descrizione_articolo ILIKE ${like(q.descart)}` : db``}
      ${q.model ? db`AND lsa_model ILIKE ${like(q.model)}` : db``}
      ${q.commessa ? db`AND commessa ILIKE ${like(q.commessa)}` : db``}
      ${q.testo_vuoto === 'si' ? db`AND COALESCE(btrim(descrizione), '') = ''` : q.testo_vuoto === 'no' ? db`AND COALESCE(btrim(descrizione), '') <> ''` : db``}
      ${q.commessa_vuota === 'si' ? db`AND COALESCE(btrim(commessa), '') = ''` : q.commessa_vuota === 'no' ? db`AND COALESCE(btrim(commessa), '') <> ''` : db``}
    ORDER BY shipment_date DESC NULLS LAST, shipment_id DESC, line_no
    LIMIT ${MAX_RIGHE_TABELLA + 1}`;
  const troncato = righe.length > MAX_RIGHE_TABELLA;
  const [regole, regoleForn] = await Promise.all([leggiRegole(), leggiRegoleForn()]);
  const g = mappaGruppi(await leggiGruppi());
  const perArticolo = indicizza(regole);
  const num = (v: string | null) => (v == null ? null : Number(v));
  const tutte = righe.slice(0, MAX_RIGHE_TABELLA).map(r => {
    const calc = calcolaRiga(r.descrizione, r.article_code, r.fornitori, perArticolo(r.article_code), g, regoleForn, listinoDaRiga(r), coloreDaRiga(r));
    const quantity = Number(r.quantity);
    const totale_riga = arrotonda(calc.totale * quantity);
    const fatturato = valutaFatturato(quantity, totale_riga, { fatt_importo: num(r.fatt_importo), fatt_qta: num(r.fatt_qta), fatt_n_sped: r.fatt_n_sped });
    return { shipment_id: r.shipment_id, shipment_date: r.shipment_date, customer_account: r.customer_account, line_no: r.line_no, article_code: r.article_code,
             descrizione_articolo: r.descrizione_articolo, lsa_model: r.lsa_model, commessa: r.commessa, descrizione: r.descrizione, quantity,
             regole: calc.applicate.map(a => ({ nome: a.nome, prezzo: a.prezzo, ...(a.id === LISTINO_ID ? { listino: true } : {}) })), listino_stato: r.listino_stato, colore_stato: r.colore_stato,
             prezzo_str: calc.totale, totale_riga, fatturato };
  });
  const perRegole = tutte.filter(r => !q.regole || (r.regole.length === 0) === (q.regole === 'senza'));
  const filtrate = perRegole.filter(r => !q.stato || r.fatturato.stato === q.stato);
  // I contatori per stato ignorano il filtro «stato»: restano uguali mentre si passa da uno all'altro.
  const conta = (s: StatoFatturato) => perRegole.filter(r => r.fatturato.stato === s).length;
  const confrontabili = filtrate.filter(r => r.fatturato.differenza != null);
  const riepilogo = {
    righe: filtrate.length, listino_avvisi: filtrate.filter(r => r.listino_stato === 'scaduto' || r.listino_stato === 'ambiguo').length, colore_avvisi: filtrate.filter(r => r.colore_stato === 'ambiguo').length, senza_regola: filtrate.filter(r => r.regole.length === 0).length,
    totale_str: arrotonda(filtrate.reduce((s, r) => s + r.totale_riga, 0)),
    coincide: conta('coincide'), differisce: conta('differisce'), non_fatturato: conta('non_fatturato'), parziale: conta('parziale'), non_letto: conta('non_letto'),
    // Solo le righe confrontabili (unica spedizione e quantita' uguale): fatturato e STR dello stesso insieme di righe.
    totale_fatturato_confrontabili: arrotonda(confrontabili.reduce((s, r) => s + (r.fatturato.importo ?? 0), 0)),
    totale_str_confrontabili: arrotonda(confrontabili.reduce((s, r) => s + r.totale_riga, 0)),
    differenza_confrontabili: arrotonda(confrontabili.reduce((s, r) => s + (r.fatturato.differenza ?? 0), 0)),
    troncato,
  };
  return c.json({ riepilogo, righe: filtrate.slice(q.offset, q.offset + q.limit) });
});

// Prova di una descrizione, senza BC (per scrivere e controllare le regole).
fatturazioneRoutes.post('/prova', requireModule('fatturazione'), async (c) => {
  const body = await parseBody(c, z.object({ article_code: z.string().trim().max(60), descrizione: z.string().max(500) }));
  return c.json(calcola(body.descrizione, body.article_code, await leggiRegole(), mappaGruppi(await leggiGruppi())));
});

fatturazioneRoutes.get('/regole', requireModule('fatturazione'), async (c) => c.json(await leggiRegole()));

const IdSchema = z.coerce.number().int().positive();
const parseId = (v: string | undefined): number => {
  const r = IdSchema.safeParse(v);
  if (!r.success) throw new HTTPException(400, { message: 'Id non valido' });
  return r.data;
};

/** Una regola uguale (stesso articolo e stesse parole) si sommerebbe due volte: non si ammette. */
async function controllaDuplicato(r: RegolaInput, tranneId?: number) {
  const k = chiaveRegola(r);
  if ((await leggiRegole()).some(x => x.id !== tranneId && chiaveRegola(x) === k)) {
    throw new HTTPException(409, { message: 'Esiste già una regola con lo stesso articolo e le stesse parole' });
  }
}

fatturazioneRoutes.post('/regole', requireManage('fatturazione'), async (c) => {
  const r = await parseBody(c, RegolaInputSchema);
  const user = c.get('user');
  if (Number((await db<{ n: string }[]>`SELECT count(*)::text n FROM fatt_regola`)[0]!.n) >= MAX_REGOLE) throw new HTTPException(400, { message: `Massimo ${MAX_REGOLE} regole` });
  await controllaDuplicato(r);
  const [row] = await db<{ id: string }[]>`
    INSERT INTO fatt_regola (ordine, nome, attiva, article_code, prezzo, logica, condizioni, eccezioni, creato_da)
    VALUES (0, ${r.nome}, ${r.attiva}, ${r.article_code}, ${r.prezzo}, 'tutte', ${db.json(condizioniDa(r) as never)}, ${db.json([] as never)}, ${user.username})
    RETURNING id`;
  await auditLog({ userId: user.id, username: user.username, action: 'fatturazione.regola_creata', entity: 'fatt_regola', entityId: row!.id });
  return c.json((await leggiRegole()).find(x => x.id === Number(row!.id)), 201);
});

fatturazioneRoutes.put('/regole/:id', requireManage('fatturazione'), async (c) => {
  const id = parseId(c.req.param('id'));
  const r = await parseBody(c, RegolaInputSchema);
  const user = c.get('user');
  await controllaDuplicato(r, id);
  const [row] = await db<{ id: string }[]>`
    UPDATE fatt_regola SET nome = ${r.nome}, attiva = ${r.attiva}, article_code = ${r.article_code}, prezzo = ${r.prezzo},
      logica = 'tutte', condizioni = ${db.json(condizioniDa(r) as never)}, eccezioni = ${db.json([] as never)}, aggiornato_at = now()
    WHERE id = ${id} RETURNING id`;
  if (!row) throw new HTTPException(404, { message: 'Regola non trovata' });
  await auditLog({ userId: user.id, username: user.username, action: 'fatturazione.regola_modificata', entity: 'fatt_regola', entityId: String(id) });
  return c.json((await leggiRegole()).find(x => x.id === id));
});

fatturazioneRoutes.put('/regole/:id/attiva', requireManage('fatturazione'), async (c) => {
  const id = parseId(c.req.param('id'));
  const { attiva } = await parseBody(c, z.object({ attiva: z.boolean() }));
  const [row] = await db`UPDATE fatt_regola SET attiva = ${attiva}, aggiornato_at = now() WHERE id = ${id} RETURNING id`;
  if (!row) throw new HTTPException(404, { message: 'Regola non trovata' });
  return c.json({ id, attiva });
});

fatturazioneRoutes.delete('/regole/:id', requireManage('fatturazione'), async (c) => {
  const id = parseId(c.req.param('id'));
  const user = c.get('user');
  await db`DELETE FROM fatt_regola WHERE id = ${id}`;
  await auditLog({ userId: user.id, username: user.username, action: 'fatturazione.regola_eliminata', entity: 'fatt_regola', entityId: String(id) });
  return c.json({ status: 'deleted' });
});

// Eliminazione in blocco (le regole filtrate nella pagina).
fatturazioneRoutes.post('/regole/elimina', requireManage('fatturazione'), async (c) => {
  const { ids } = await parseBody(c, z.object({ ids: z.array(z.number().int().positive()).min(1).max(MAX_REGOLE) }));
  const user = c.get('user');
  const righe = await db`DELETE FROM fatt_regola WHERE id IN ${db(ids)} RETURNING id`;
  await auditLog({ userId: user.id, username: user.username, action: 'fatturazione.regole_eliminate', entity: 'fatt_regola', details: { regole: righe.length } });
  return c.json({ status: 'deleted', count: righe.length });
});

// Carica regole da Excel: Articolo, Cerca 1-3, Distanza, Prezzo, Note. Stessa regola (articolo + parole) = aggiorna prezzo/note.
fatturazioneRoutes.post('/regole/import-excel', requireManage('fatturazione'), async (c) => {
  let formData: FormData;
  try { formData = await c.req.formData(); } catch { throw new HTTPException(400, { message: 'Richiesta multipart non valida' }); }
  const file = formData.get('file') as File | null;
  if (!file) throw new HTTPException(400, { message: 'File mancante (campo "file")' });
  const buffer = Buffer.from(await file.arrayBuffer());
  validateSpmaFile(buffer, file.name);
  const user = c.get('user');
  const esito = await importaRegole(buffer, user.username);
  await auditLog({ userId: user.id, username: user.username, action: 'fatturazione.regole_importate', entity: 'fatt_regola', details: { lette: esito.total_rows, caricate: esito.upserted, saltate: esito.skipped } });
  return c.json(esito);
});

// Regole per fornitore: marca [CPC]/[ZANASI] nella descrizione + fornitore trovato in BC -> prezzo.
fatturazioneRoutes.get('/regole-fornitore', requireModule('fatturazione'), async (c) => c.json(await leggiRegoleForn()));

const isDuplicato = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === '23505';

fatturazioneRoutes.post('/regole-fornitore', requireManage('fatturazione'), async (c) => {
  const r: RegolaFornInput = await parseBody(c, RegolaFornInputSchema);
  const user = c.get('user');
  if (Number((await db<{ n: string }[]>`SELECT count(*)::text n FROM fatt_regola_forn`)[0]!.n) >= MAX_REGOLE_FORN) throw new HTTPException(400, { message: `Massimo ${MAX_REGOLE_FORN} regole` });
  let id: string;
  try {
    const [row] = await db<{ id: string }[]>`
      INSERT INTO fatt_regola_forn (nome, attiva, marca, article_code, fornitore, prezzo, creato_da)
      VALUES (${r.nome}, ${r.attiva}, ${r.marca}, ${r.article_code}, ${r.fornitore}, ${r.prezzo}, ${user.username}) RETURNING id`;
    id = row!.id;
  } catch (e) {
    if (isDuplicato(e)) throw new HTTPException(409, { message: 'Esiste già una regola con la stessa marca, lo stesso articolo e lo stesso fornitore' });
    throw e;
  }
  await auditLog({ userId: user.id, username: user.username, action: 'fatturazione.regola_fornitore_creata', entity: 'fatt_regola_forn', entityId: id });
  return c.json((await leggiRegoleForn()).find(x => x.id === Number(id)), 201);
});

fatturazioneRoutes.put('/regole-fornitore/:id', requireManage('fatturazione'), async (c) => {
  const id = parseId(c.req.param('id'));
  const r: RegolaFornInput = await parseBody(c, RegolaFornInputSchema);
  const user = c.get('user');
  let row: { id: string } | undefined;
  try {
    [row] = await db<{ id: string }[]>`
      UPDATE fatt_regola_forn SET nome = ${r.nome}, attiva = ${r.attiva}, marca = ${r.marca}, article_code = ${r.article_code},
        fornitore = ${r.fornitore}, prezzo = ${r.prezzo}, aggiornato_at = now()
      WHERE id = ${id} RETURNING id`;
  } catch (e) {
    if (isDuplicato(e)) throw new HTTPException(409, { message: 'Esiste già una regola con la stessa marca, lo stesso articolo e lo stesso fornitore' });
    throw e;
  }
  if (!row) throw new HTTPException(404, { message: 'Regola non trovata' });
  await auditLog({ userId: user.id, username: user.username, action: 'fatturazione.regola_fornitore_modificata', entity: 'fatt_regola_forn', entityId: String(id) });
  return c.json((await leggiRegoleForn()).find(x => x.id === id));
});

fatturazioneRoutes.delete('/regole-fornitore/:id', requireManage('fatturazione'), async (c) => {
  const id = parseId(c.req.param('id'));
  const user = c.get('user');
  await db`DELETE FROM fatt_regola_forn WHERE id = ${id}`;
  await auditLog({ userId: user.id, username: user.username, action: 'fatturazione.regola_fornitore_eliminata', entity: 'fatt_regola_forn', entityId: String(id) });
  return c.json({ status: 'deleted' });
});

fatturazioneRoutes.get('/gruppi', requireModule('fatturazione'), async (c) => c.json(await leggiGruppi()));

fatturazioneRoutes.put('/gruppi', requireManage('fatturazione'), async (c) => {
  const { gruppi } = await parseBody(c, z.object({
    gruppi: z.array(z.object({
      nome:   z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_]+$/),
      parole: z.array(z.string().trim().min(1).max(60)).max(200),
    })).max(100),
  }));
  const user = c.get('user');
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    await tx`DELETE FROM fatt_gruppo`;
    for (const g of gruppi) await tx`INSERT INTO fatt_gruppo (nome, parole) VALUES (${normalizza(g.nome)}, ${g.parole})`;
  });
  await auditLog({ userId: user.id, username: user.username, action: 'fatturazione.gruppi_salvati', entity: 'fatt_gruppo', details: { gruppi: gruppi.length } });
  return c.json(await leggiGruppi());
});

fatturazioneRoutes.get('/conti', requireModule('fatturazione'), async (c) => c.json(await leggiConti()));

fatturazioneRoutes.put('/conti', requireManage('fatturazione'), async (c) => {
  const { conti } = await parseBody(c, z.object({ conti: z.array(z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9_-]+$/)).max(50) }));
  const user = c.get('user');
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    await tx`DELETE FROM fatt_conto`;
    for (const conto of new Set(conti.map(x => x.toUpperCase()))) await tx`INSERT INTO fatt_conto (conto) VALUES (${conto})`;
  });
  await auditLog({ userId: user.id, username: user.username, action: 'fatturazione.conti_salvati', entity: 'fatt_conto', details: { conti } });
  return c.json(await leggiConti());
});
