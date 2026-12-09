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
