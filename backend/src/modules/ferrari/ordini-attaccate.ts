// Nelle note ordine le parole arrivano spesso attaccate («LI05GIALLO», «SILI05», «FBMBSI», «AMBERPPE1»). Si staccano una volta sola, prima di
// applicare le regole, e solo quando TUTTI i pezzi si riconoscono (sigla di una regola, colore/valore noto, o una parola dell'elenco):
// cosi' «LIVREA» o «WINGS» non diventano «LIVR EA» o «WING S».

import { collapse } from './text.js';
import type { Gruppi } from './sequenza.js';

const PAROLE = ['SI', 'CARBONIO', 'EXTRACAMPIONARIO', 'STANDARD', 'SUPERCAR', 'LUCIDO', 'OPACO', 'OTHER', 'PLATA'];

export interface Conosciute { sigle: ReadonlySet<string>; parole: ReadonlySet<string> }

export function conosciute(sigle: Iterable<string>, gruppi: Gruppi): Conosciute {
  const parole = new Set(PAROLE);
  for (const voci of gruppi.values()) for (const alias of voci.keys()) for (const p of collapse(alias).split(/[^A-Z0-9]+/)) if (p.length >= 3) parole.add(p);
  return { sigle: new Set([...sigle].map(collapse).filter(s => /^[A-Z0-9]{3,}$/.test(s) && /[A-Z]/.test(s))), parole };
}

/** I pezzi di una parola attaccata, se sono tutti riconosciuti e almeno uno e' una sigla; altrimenti null. */
function dividi(t: string, c: Conosciute): string[] | null {
  const memo = new Map<number, { pezzi: string[]; sigla: boolean } | null>();
  const da = (i: number): { pezzi: string[]; sigla: boolean } | null => {
    if (i === t.length) return { pezzi: [], sigla: false };
    if (memo.has(i)) return memo.get(i)!;
    let trovato: { pezzi: string[]; sigla: boolean } | null = null;
    for (let j = t.length; j > i && !trovato; j--) {      // prima il pezzo piu' lungo
      const p = t.slice(i, j);
      const sigla = c.sigle.has(p);
      // un numero da solo vale solo se dopo c'e' dell'altro (codice vernice prima della sigla): «AS060» non e' «AS06 0»
      if (!sigla && !c.parole.has(p) && !(/^\d+$/.test(p) && j < t.length)) continue;
      const resto = da(j);
      if (resto) trovato = { pezzi: [p, ...resto.pezzi], sigla: sigla || resto.sigla };
    }
    memo.set(i, trovato);
    return trovato;
  };
  const r = da(0);
  return r && r.sigla && r.pezzi.length > 1 ? r.pezzi : null;
}

export function staccaParole(testo: string, c: Conosciute): string {
  return testo.replace(/[A-Za-z0-9]+/g, parola => {
    const t = parola.toUpperCase();
    if (c.sigle.has(t) || c.parole.has(t)) return parola;
    const pezzi = dividi(t, c);
    if (pezzi) return pezzi.join(' ');
    // sigla che finisce con un numero seguita da una parola qualsiasi di almeno tre lettere
    const m = /^([A-Z]+[0-9]+)([A-Z]{3,})$/.exec(t);
    return m && c.sigle.has(m[1]!) ? `${m[1]} ${m[2]}` : parola;
  });
}
