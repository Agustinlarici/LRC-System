// Stato degli ordini per commessa: quanti codici articolo hanno gli ordini (Confermato + Forecast) di ogni commessa.
// Serve a dire, accanto a ogni scheda, se gli ordini sono gia' arrivati. Non legge ne' mostra il testo degli ordini.
// La commessa si confronta senza zeri iniziali (la scheda dice 307177, l'ordine puo' dire 0307177).

import { righeOrdini } from './ordini-sorgente.js';

export const MAX_COMMESSE_STATO = 500;

export const chiaveCommessa = (c: string): string => c.trim().replace(/^0+/, '');

export async function statoOrdini(commesse: readonly string[]): Promise<Record<string, number>> {
  const chiavi = [...new Set(commesse.map(chiaveCommessa).filter(Boolean))].slice(0, MAX_COMMESSE_STATO);
  if (chiavi.length === 0) return {};
  const distinti = new Map<string, Set<string>>();
  for (const r of await righeOrdini(chiavi)) (distinti.get(r.chiave) ?? distinti.set(r.chiave, new Set()).get(r.chiave)!).add(r.codice);
  return Object.fromEntries([...distinti].map(([c, codici]) => [c, codici.size]));
}
