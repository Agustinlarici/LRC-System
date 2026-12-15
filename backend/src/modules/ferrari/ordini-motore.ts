// Ordini produzione, parte pura (nessun database): applica le regole alla scheda e alla nota ordine e le confronta.
// Una regola ha una parte «scheda» (cosa leggere sotto le sigle) e una parte «nota» (sequenza di parole nella descrizione dell'ordine);
// il risultato e' una lista di valori per componente, ognuno con l'origine: scheda+nota, solo scheda, solo nota, non coincide.

import { z } from 'zod';
import { classeValore, testoLibero } from './matrice.js';
import { PassoSequenzaSchema, trovaSequenza, trovaTutte, type Gruppi } from './sequenza.js';
import { collapse } from './text.js';
import { componentiAssociati, type Associazione } from './associazioni-base.js';
import type { Opzione } from './types.js';

export const SchedaRegolaSchema = z.object({
  sigle: z.array(z.string().trim().min(1).max(30)).min(1).max(20),
  // valore = il valore e il testo libero; descrizione; presenza = solo «Sì» se c'e'; colori = i colori del gruppo trovati nel testo, e se non ce n'e'
  // nessuno il testo cosi' com'e' (cosi' qualcosa c'e' sempre)
  leggi: z.enum(['valore', 'descrizione', 'presenza', 'colori']),
  gruppo: z.string().trim().min(1).max(40).optional(),    // gruppo di «Colori e varianti» per leggi = colori (default COLORI)
  finestra: z.number().int().min(1).max(2000).nullable().optional(),   // leggi = colori: cerca il colore solo nei primi N caratteri dopo la sigla (vuoto = tutta la riga)
});
export const NotaRegolaSchema = z.object({
  passi: z.array(PassoSequenzaSchema).min(1).max(3),
  tutti: z.boolean().default(false),                      // true = tutti i valori trovati (es. i colori di una livrea); solo con 1 passo
});
export const RegolaSchema = z.object({
  nome: z.string().trim().min(1).max(120),
  attiva: z.boolean().default(true),
  modello: z.string().trim().min(1).max(30).default('*'),
  etichetta: z.string().trim().min(1).max(60),
  componenti: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  scheda: SchedaRegolaSchema.nullable().default(null),
  nota: NotaRegolaSchema.nullable().default(null),
  se_no: z.string().trim().max(120).nullable().default(null),
}).refine(r => r.scheda || r.nota, { message: 'La regola deve leggere almeno la scheda o la nota' })
  .refine(r => !r.nota?.tutti || r.nota.passi.length === 1, { message: '«Tutti i valori» vale solo con un passo' });
export type RegolaInput = z.infer<typeof RegolaSchema>;
export type Regola = RegolaInput & { id: number };

export type Origine = 'scheda+nota' | 'solo scheda' | 'solo nota' | 'non coincide' | 'default';
/** `ia`: dove la IA legge la scheda in modo diverso dalla VM per le sigle della regola (gia' calcolato dall'analisi, non si chiede altro alla IA). */
export interface VoceComponente { etichetta: string; scheda: string[]; nota: string[]; origine: Origine; regola: number; ia?: string[] }
export interface RisultatoComponente { componente: string; codici: string[]; voci: VoceComponente[] }

const unici = (v: string[]): string[] => [...new Set(v.map(collapse).filter(Boolean))];

/** Cosa dice la scheda per una regola: i valori sotto le sigle (la parte libera vale come testo del valore). */
export function leggiScheda(r: Pick<Regola, 'scheda'>, opzioni: readonly Opzione[], gruppi: Gruppi = new Map()): string[] {
  if (!r.scheda) return [];
  const sigle = new Set(r.scheda.sigle.map(collapse));
  const out: string[] = [];
  for (const o of opzioni) {
    if (!sigle.has(collapse(o.codice))) continue;
    const cl = classeValore(o.valore);
    if (r.scheda.leggi === 'presenza') { if (cl !== 'VUOTO') out.push('SI'); continue; }
    if (r.scheda.leggi === 'descrizione') { if (o.descrizione.trim()) out.push(o.descrizione); continue; }
    const pezzi: string[] = [];
    if (cl === 'TESTO' || cl === 'NUMERO') pezzi.push(o.valore);
    const libero = testoLibero(o).trim();
    if (libero) pezzi.push(libero);
    if (r.scheda.leggi === 'colori') {
      // il colore si cerca in tutta la riga della sigla (descrizione, valore, nota e testo libero), non solo dove la cella lo mostra;
      // con «finestra» solo nei primi N caratteri dopo la sigla
      const riga = [o.descrizione, o.valore, o.nota, libero].map(x => x.trim()).filter(Boolean).join(' ');
      const testo = r.scheda.finestra ? riga.slice(0, r.scheda.finestra) : riga;
      const trovati = testo ? trovaTutte(testo, { cerca: [`@${r.scheda.gruppo ?? 'COLORI'}`], finestra: null }, gruppi) : [];
      // i colori trovati; se nessuno, quello che c'e' (valore e testo): una scheda con la sigla ma senza colore riconosciuto non resta vuota
      out.push(...(trovati.length > 0 ? trovati.map(c => c.valore ?? c.testo) : pezzi.length > 0 ? pezzi : o.nota.trim() ? [o.nota.trim()] : []));
      continue;
    }
    out.push(...pezzi);
  }
  return unici(out);
}

/** Cosa dice la nota (descrizioni degli articoli del componente): valore unico del gruppo se c'e', altrimenti la parola trovata dell'ultimo passo. */
export function leggiNota(r: Pick<Regola, 'nota'>, testi: readonly string[], gruppi: Gruppi): string[] {
  if (!r.nota) return [];
  const out: string[] = [];
  for (const t of testi) {
    if (r.nota.tutti) { for (const c of trovaTutte(t, r.nota.passi[0]!, gruppi)) out.push(c.valore ?? c.testo); continue; }
    const c = trovaSequenza(t, r.nota.passi, gruppi);
    if (c) { const u = c[c.length - 1]!; out.push(u.valore ?? u.testo); }
  }
  return unici(out);
}

/** Un valore della scheda scritto in modo diverso («ROSSO CORSA») diventa il valore unico del gruppo che la regola usa nella nota («ROSSO»): cosi' si confrontano. */
function normalizzaScheda(valori: string[], r: Pick<Regola, 'nota'>, gruppi: Gruppi): string[] {
  const usati = (r.nota?.passi ?? []).flatMap(p => p.cerca).filter(x => x.startsWith('@')).map(x => gruppi.get(collapse(x.slice(1))));
  return unici(valori.map(v => {
    const k = collapse(v);
    for (const g of usati) { const u = g?.get(k); if (u) return u; }
    return v;
  }));
}

function confronta(scheda: string[], nota: string[], soloPresenza = false): Origine {
  if (scheda.length && nota.length) {
    if (soloPresenza) return 'scheda+nota';   // «Solo se c'è»: la sigla e' nella scheda e la nota la nomina: basta, non si confrontano i testi
    const a = [...scheda].sort().join('|'), b = [...nota].sort().join('|');
    return a === b ? 'scheda+nota' : 'non coincide';
  }
  return scheda.length ? 'solo scheda' : 'solo nota';
}

export interface ArticoloOrdine { codice: string; testo: string }
export interface ComponenteCatalogo { modello: string; codice: string; nome: string }

/**
 * Applica le regole attive. `articoli`: righe d'ordine della commessa (codice articolo + testo); si abbinano al catalogo per codice.
 * Una regola va in ogni componente che nomina (confronto senza maiuscole); i componenti senza regole non compaiono.
 * Se la regola non trova niente e ha «se non lo trova», il valore e' quello (origine «default»).
 */
export function applicaRegole(
  regole: readonly Regola[], opzioni: readonly Opzione[], articoli: readonly ArticoloOrdine[],
  catalogo: readonly ComponenteCatalogo[], modelloScheda: string | null, gruppi: Gruppi,
  ia: ReadonlyMap<string, readonly string[]> = new Map(),
  associazioni: readonly Associazione[] = [],
): RisultatoComponente[] {
  const perCodice = new Map<string, ComponenteCatalogo>();
  const mod = (modelloScheda ?? '').toUpperCase();
  const vicino = (x: string) => !!mod && (x.startsWith(mod) || mod.startsWith(x));
  for (const c of catalogo) {
    const vecchio = perCodice.get(c.codice);
    if (!vecchio || (!vicino(vecchio.modello) && vicino(c.modello))) perCodice.set(c.codice, c);
  }
  const perComp = new Map<string, { nome: string; codici: Set<string>; testi: string[] }>();
  for (const a of articoli) {
    const c = perCodice.get(a.codice.trim().toUpperCase());
    if (!c) continue;
    const k = collapse(c.nome);
    const e = perComp.get(k) ?? { nome: c.nome, codici: new Set<string>(), testi: [] };
    e.codici.add(c.codice); e.testi.push(a.testo);
    perComp.set(k, e);
  }
  const risultato = new Map<string, RisultatoComponente>();
  for (const r of regole) {
    if (!r.attiva) continue;
    const rm = r.modello.toUpperCase();
    if (rm !== '*' && mod && !(mod.startsWith(rm) || rm.startsWith(mod))) continue;
    const scheda = normalizzaScheda(leggiScheda(r, opzioni, gruppi), r, gruppi);
    const datiIa = (r.scheda?.sigle ?? []).flatMap(x => ia.get(collapse(x)) ?? []);
    // senza componenti scritti la regola va dove le sue sigle sono associate (approvate) per questo modello
    const nomiComp = r.componenti.length > 0 ? r.componenti : componentiAssociati(r.scheda?.sigle ?? [], modelloScheda, associazioni);
    for (const nomeComp of nomiComp) {
      const k = collapse(nomeComp);
      const e = perComp.get(k);
      if (!e && !scheda.length) continue;        // il componente non e' ne' negli ordini ne' nella scheda
      const nota = e ? leggiNota(r, e.testi, gruppi) : [];
      let origine = confronta(scheda, nota, r.scheda?.leggi === 'presenza');
      if (!scheda.length && !nota.length) {
        if (r.se_no == null) continue;
        origine = 'default';
      }
      const rc = risultato.get(k) ?? { componente: e?.nome ?? nomeComp, codici: e ? [...e.codici] : [], voci: [] };
      rc.voci.push({ etichetta: r.etichetta, scheda, nota: origine === 'default' ? [collapse(r.se_no!)] : nota, origine, regola: r.id, ...(datiIa.length ? { ia: datiIa } : {}) });
      risultato.set(k, rc);
    }
  }
  return [...risultato.values()].sort((a, b) => a.componente.localeCompare(b.componente));
}

export type StatoCommessa = 'solo_scheda' | 'ordini_arrivati' | 'ok' | 'attenzione';

/** Riassunto per la tabella delle commesse: senza ordini «solo scheda»; con ordini «attenzione» (differenze o cose dette solo dalla nota), «ok»
 *  (almeno un valore confermato da scheda e nota, nessun problema) oppure «ordini_arrivati» (nessuna regola ha confrontato niente: non si dice OK). */
export function statoCommessa(nOrdini: number, comp: readonly RisultatoComponente[]): { stato: StatoCommessa; problemi: number } {
  if (nOrdini === 0) return { stato: 'solo_scheda', problemi: 0 };
  const problemi = comp.reduce((n, c) => n + c.voci.filter(v => v.origine === 'non coincide' || v.origine === 'solo nota').length, 0);
  const confermati = comp.some(c => c.voci.some(v => v.origine === 'scheda+nota'));
  return { stato: problemi ? 'attenzione' : confermati ? 'ok' : 'ordini_arrivati', problemi };
}
