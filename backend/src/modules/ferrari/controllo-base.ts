// Controllo scheda ↔ ordine, parte pura (nessun database): le STESSE regole leggono la scheda («atteso») e la descrizione
// aggiuntiva degli ordini («dichiarato»), poi si confronta il risultato regola per regola e componente per componente.
//
// Si confrontano solo le regole che LEGGONO UN TESTO (hanno una condizione «sequenza»): una regola come «se la scheda ha AS06»
// ha senso solo sulla scheda, e in una descrizione libera darebbe sempre «manca». Un flag esplicito «vale per scheda/ordine»
// arrivera' con una migrazione; per ora questa e' la regola, ed e' scritta qui.

import { applicaRegole, type Fatti, type RegolaComp, type VoceComp, type VoceSeq } from './regole-comp-base.js';
import { trovaSequenza, type Gruppi } from './sequenza.js';
import { collapse, norm } from './text.js';

export type Celle = Record<string, VoceComp[]>;
export type EsitoControllo = 'ok' | 'diverso' | 'non_letto' | 'manca' | 'in_piu';

export interface RigaControllo {
  regola: { id: number; nome: string };
  componente: string;
  atteso: string[];          // cosa dice la scheda
  dichiarato: string[];      // cosa dice l'ordine
  esito: EsitoControllo;
  nota?: string;             // solo per «non_letto»: dove si nomina la sigla ma non si legge il valore
}

/** Le regole la cui PRIMA parola (di solito la sigla) compare nel testo, anche se poi il valore non si legge. */
export interface Ancore { scheda: ReadonlySet<number>; ordine: ReadonlySet<number> }

// Una regola legge un testo se ha una sequenza nelle condizioni («allora») o in un'eccezione («altrimenti»: la prima parola non c'e').
export const regolaConfrontabile = (r: RegolaComp): boolean => [...r.condizioni, ...r.eccezioni].some(c => c.tipo === 'sequenza');

// Una sigla di 4 caratteri con almeno una lettera (un numero come «2026» non e' una sigla).
const SIGLA_NEL_TESTO = /(?<![A-Z0-9])(?=[A-Z0-9]*[A-Z])[A-Z0-9]{4}(?![A-Z0-9])/g;

/**
 * I «fatti» di una descrizione libera, nella stessa forma di quelli di una scheda, cosi' le stesse regole la leggono.
 * `sigleNote`: le sigle vere del modello; se c'e', solo quelle contano come sigle trovate nel testo.
 * Il testo vale come testo di ogni sigla trovata e come testo «generale»: una regola con «sequenza» legata a una sigla funziona anche qui.
 */
export function fattiDaTesto(modello: string, testo: string, sigleNote?: ReadonlySet<string>, gruppi: Gruppi = new Map()): Fatti {
  const n = norm(testo);
  const piatto = collapse(testo);
  const sigle = new Set<string>();
  for (const m of n.matchAll(SIGLA_NEL_TESTO)) if (!sigleNote || sigleNote.has(m[0])) sigle.add(m[0]);
  // Una descrizione non ha righe con celle: si legge solo come testo, con le distanze.
  const sequenze = new Map<string, VoceSeq>([['', { codice: '', celle: [], testo: piatto }]]);
  for (const s of sigle) sequenze.set(s, { codice: s, celle: [], testo: piatto });
  return { modello: modello.toUpperCase(), sigle, valori: new Map(), testi: new Map([['', n]]), sequenze, voci: new Map(), dettagli: {}, gruppi };
}

/** I fatti di ogni descrizione non vuota. */
export function fattiDescrizioni(modello: string, testi: readonly string[], sigleNote?: ReadonlySet<string>, gruppi?: Gruppi): Fatti[] {
  return testi.filter(t => t.trim()).map(t => fattiDaTesto(modello, t, sigleNote, gruppi));
}

/** Gli id delle regole che leggono testo la cui prima parola compare in almeno uno di questi fatti. */
export function ancoreTrovate(regole: readonly RegolaComp[], fatti: readonly Fatti[]): Set<number> {
  const out = new Set<number>();
  for (const r of regole.filter(regolaConfrontabile)) {
    for (const c of r.condizioni) {
      if (c.tipo !== 'sequenza') continue;
      const primo = c.passi.slice(0, 1);
      for (const f of fatti) {
        const dove = c.sigla?.trim() ? [f.sequenze.get(norm(c.sigla).trim())?.testo ?? ''] : [...f.sequenze.values()].map(v => v.testo);
        if (dove.some(t => trovaSequenza(t, primo, f.gruppi))) out.add(r.id);
      }
    }
  }
  return out;
}

/** Applica le regole che leggono testo a ogni descrizione e unisce i risultati (lo stesso valore da due ordini si conta una volta). */
export function leggiDescrizioni(regole: readonly RegolaComp[], modello: string, testi: readonly string[], sigleNote?: ReadonlySet<string>, gruppi?: Gruppi): Celle {
  const vive = regole.filter(regolaConfrontabile);
  const out: Celle = {};
  for (const f of fattiDescrizioni(modello, testi, sigleNote, gruppi)) {
    for (const [comp, voci] of Object.entries(applicaRegole(vive, f).celle)) {
      const lista = (out[comp] ??= []);
      for (const v of voci) {
        const gia = lista.find(x => collapse(x.testo) === collapse(v.testo));
        if (!gia) lista.push({ ...v, regole: [...v.regole] });
        else for (const r of v.regole) if (!gia.regole.some(y => y.id === r.id)) gia.regole.push(r);
      }
    }
  }
  return out;
}

const GRAVITA: Record<EsitoControllo, number> = { diverso: 0, non_letto: 1, manca: 2, in_piu: 3, ok: 4 };

/**
 * Confronta atteso e dichiarato per ogni (regola, componente) che ha prodotto qualcosa da almeno una parte.
 * Con `ancore`: se una parte NOMINA la sigla ma il valore non si legge (colore fuori dai Valori, testo strano), non e' «manca» ne' «in piu'»:
 * e' «non letto», perche' non si sa cosa c'e'. Va guardato da una persona, non da un confronto.
 */
export function confronta(regole: readonly RegolaComp[], atteso: Celle, dichiarato: Celle, ancore?: Ancore): RigaControllo[] {
  const ammesse = new Set(regole.filter(regolaConfrontabile).map(r => r.id));
  const mappa = new Map<string, { regola: { id: number; nome: string }; componente: string; a: Map<string, string>; d: Map<string, string> }>();
  const raccogli = (celle: Celle, lato: 'a' | 'd') => {
    for (const [componente, voci] of Object.entries(celle)) {
      for (const v of voci) {
        for (const r of v.regole) {
          if (!ammesse.has(r.id)) continue;
          const k = `${r.id}\u0000${componente}`;
          const e = mappa.get(k) ?? mappa.set(k, { regola: r, componente, a: new Map(), d: new Map() }).get(k)!;
          e[lato].set(collapse(v.testo), v.testo);
        }
      }
    }
  };
  raccogli(atteso, 'a');
  raccogli(dichiarato, 'd');
  const nonLetto = (lato: string, nome: string) => `${lato} nomina la sigla ma non si legge il valore (${nome})`;
  const righe = [...mappa.values()].map((e): RigaControllo => {
    const stessi = e.a.size === e.d.size && [...e.a.keys()].every(k => e.d.has(k));
    const base = { regola: e.regola, componente: e.componente, atteso: [...e.a.values()], dichiarato: [...e.d.values()] };
    if (e.a.size === 0 && ancore?.scheda.has(e.regola.id)) return { ...base, esito: 'non_letto', nota: nonLetto('La scheda', e.regola.nome) };
    if (e.d.size === 0 && ancore?.ordine.has(e.regola.id)) return { ...base, esito: 'non_letto', nota: nonLetto('L\'ordine', e.regola.nome) };
    return { ...base, esito: e.a.size === 0 ? 'in_piu' : e.d.size === 0 ? 'manca' : stessi ? 'ok' : 'diverso' };
  });
  // Nessuna delle due parti legge un valore ma una nomina la sigla: nessuna riga sopra, eppure non e' «tutto a posto».
  if (ancore) {
    for (const r of regole.filter(regolaConfrontabile)) {
      const lati = [ancore.scheda.has(r.id) && 'La scheda', ancore.ordine.has(r.id) && 'L\'ordine'].filter((x): x is string => !!x);
      if (lati.length === 0) continue;
      for (const comp of new Set(r.azioni.filter(a => a.valore.tipo === 'cattura').map(a => a.componente.trim()))) {
        if (mappa.has(`${r.id}\u0000${comp}`)) continue;
        righe.push({ regola: { id: r.id, nome: r.nome }, componente: comp, atteso: [], dichiarato: [], esito: 'non_letto', nota: nonLetto(lati.join(' e '), r.nome) });
      }
    }
  }
  return righe.sort((x, y) => GRAVITA[x.esito] - GRAVITA[y.esito] || x.componente.localeCompare(y.componente) || x.regola.id - y.regola.id);
}

export function riepilogo(righe: readonly RigaControllo[]): Record<EsitoControllo, number> {
  const r: Record<EsitoControllo, number> = { ok: 0, diverso: 0, non_letto: 0, manca: 0, in_piu: 0 };
  for (const x of righe) r[x.esito]++;
  return r;
}
