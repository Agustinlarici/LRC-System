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
// «@GRUPPO» in un passo = tutti i modi di scrivere i valori di quel gruppo (tabella ferrari_valore): ogni parola trovata porta con se'
// il suo valore unico (`valore` nella cattura), cosi' «NERO DS 1250» e «NERO OPACO» possono dare lo stesso risultato.
// TODO: quando la fatturazione adottera' questo lettore (PR a parte), spostarlo fuori da ferrari/.

import { z } from 'zod';
import { collapse, phraseRegex } from './text.js';

export const MAX_PASSI_SEQUENZA = 5;

export const PassoSequenzaSchema = z.object({
  cerca: z.array(z.string().trim().min(1).max(60)).min(1).max(40),   // alternative: basta che ne compaia una
  finestra: z.number().int().min(1).max(1000).nullable(),            // null = senza limite
});
export type PassoSequenza = z.infer<typeof PassoSequenzaSchema>;

/** gruppo → (come si scrive → valore unico), tutto maiuscolo e con gli spazi compressi. */
export type Gruppi = ReadonlyMap<string, ReadonlyMap<string, string>>;

export interface Cattura { passo: number; testo: string; inizio: number; fine: number; valore?: string }

interface Candidata { testo: string; inizio: number; fine: number; valore?: string }

/** Le parole di un passo, con il valore unico se vengono da un gruppo. «@GRUPPO» sconosciuto = nessuna parola (non trova mai niente). */
function paroleDelPasso(passo: PassoSequenza, gruppi: Gruppi): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>();
  for (const voce of passo.cerca) {
    if (voce.startsWith('@')) {
      for (const [alias, valore] of gruppi.get(collapse(voce.slice(1))) ?? []) if (!out.has(alias)) out.set(alias, valore);
    } else {
      const w = collapse(voce);
      if (w && !out.has(w)) out.set(w, undefined);
    }
  }
  return out;
}

// Una regex per parola, costruita una volta sola: con un gruppo di centinaia di modi di scrivere e centinaia di schede, ricostruirla
// a ogni testo costerebbe secondi. Si riusa solo dentro la stessa chiamata sincrona (lastIndex si imposta prima di ogni uso).
const REGEX = new Map<string, RegExp>();
const regexDi = (parola: string): RegExp => {
  let rx = REGEX.get(parola);
  if (!rx) {
    if (REGEX.size > 20_000) REGEX.clear();
    // «PARAURT*» = prefisso: la parola puo' continuare (PARAURTI, PARAURTO); senza asterisco solo parola intera
    rx = parola.endsWith('*') && parola.length > 1
      ? new RegExp(phraseRegex(parola.slice(0, -1), 'g').source.replace(/\(\?!\[A-Z0-9\]\)$/, '[A-Z0-9]*'), 'g')
      : phraseRegex(parola, 'g');
    REGEX.set(parola, rx);
  }
  return rx;
};

/** Le parole di un passo che compaiono in `testo` tra `da` e `limite`, dalla posizione piu' vicina; a parita' di posizione la piu' lunga. */
function candidate(testo: string, passo: PassoSequenza, da: number, limite: number, gruppi: Gruppi): Candidata[] {
  const trovate: Candidata[] = [];
  for (const [alt, valore] of paroleDelPasso(passo, gruppi)) {
    if (!testo.includes(alt.endsWith('*') ? alt.slice(0, -1) : alt)) continue;                                // il testo e' gia' normalizzato: scarto subito senza regex
    const rx = regexDi(alt);
    rx.lastIndex = da;
    for (let m = rx.exec(testo); m; m = rx.exec(testo)) {
      if (m.index + m[0].length > limite) break;                       // le occorrenze sono in ordine: le seguenti escono ancora di piu'
      trovate.push({ testo: m[0], inizio: m.index, fine: m.index + m[0].length, ...(valore !== undefined ? { valore } : {}) });
      rx.lastIndex = m.index + 1;                                      // anche le occorrenze che si sovrappongono
    }
  }
  return trovate.sort((a, b) => a.inizio - b.inizio || b.fine - a.fine);
}

function cerca(testo: string, passi: readonly PassoSequenza[], i: number, da: number, gruppi: Gruppi): Cattura[] | null {
  if (i === passi.length) return [];
  const passo = passi[i]!;
  const limite = passo.finestra == null ? testo.length : Math.min(testo.length, da + passo.finestra);
  for (const c of candidate(testo, passo, da, limite, gruppi)) {
    const resto = cerca(testo, passi, i + 1, c.fine, gruppi);                  // prova tutte le occorrenze (backtracking)
    if (resto) return [{ passo: i, ...c }, ...resto];
  }
  return null;
}

/** Le catture (una per passo, nell'ordine) se la sequenza compare nel testo, altrimenti null. Nessun passo = null (una sequenza vuota non dice nulla). */
export function trovaSequenza(testo: string, passi: readonly PassoSequenza[], gruppi: Gruppi = new Map()): Cattura[] | null {
  if (passi.length === 0 || passi.length > MAX_PASSI_SEQUENZA) return null;
  return cerca(collapse(testo), passi, 0, 0, gruppi);
}

export function descriviSequenza(passi: readonly PassoSequenza[]): string {
  return passi.map((p, i) => {
    const parole = p.cerca.map(x => (x.startsWith('@') ? x : `«${x}»`)).join(' o ');
    if (i === 0) return p.finestra == null ? parole : `${parole} nei primi ${p.finestra} caratteri`;
    return p.finestra == null ? `poi ${parole}` : `poi entro ${p.finestra} caratteri ${parole}`;
  }).join(', ');
}

/** Tutte le parole di UN passo trovate nel testo (per i componenti con piu' valori, es. i colori di una livrea), senza ripetizioni e senza sovrapposizioni. */
export function trovaTutte(testo: string, passo: PassoSequenza, gruppi: Gruppi = new Map()): Cattura[] {
  const t = collapse(testo);
  const out: Cattura[] = [];
  let fineUltima = -1;
  for (const c of candidate(t, passo, 0, t.length, gruppi)) {
    if (c.inizio < fineUltima) continue;             // dentro una parola gia' presa (NERO dentro NERO OPACO)
    out.push({ passo: 0, ...c });
    fineUltima = c.fine;
  }
  return out;
}
