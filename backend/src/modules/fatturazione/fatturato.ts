// Fatturazione: confronto tra il totale stimato STR di una riga e quanto e' stato fatturato (letto da BC). Puro (senza DB), si prova senza BC.
// Il valore fatturato e' di tutta la riga d'ordine (Order No_ + Order Line No_): vale per questa spedizione solo se e' l'unica spedizione di quella
// riga e la quantita' fatturata e' uguale a quella spedita; altrimenti il confronto non e' affidabile e la riga e' «parziale».

export const TOLLERANZA = 0.01;   // euro: l'Amount di BC e' arrotondato per riga

export type StatoFatturato = 'coincide' | 'differisce' | 'non_fatturato' | 'parziale' | 'non_letto';
export interface DatiFatturato { fatt_importo: number | null; fatt_qta: number | null; fatt_n_sped: number | null }
export interface EsitoFatturato { stato: StatoFatturato; importo: number | null; differenza: number | null }

const arrotonda = (n: number): number => Math.round(n * 100) / 100;
const uguali = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;

/** `quantity` = quantita' spedita della riga; `totaleRiga` = totale stimato STR (prezzo unitario × quantita'). */
export function valutaFatturato(quantity: number, totaleRiga: number, d: DatiFatturato): EsitoFatturato {
  if (d.fatt_qta == null || d.fatt_importo == null) return { stato: 'non_letto', importo: null, differenza: null };
  if (uguali(d.fatt_qta, 0)) return { stato: 'non_fatturato', importo: null, differenza: null };
  if (d.fatt_n_sped !== 1 || !uguali(d.fatt_qta, quantity)) return { stato: 'parziale', importo: arrotonda(d.fatt_importo), differenza: null };
  const differenza = arrotonda(d.fatt_importo - totaleRiga);
  return { stato: Math.abs(differenza) <= TOLLERANZA + 1e-9 ? 'coincide' : 'differisce', importo: arrotonda(d.fatt_importo), differenza };
}
