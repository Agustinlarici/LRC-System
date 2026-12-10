/**
 * Riconciliazione dello storico con WebThron (funzioni pure, testabili).
 *
 * Dopo aver riletto una finestra da iKnow (rilettura notturna, backfill, carica dei 6 mesi) lo storico
 * deve restare uguale: le righe che nella finestra non ci sono più in iKnow si eliminano.
 * Qui si decide COSA eliminare; la scrittura sta in pg-webthron-sync.ts.
 */

import { dayBoundsNaive } from './webthron-time.js';
import type { HistoryKey } from './webthron-dedupe.js';

export interface RigaStorico extends HistoryKey { id: number }

/** Se le righe da eliminare sono più di questa quota (%) di quelle della finestra, non si elimina nulla. */
export const RICONCILIA_MAX_PCT = 30;
/** Sotto questo numero di righe il tetto in % non si applica (finestre piccole: poche righe sono molte in %). */
export const RICONCILIA_MIN_RIGHE = 20;
/** Non si tocca ciò che è più recente di (inizio lettura − questo margine): potrebbe essere arrivato dopo la lettura. */
export const RICONCILIA_MARGINE_MS = 10 * 60_000;

const chiave = (r: HistoryKey) => `${r.fase}\u0000${r.cod_seriale}\u0000${r.data_inserimento.getTime()}`;

/** Id delle righe dello storico (già limitate alla finestra) che non compaiono tra quelle lette da iKnow. */
export function idDaEliminare(nelloStorico: RigaStorico[], lette: HistoryKey[]): number[] {
  const viste = new Set(lette.map(chiave));
  return nelloStorico.filter(r => !viste.has(chiave(r))).map(r => r.id);
}

/** Decide se eliminare: niente se non c'è nulla da togliere o se la quota è sospetta (lettura incompleta, errore di filtro). */
export function valutaEliminazione(daEliminare: number, totaleInFinestra: number): { ok: boolean; motivo?: string } {
  if (daEliminare === 0) return { ok: false };
  if (daEliminare >= RICONCILIA_MIN_RIGHE && daEliminare * 100 > totaleInFinestra * RICONCILIA_MAX_PCT) {
    return { ok: false, motivo: `${daEliminare} righe su ${totaleInFinestra} sono oltre il ${RICONCILIA_MAX_PCT}%: non si elimina` };
  }
  return { ok: true };
}

/**
 * Finestra [da, a) di `datain` dei giorni di produzione [fromDay, toDay], come istanti reali:
 * le date di WebThron sono "naive" e il driver le legge come UTC (vedi webthron-time.ts).
 */
export function finestraGiorni(fromDay: string, toDay: string): { da: Date; a: Date } {
  const toDate = (s: string) => new Date(`${s.replace(' ', 'T')}Z`);
  return { da: toDate(dayBoundsNaive(fromDay).from), a: toDate(dayBoundsNaive(toDay).to) };
}
