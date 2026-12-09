// Fatturazione: lettura da Business Central (sola lettura).
// Descrizione = «LSA Description Extension» della riga dell'ordine di vendita collegata alla riga di spedizione
// (stesso campo che usa programma-produzione; vive nella tabella "$ext" di Sales Line).
import sql from 'mssql';
import { getDynamicsConfig } from '../edi/dynamics-client.js';

const LINE_TABLE       = 'STR$EOS CWS Shipment Line$a879d9e1-a8d9-4dc8-87d8-69d278c5e003';
// Tabella "$ext" della riga di spedizione: LSA Task No_ = commessa (come in edi/dynamics-client.ts).
const LINE_LSA_TABLE = 'STR$EOS CWS Shipment Line$a879d9e1-a8d9-4dc8-87d8-69d278c5e003$ext';
const LSA_TASK_NO = 'LSA Task No_$34bccc94-c43f-4899-8aa8-c820f9e64421';
const SALES_LINE_TABLE = 'STR$Sales Line$437dbf0e-84ff-417a-965d-ed2bb9650972';
const SALES_LINE_LSA_TABLE = 'STR$Sales Line$437dbf0e-84ff-417a-965d-ed2bb9650972$ext';
const LSA_DESC_EXT = 'LSA Description Extension$34bccc94-c43f-4899-8aa8-c820f9e64421';
const LSA_MODEL_EXT = 'LSA Model$34bccc94-c43f-4899-8aa8-c820f9e64421';
// Regole per fornitore: distinta base (vista, stessa base dati) e righe di ricevimento acquisti collegate all'ordine di produzione.
const DIBA_VIEW = 'LSA_0300_DIBA';
const RCPT_LINE_TABLE = 'STR$Purch_ Rcpt_ Line$437dbf0e-84ff-417a-965d-ed2bb9650972';
const PROD_ORDER_EXT_TABLE = 'STR$Production Order$437dbf0e-84ff-417a-965d-ed2bb9650972$ext';
const PO_TASK_NO = 'LSA Task No_$d8ad3d08-c42e-44c8-a008-f1614a4caebe';   // commessa dell'ordine di produzione
const DIBA_MAX_LIVELLI = 12;
const BLOCCO_PARAM = 500;
const DOC_TYPE_ORDER = 1;   // Sales Line."Document Type" = Order

export interface RigaDespacho {
  shipment_id:  string;
  line_no:      number;
  article_code: string;
  quantity:     number;
  order_no:     string;
  descrizione:  string;
  descrizione_articolo: string;
  lsa_model:    string;
  commessa:     string;
}

export async function getRigheDespachi(shipmentIds: string[]): Promise<RigaDespacho[]> {
  if (shipmentIds.length === 0) return [];
  const pool = await sql.connect(getDynamicsConfig());
  try {
    const req = pool.request();
    const ph = shipmentIds.map((id, i) => { req.input(`s${i}`, sql.VarChar(50), id); return `@s${i}`; });
    const res = await req.query(`
      SELECT l.[Document No_] AS shipment_id, l.[Line No_] AS line_no, l.[No_] AS article_code,
             l.[Quantity (Base)] AS quantity, l.[Order No_] AS order_no,
             LTRIM(RTRIM(ISNULL(lsa.[${LSA_DESC_EXT}], ''))) AS descrizione,
             LTRIM(RTRIM(ISNULL(sl.[Description], ''))) AS descrizione_articolo,
             LTRIM(RTRIM(ISNULL(lsa.[${LSA_MODEL_EXT}], ''))) AS lsa_model,
             LTRIM(RTRIM(ISNULL(lsc.[${LSA_TASK_NO}], ''))) AS commessa
      FROM [${LINE_TABLE}] l
      LEFT JOIN [${LINE_LSA_TABLE}] lsc
        ON lsc.[Document No_] = l.[Document No_] AND lsc.[Line No_] = l.[Line No_]
      LEFT JOIN [${SALES_LINE_TABLE}] sl
        ON sl.[Document Type] = ${DOC_TYPE_ORDER} AND sl.[Document No_] = l.[Order No_] AND sl.[Line No_] = l.[Order Line No_]
      LEFT JOIN [${SALES_LINE_LSA_TABLE}] lsa
        ON lsa.[Document Type] = sl.[Document Type] AND lsa.[Document No_] = sl.[Document No_] AND lsa.[Line No_] = sl.[Line No_]
      WHERE l.[Document No_] IN (${ph.join(', ')})
        AND LTRIM(RTRIM(ISNULL(l.[No_], ''))) <> ''
      ORDER BY l.[Document No_], l.[Line No_]
    `);
    return (res.recordset as Array<Record<string, unknown>>).map(r => ({
      shipment_id:  String(r.shipment_id ?? '').trim(),
      line_no:      Number(r.line_no ?? 0),
      article_code: String(r.article_code ?? '').trim(),
      quantity:     Number(r.quantity ?? 0),
      order_no:     String(r.order_no ?? '').trim(),
      descrizione:  String(r.descrizione ?? '').trim(),
      descrizione_articolo: String(r.descrizione_articolo ?? '').trim(),
      lsa_model:    String(r.lsa_model ?? '').trim(),
      commessa:     String(r.commessa ?? '').trim(),
    }));
  } finally {
    await pool.close();
  }
}

const blocchi = <T>(v: T[], n: number): T[][] => Array.from({ length: Math.ceil(v.length / n) }, (_, i) => v.slice(i * n, (i + 1) * n));

/** Componenti (a tutti i livelli) di ogni articolo, dalla distinta base. Chiave = codice articolo. L'articolo stesso e' incluso. */
async function componentiDistinta(pool: sql.ConnectionPool, articoli: string[]): Promise<Map<string, Set<string>>> {
  const figli = new Map<string, Set<string>>();
  let fronte = [...new Set(articoli)];
  const visti = new Set(fronte);
  for (let livello = 0; livello < DIBA_MAX_LIVELLI && fronte.length > 0; livello++) {
    const prossimo: string[] = [];
    for (const parte of blocchi(fronte, BLOCCO_PARAM)) {
      const req = pool.request();
      const ph = parte.map((a, i) => { req.input(`a${i}`, sql.NVarChar(50), a); return `@a${i}`; });
      const res = await req.query(`
        SELECT DISTINCT LTRIM(RTRIM(CodPadre)) AS padre, LTRIM(RTRIM(CodArt_Riga)) AS figlio
        FROM [dbo].[${DIBA_VIEW}] WITH (NOLOCK)
        WHERE Tiporiga = 'Art' AND CodPadre IN (${ph.join(', ')}) AND LTRIM(RTRIM(ISNULL(CodArt_Riga, ''))) <> ''`);
      for (const r of res.recordset as Array<{ padre: string; figlio: string }>) {
        const set = figli.get(r.padre) ?? new Set<string>();
        set.add(r.figlio); figli.set(r.padre, set);
        if (!visti.has(r.figlio)) { visti.add(r.figlio); prossimo.push(r.figlio); }
      }
    }
    fronte = prossimo;
  }
  const out = new Map<string, Set<string>>();
  for (const a of new Set(articoli)) {
    const tutti = new Set<string>([a]);
    const pila = [a];
    while (pila.length > 0) for (const f of figli.get(pila.pop()!) ?? []) if (!tutti.has(f)) { tutti.add(f); pila.push(f); }
    out.set(a, tutti);
  }
  return out;
}

export interface RichiestaFornitori { article_code: string; commessa: string }

/**
 * Per ogni (articolo, commessa): fornitori (tra quelli indicati) da cui e' arrivato un componente della distinta base
 * in quella commessa (ricevimento acquisti collegato a un ordine di produzione con quella commessa). Chiave = «commessa|articolo».
 * Sola lettura.
 */
export async function getFornitoriRiceventi(richieste: RichiestaFornitori[], fornitori: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (richieste.length === 0 || fornitori.length === 0) return out;
  const pool = await sql.connect(getDynamicsConfig());
  try {
    const comp = await componentiDistinta(pool, richieste.map(r => r.article_code));
    const commesse = [...new Set(richieste.map(r => r.commessa))];
    const ricevuti = new Map<string, Map<string, Set<string>>>();   // commessa -> componente -> fornitori
    for (const parte of blocchi(commesse, BLOCCO_PARAM)) {
      const req = pool.request();
      const pc = parte.map((c, i) => { req.input(`c${i}`, sql.NVarChar(50), c); return `@c${i}`; });
      const pf = fornitori.map((f, i) => { req.input(`f${i}`, sql.NVarChar(20), f); return `@f${i}`; });
      const res = await req.query(`
        SELECT DISTINCT LTRIM(RTRIM(po.[${PO_TASK_NO}])) AS commessa, LTRIM(RTRIM(r.[No_])) AS componente, LTRIM(RTRIM(r.[Buy-from Vendor No_])) AS fornitore
        FROM [${RCPT_LINE_TABLE}] r WITH (NOLOCK)
        INNER JOIN [${PROD_ORDER_EXT_TABLE}] po WITH (NOLOCK) ON po.[No_] = r.[Prod_ Order No_]
        WHERE po.[${PO_TASK_NO}] IN (${pc.join(', ')}) AND r.[Buy-from Vendor No_] IN (${pf.join(', ')})`);
      for (const r of res.recordset as Array<{ commessa: string; componente: string; fornitore: string }>) {
        const perComp = ricevuti.get(r.commessa) ?? new Map<string, Set<string>>();
        const set = perComp.get(r.componente) ?? new Set<string>();
        set.add(r.fornitore.toUpperCase()); perComp.set(r.componente, set); ricevuti.set(r.commessa, perComp);
      }
    }
    for (const r of richieste) {
      const trovati = new Set<string>();
      const perComp = ricevuti.get(r.commessa);
      if (perComp) for (const c of comp.get(r.article_code) ?? []) for (const f of perComp.get(c) ?? []) trovati.add(f);
      out.set(`${r.commessa}|${r.article_code}`, [...trovati].sort());
    }
    return out;
  } finally {
    await pool.close();
  }
}
