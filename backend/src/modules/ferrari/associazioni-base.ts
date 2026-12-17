// Sigle ↔ componenti: logica pura (niente database). Una sigla della scheda e' «del componente» se compare, come parola intera,
// nelle note degli articoli di quel componente in abbastanza commesse. Il programma propone; approva una persona.
import { collapse } from './text.js';

export const SOGLIA_MIN_COMMESSE = 2;     // la sigla deve comparire nelle note di almeno due commesse; nessuna percentuale minima

/** Chiave speciale della mappa delle sigle: valgono per qualsiasi modello (tutte le sigle viste nelle schede e nelle regole). */
export const TUTTI_MODELLI = '*';

export interface NotaComponente { modello: string; componente: string; testo: string; n: number }   // n = commesse con questo testo
export interface Proposta { modello: string; componente: string; sigla: string; n_note: number; n_totale: number }

const parole = (t: string): string => ` ${collapse(t).replace(/[^A-Z0-9]+/g, ' ').trim()} `;

/** Modello del catalogo («F171VS») e modello della scheda («F171») si considerano lo stesso se uno inizia con l'altro. */
export const stessoModello = (a: string, b: string): boolean => {
  const x = a.toUpperCase(), y = b.toUpperCase();
  return !!x && !!y && (x.startsWith(y) || y.startsWith(x));
};

/** Per ogni componente e ogni sigla delle schede di quel modello: in quante commesse la sigla compare nelle note. */
export function proponi(note: readonly NotaComponente[], sigle: ReadonlyMap<string, ReadonlySet<string>>): Proposta[] {
  const perComp = new Map<string, { modello: string; componente: string; testi: { p: string; n: number }[]; tot: number }>();
  for (const x of note) {
    const k = `${x.modello}|${collapse(x.componente)}`;
    const e = perComp.get(k) ?? { modello: x.modello, componente: x.componente, testi: [], tot: 0 };
    e.testi.push({ p: parole(x.testo), n: x.n }); e.tot += x.n;
    perComp.set(k, e);
  }
  const out: Proposta[] = [];
  for (const e of perComp.values()) {
    const candidate = new Set<string>();
    for (const [m, s] of sigle) if (m === TUTTI_MODELLI || stessoModello(m, e.modello)) for (const x of s) candidate.add(x);
    // Una sigla di una sola parola e' nel testo se e' una delle sue parole: si scorrono le parole di ogni testo una volta sola
    // (invece di cercare ogni sigla in ogni testo). Le sigle di piu' parole («AB-C») si cercano come sequenza, come prima.
    const singole = new Map<string, string[]>();
    const multiple: { p: string; sigla: string }[] = [];
    for (const sigla of candidate) {
      const p = parole(sigla);
      const w = p.trim();
      if (w === '') continue;
      if (!w.includes(' ')) singole.set(w, [...(singole.get(w) ?? []), sigla]);
      else multiple.push({ p, sigla });
    }
    const conti = new Map<string, number>();
    for (const t of e.testi) {
      for (const w of new Set(t.p.split(' '))) {
        for (const sigla of singole.get(w) ?? []) conti.set(sigla, (conti.get(sigla) ?? 0) + t.n);
      }
      for (const m of multiple) if (t.p.includes(m.p)) conti.set(m.sigla, (conti.get(m.sigla) ?? 0) + t.n);
    }
    for (const [sigla, n] of conti) {
      if (n >= SOGLIA_MIN_COMMESSE) out.push({ modello: e.modello, componente: e.componente, sigla: sigla.toUpperCase(), n_note: n, n_totale: e.tot });
    }
  }
  return out.sort((a, b) => a.modello.localeCompare(b.modello) || a.componente.localeCompare(b.componente) || b.n_note - a.n_note || a.sigla.localeCompare(b.sigla));
}

export interface Associazione { modello: string; sigla: string; componente: string }

/** Componenti a cui si applica una regola senza componenti scritti: quelli associati (approvati) a una delle sue sigle, per il modello della scheda. */
export function componentiAssociati(sigleRegola: readonly string[], modelloScheda: string | null, associazioni: readonly Associazione[]): string[] {
  const s = new Set(sigleRegola.map(collapse));
  const out = new Map<string, string>();
  for (const a of associazioni) {
    if (!s.has(collapse(a.sigla))) continue;
    if (modelloScheda && !stessoModello(a.modello, modelloScheda)) continue;
    out.set(collapse(a.componente), a.componente);
  }
  return [...out.values()];
}
