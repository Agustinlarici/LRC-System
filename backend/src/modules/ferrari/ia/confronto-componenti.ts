// Lettura IA ↔ regole, per componente. Funzione pura.
// La IA legge la scheda «sciolta», senza le regole, e dice cosa ha capito di ogni componente; le regole leggono in modo rigido.
// Dove non coincidono c'e' una scheda scritta in modo strano o una regola che manca: e' quello che si vuole intercettare.
// La IA propone, il codice verifica: un valore senza evidenza (citazione che non e' nella scheda) non conta.

import { collapse, phraseRegex } from '../text.js';
import type { ComponenteIa } from './contratto.js';

export type EsitoIa = 'concorda' | 'diverso' | 'solo_ia' | 'solo_regole' | 'senza_evidenza';

export interface RigaIa {
  componente: string;
  regole: string[];          // cosa leggono le regole
  ia: string[];              // cosa dice la IA (solo i valori con evidenza)
  esito: EsitoIa;
  nota: string;
}

const NOTA: Record<EsitoIa, string> = {
  concorda: 'La IA e le regole dicono la stessa cosa',
  diverso: 'La IA e le regole dicono cose diverse: scheda scritta in modo strano, o un valore che manca nei Valori',
  solo_ia: 'La IA ha capito qualcosa che nessuna regola legge: manca una regola, o la scheda è scritta in modo strano',
  solo_regole: 'Le regole leggono un valore che la IA non nomina',
  senza_evidenza: 'La citazione della IA non è nella scheda: valore scartato',
};

/** Una parola intera di `a` dentro `b` o viceversa («NERO OPACO» e «nero opaco satinato» coincidono). */
function coincidono(a: string, b: string): boolean {
  const x = collapse(a), y = collapse(b);
  if (!x || !y) return false;
  return phraseRegex(x, '').test(y) || phraseRegex(y, '').test(x);
}

/**
 * `regole`: componente → valori letti dalle regole. `testoScheda`: tutto il testo della scheda (per verificare le citazioni).
 * Una riga per componente nominato da almeno una delle due parti.
 */
export function confrontaConIa(regole: Readonly<Record<string, readonly string[]>>, ia: readonly ComponenteIa[], testoScheda: string): RigaIa[] {
  const testo = collapse(testoScheda);
  const per = new Map<string, { nome: string; regole: string[]; ia: string[]; scartati: string[] }>();
  const voce = (nome: string) => {
    const k = collapse(nome);
    return per.get(k) ?? per.set(k, { nome: nome.trim(), regole: [], ia: [], scartati: [] }).get(k)!;
  };
  for (const [comp, valori] of Object.entries(regole)) voce(comp).regole.push(...valori);
  for (const c of ia) {
    const v = voce(c.componente);
    const citazione = collapse(c.evidenza.citazione);
    if (citazione && testo.includes(citazione)) v.ia.push(c.valore.trim()); else v.scartati.push(c.valore.trim());
  }
  const righe: RigaIa[] = [];
  for (const v of per.values()) {
    const uniche = (l: string[]) => [...new Map(l.map(x => [collapse(x), x])).values()];
    const r = uniche(v.regole), i = uniche(v.ia);
    let esito: EsitoIa;
    if (r.length > 0 && i.length > 0) {
      const tutte = r.every(x => i.some(y => coincidono(x, y))) && i.every(y => r.some(x => coincidono(x, y)));
      esito = tutte ? 'concorda' : 'diverso';
    } else if (i.length > 0) esito = 'solo_ia';
    else if (r.length > 0) esito = 'solo_regole';
    else esito = 'senza_evidenza';
    const scartati = esito !== 'senza_evidenza' && v.scartati.length > 0 ? ` (${v.scartati.length} ${v.scartati.length === 1 ? 'valore scartato' : 'valori scartati'} senza evidenza)` : '';
    righe.push({ componente: v.nome, regole: r, ia: esito === 'senza_evidenza' ? v.scartati : i, esito, nota: NOTA[esito] + scartati });
  }
  const GRAVITA: Record<EsitoIa, number> = { diverso: 0, solo_ia: 1, solo_regole: 2, senza_evidenza: 3, concorda: 4 };
  return righe.sort((a, b) => GRAVITA[a.esito] - GRAVITA[b.esito] || a.componente.localeCompare(b.componente));
}

export function riepilogoIa(righe: readonly RigaIa[]): Record<EsitoIa, number> {
  const r: Record<EsitoIa, number> = { concorda: 0, diverso: 0, solo_ia: 0, solo_regole: 0, senza_evidenza: 0 };
  for (const x of righe) r[x.esito]++;
  return r;
}
