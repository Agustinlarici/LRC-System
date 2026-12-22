// Ordini produzione: sigle che non hanno una riga propria ma sono scritte DENTRO il testo di un'altra (es. TML5 dentro LIVR).
// Stessa ricerca di «Programma produzione (schede)»; una scrittura diversa dalla sigla non si assegna mai da sola: si chiede.

import { entroUno, sottosigleAccettate } from './matrice.js';
import { collapse } from './text.js';
import type { Opzione } from './types.js';

/** codice scritto → sigla giusta; null = «non e' una sigla» */
export type AliasSigle = ReadonlyMap<string, string | null>;

export interface DaConfermare { scritto: string; suggeriti: string[]; dentro: string; frase: string }

export interface ConSottoSigle {
  /** le righe della scheda piu' una riga «virtuale» per ogni sigla trovata nei testi */
  opzioni: Opzione[];
  /** sigla trovata → sigla della riga che la contiene */
  dentro: Map<string, string>;
  daConfermare: DaConfermare[];
}

export function conSottoSigle(opzioni: readonly Opzione[], sigle: Iterable<string>, alias: AliasSigle = new Map()): ConSottoSigle {
  const propri = new Set(opzioni.map(o => collapse(o.codice)));
  const mancanti = new Set([...sigle].map(collapse).filter(s => s && !propri.has(s)));
  const out: ConSottoSigle = { opzioni: [...opzioni], dentro: new Map(), daConfermare: [] };
  if (mancanti.size === 0) return out;
  const giusti = new Map<string, string>();
  for (const [scritto, sigla] of alias) if (sigla) giusti.set(scritto, sigla);
  const ctx = { alias: giusti, decisi: new Set(alias.keys()) };
  const trovate = new Map<string, { testi: string[]; o: Opzione }>();
  const chieste = new Set<string>();
  for (const o of opzioni) {
    for (const x of sottosigleAccettate(o, mancanti, ctx, propri)) {
      if (mancanti.has(x.codice)) {
        const t = trovate.get(x.codice) ?? trovate.set(x.codice, { testi: [], o }).get(x.codice)!;
        if (!t.testi.includes(x.testo)) t.testi.push(x.testo);
      } else if (/\d/.test(x.codice) && !chieste.has(x.codice)) {     // senza cifre sono parole normali (es. LIVREA ~ LIVR)
        chieste.add(x.codice);
        const suggeriti = [...mancanti].filter(s => s.length >= 4 && entroUno(x.codice, s)).sort();
        if (suggeriti.length) out.daConfermare.push({ scritto: x.codice, suggeriti, dentro: o.codice, frase: x.testo });
      }
    }
  }
  for (const [codice, t] of trovate) {
    out.opzioni.push({ ...t.o, codice, descrizione: '', valore: 'SI', nota: '', blocchi_testo: [{ n: 0, righe: [], testo: t.testi.join(' ') }], anomalie: [], suggerito: undefined });
    out.dentro.set(codice, t.o.codice);
  }
  return out;
}
