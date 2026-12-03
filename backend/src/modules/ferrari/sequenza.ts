// Lettore di sequenze, parte pura (nessun database): «PPE1, poi entro 10 caratteri un colore, poi entro 10 caratteri una finitura».
// Stessa idea della catena di passi della fatturazione (regole-base.ts), con in piu' una cosa: restituisce COSA ha trovato,
// non solo si/no. E' quello che serve per leggere un valore (es. il colore) in un testo.
//
// Passo: una o piu' alternative («NERO», «ROSSO»…) e una finestra.
//  - 1° passo: ovunque nel testo, oppure entro i primi N caratteri.
//  - passi successivi: dopo la fine del passo precedente, entro N caratteri (la parola deve stare TUTTA dentro la finestra).
// Solo parole intere («AS06» non e' dentro «AS060»). Il confronto e' senza maiuscole/accenti e con gli spazi compressi.
// Se piu' parole si possono leggere nella stessa posizione vince la piu' lunga («NERO OPACO» prima di «NERO»).
// Se la stessa sequenza si puo' leggere in piu' punti del testo vince il primo punto.
// TODO: quando la fatturazione adottera' questo lettore (PR a parte), spostarlo fuori da ferrari/.

import { z } from 'zod';
import { collapse, phraseRegex } from './text.js';

export const MAX_PASSI_SEQUENZA = 5;

export const PassoSequenzaSchema = z.object({
  cerca: z.array(z.string().trim().min(1).max(60)).min(1).max(40),   // alternative: basta che ne compaia una
  finestra: z.number().int().min(1).max(1000).nullable(),            // null = senza limite
});
export type PassoSequenza = z.infer<typeof PassoSequenzaSchema>;

export interface Cattura { passo: number; testo: string; inizio: number; fine: number }

interface Candidata { testo: string; inizio: number; fine: number }

/** Le parole di un passo che compaiono in `testo` tra `da` e `limite`, dalla posizione piu' vicina; a parita' di posizione la piu' lunga. */
function candidate(testo: string, passo: PassoSequenza, da: number, limite: number): Candidata[] {
  const trovate: Candidata[] = [];
  for (const alt of new Set(passo.cerca.map(collapse).filter(Boolean))) {
    const rx = phraseRegex(alt, 'g');
    rx.lastIndex = da;
    for (let m = rx.exec(testo); m; m = rx.exec(testo)) {
      if (m.index + m[0].length > limite) break;                       // le occorrenze sono in ordine: le seguenti escono ancora di piu'
      trovate.push({ testo: m[0], inizio: m.index, fine: m.index + m[0].length });
      rx.lastIndex = m.index + 1;                                      // anche le occorrenze che si sovrappongono
    }
  }
  return trovate.sort((a, b) => a.inizio - b.inizio || b.fine - a.fine);
}

function cerca(testo: string, passi: readonly PassoSequenza[], i: number, da: number): Cattura[] | null {
  if (i === passi.length) return [];
  const passo = passi[i]!;
  const limite = passo.finestra == null ? testo.length : Math.min(testo.length, da + passo.finestra);
  for (const c of candidate(testo, passo, da, limite)) {
    const resto = cerca(testo, passi, i + 1, c.fine);                  // prova tutte le occorrenze (backtracking)
    if (resto) return [{ passo: i, ...c }, ...resto];
  }
  return null;
}

/** Le catture (una per passo, nell'ordine) se la sequenza compare nel testo, altrimenti null. Nessun passo = null (una sequenza vuota non dice nulla). */
export function trovaSequenza(testo: string, passi: readonly PassoSequenza[]): Cattura[] | null {
  if (passi.length === 0 || passi.length > MAX_PASSI_SEQUENZA) return null;
  return cerca(collapse(testo), passi, 0, 0);
}

export function descriviSequenza(passi: readonly PassoSequenza[]): string {
  return passi.map((p, i) => {
    const parole = p.cerca.map(x => `«${x}»`).join(' o ');
    if (i === 0) return p.finestra == null ? parole : `${parole} nei primi ${p.finestra} caratteri`;
    return p.finestra == null ? `poi ${parole}` : `poi entro ${p.finestra} caratteri ${parole}`;
  }).join(', ');
}
