// Righe d'ordine (Confermato + Forecast) di alcune commesse, per «Ordini produzione».
// Stesse righe della vista prod_order_unified (0043), ma interrogando le due tabelle: la vista unisce colonne varchar e text e PostgreSQL
// non puo' filtrarla al suo interno (la scorre tutta a ogni chiamata). Qui il filtro sulla commessa usa gli indici di 0134.
// Se cambia la vista, va cambiata anche questa: il test `ordini-sorgente.integration.test.ts` le confronta.

import { db } from '../../db/client.js';

export interface RigaOrdine { chiave: string; codice: string; testo: string }

/** `chiavi`: commesse senza zeri iniziali. */
export async function righeOrdini(chiavi: readonly string[]): Promise<RigaOrdine[]> {
  if (chiavi.length === 0) return [];
  const k = [...chiavi];
  return db<RigaOrdine[]>`
    SELECT ltrim(po.commessa, '0') AS chiave, po.codice_articolo AS codice, concat_ws(' ', po.description, po.description_extension) AS testo
    FROM prod_order po
    WHERE po.present_now = TRUE AND po.codice_articolo <> '' AND po.commessa <> '' AND ltrim(po.commessa, '0') = ANY(${k})
    UNION ALL
    SELECT ltrim(d.commessa, '0'), d.codice_articolo, concat_ws(' ', d.descrizione, d.ft3_testo)
    FROM edi_ferrari_delins d
    WHERE (d.tipo_documento = 'Forecast' OR d.tipo_schedulazione = 'Forecast') AND d.codice_articolo <> '' AND d.commessa <> ''
      AND ltrim(d.commessa, '0') = ANY(${k})
      AND NOT EXISTS (SELECT 1 FROM prod_order po2 WHERE po2.present_now = TRUE AND po2.commessa = d.commessa AND po2.codice_articolo = d.codice_articolo)
      AND NOT EXISTS (SELECT 1 FROM prod_forecast_chiuso fc WHERE fc.codice_articolo = d.codice_articolo AND fc.commessa = d.commessa)`;
}
