// Ordini produzione, parte pura (nessun database): applica le regole alla scheda e alla nota ordine e le confronta.
// Una regola ha una parte «scheda» (cosa leggere sotto le sigle) e una parte «nota» (sequenza di parole nella descrizione dell'ordine);
// il risultato e' una lista di valori per componente, ognuno con l'origine: scheda+nota, piu' info in scheda, solo scheda, solo nota, non coincide.

import { createHash } from 'node:crypto';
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
  // leggi = colori: se la sigla vale solo «SI» (es. FCWX ... SI) il colore sta in un'altra sigla che vale per tutte (es. CECM: carbonio speciale);
  // si prende dalla prima di queste che c'e' nella scheda e ha un colore. Se la sigla ha un colore suo, vale quello.
  colore_da: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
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

export type Origine = 'scheda+nota' | 'piu info scheda' | 'solo scheda' | 'manca in nota' | 'solo nota' | 'non coincide' | 'default';
/** `ia`: dove la IA legge la scheda in modo diverso dalla VM per le sigle della regola (gia' calcolato dall'analisi, non si chiede altro alla IA). */
/** Una persona ha scelto quale dei due vale (scheda o nota) per questa differenza. Non cambia scheda, nota ne' origine: lo usano solo lo stato della commessa e la pagina. */
export interface DecisioneVoce { id: number; scelta: 'scheda' | 'nota'; da: string; at: string }
export interface VoceComponente { etichetta: string; scheda: string[]; nota: string[]; origine: Origine; regola: number; ia?: string[]; decisione?: DecisioneVoce }
/** Le differenze su cui si puo' decidere: la nota dice qualcosa che la scheda non dice, o dice altro, o la scheda dice di piu'. */
export const DECIDIBILI: readonly Origine[] = ['non coincide', 'solo nota', 'manca in nota', 'piu info scheda'];

/** Impronta dei due valori di una differenza (indipendente dall'ordine): se cambiano, la decisione presa non vale piu'. */
export function firmaVoce(scheda: readonly string[], nota: readonly string[]): string {
  const k = (v: readonly string[]) => [...v].map(collapse).sort().join('|');
  return createHash('sha1').update(`${k(scheda)}#${k(nota)}`).digest('hex');
}

export interface DecisioneSalvata extends DecisioneVoce { componente: string; etichetta: string; firma: string }

/** Aggiunge `decisione` alle voci la cui differenza (componente + etichetta + impronta) ha una decisione. Le altre non si toccano. */
export function applicaDecisioni(comp: readonly RisultatoComponente[], decisioni: readonly DecisioneSalvata[]): RisultatoComponente[] {
  if (decisioni.length === 0) return [...comp];
  const per = new Map(decisioni.map(d => [`${d.componente}|${d.etichetta}|${d.firma}`, d]));
  return comp.map(c => ({
    ...c,
    voci: c.voci.map(v => {
      if (!DECIDIBILI.includes(v.origine)) return v;
      const d = per.get(`${collapse(c.componente)}|${collapse(v.etichetta)}|${firmaVoce(v.scheda, v.nota)}`);
      return d ? { ...v, decisione: { id: d.id, scelta: d.scelta, da: d.da, at: d.at } } : v;
    }),
  }));
}

export interface RisultatoComponente { componente: string; codici: string[]; voci: VoceComponente[] }

const unici = (v: string[]): string[] => [...new Set(v.map(collapse).filter(Boolean))];

/** I colori che dice una riga della scheda (cercati in tutta la riga: descrizione, valore, nota e testo libero; con «finestra» solo nei primi N caratteri);
 *  se nessuno e' riconosciuto, quello che c'e' (valore e testo): una sigla con un testo ma senza colore riconosciuto non resta vuota. */
function coloriDi(o: Opzione, scheda: NonNullable<Regola['scheda']>, gruppi: Gruppi): string[] {
  const cl = classeValore(o.valore);
  const pezzi: string[] = [];
  if (cl === 'TESTO' || cl === 'NUMERO') pezzi.push(o.valore);
  const libero = testoLibero(o).trim();
  if (libero) pezzi.push(libero);
  const riga = [o.descrizione, o.valore, o.nota, libero].map(x => x.trim()).filter(Boolean).join(' ');
  const testo = scheda.finestra ? riga.slice(0, scheda.finestra) : riga;
  const trovati = testo ? trovaTutte(testo, { cerca: [`@${scheda.gruppo ?? 'COLORI'}`], finestra: null }, gruppi) : [];
  return trovati.length > 0 ? trovati.map(c => c.valore ?? c.testo) : pezzi.length > 0 ? pezzi : o.nota.trim() ? [o.nota.trim()] : [];
}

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
      const propri = coloriDi(o, r.scheda, gruppi);
      if (propri.length > 0) { out.push(...propri); continue; }
      // la sigla vale solo «SI» (o «EXTRACAMPIONARIO - NOT STANDARD»): il colore puo' stare nella sigla che vale per tutte (es. CECM per i carboni speciali)
      if (cl === 'SI' || cl === 'EXTRA') {
        const da = (r.scheda.colore_da ?? []).map(collapse);
        const altro = da.map(cod => opzioni.filter(x => collapse(x.codice) === cod).flatMap(x => coloriDi(x, r.scheda!, gruppi))).find(v => v.length > 0);
        out.push(...(altro ?? ['SI']));
      }
      continue;
    }
    // una sigla con valore «SI» o «EXTRACAMPIONARIO - NOT STANDARD» e nient'altro (es. HBSA ... SI) c'e': non resta vuota, vale «SI»
    out.push(...(pezzi.length === 0 && (cl === 'SI' || cl === 'EXTRA') ? ['SI'] : pezzi));
  }
  return unici(out);
}

/** Negli ordini la sigla puo' essere attaccata alla parola dopo («LI05GIALLO»): si stacca, solo per le sigle della regola che finiscono
 *  con una cifra e se seguono almeno tre lettere (cosi' «AS06» non si trova dentro «AS060» e le sigle di sole lettere non si toccano). */
function staccaSigle(testo: string, r: { scheda?: Regola['scheda']; nota: NonNullable<Regola['nota']> }): string {
  const sigle = [...(r.scheda?.sigle ?? []), ...r.nota.passi.flatMap(p => p.cerca)].map(collapse).filter(x => /^[A-Z]+[0-9]+$/.test(x));
  return sigle.length ? collapse(testo).replace(new RegExp(`(?<![A-Z0-9])(${sigle.join('|')})(?=[A-Z]{3})`, 'g'), '$1 ') : testo;
}

/** Cosa dice la nota (descrizioni degli articoli del componente): valore unico del gruppo se c'e', altrimenti la parola trovata dell'ultimo passo. */
export function leggiNota(r: Pick<Regola, 'nota'> & Partial<Pick<Regola, 'scheda'>>, testi: readonly string[], gruppi: Gruppi): string[] {
  if (!r.nota) return [];
  const out: string[] = [];
  for (const grezzo of testi) {
    const t = staccaSigle(grezzo, { scheda: r.scheda, nota: r.nota });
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

function confronta(scheda: string[], nota: string[], soloPresenza = false, sigle: readonly string[] = []): Origine {
  if (scheda.length && nota.length) {
    if (soloPresenza) return 'scheda+nota';   // «Solo se c'è»: la sigla e' nella scheda e la nota la nomina: basta, non si confrontano i testi
    const a = [...scheda].sort().join('|'), b = [...nota].sort().join('|');
    if (a === b) return 'scheda+nota';
    const dellaSigla = new Set(sigle.map(collapse));
    // la scheda dice solo «SI» (la sigla c'e') e la nota nomina la sigla: coincidono
    if (scheda.length === 1 && scheda[0] === 'SI' && nota.every(n => dellaSigla.has(n))) return 'scheda+nota';
    // La sigla e' la stessa ma la scheda dice di piu' (es. il colore): la nota nomina solo la sigla, o parole che la scheda ha gia'. Non e' una differenza.
    const paroleScheda = new Set(scheda.flatMap(x => x.split(' ')));
    if (nota.every(n => dellaSigla.has(n) || n.split(' ').every(w => paroleScheda.has(w)))) return 'piu info scheda';
    return 'non coincide';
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
  const gruppoVoce = new Map<VoceComponente, string>();   // voci della stessa etichetta e della stessa lettura di scheda: varianti dello stesso valore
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
      let origine = confronta(scheda, nota, r.scheda?.leggi === 'presenza', r.scheda?.sigle ?? []);
      // la nota del componente c'e' e la regola la sa leggere, ma non dice niente di quello che dice la scheda: da controllare
      if (origine === 'solo scheda' && e && r.nota) origine = 'manca in nota';
      if (!scheda.length && !nota.length) {
        if (r.se_no == null) continue;
        origine = 'default';
      }
      const rc = risultato.get(k) ?? { componente: e?.nome ?? nomeComp, codici: e ? [...e.codici] : [], voci: [] };
      const voce: VoceComponente = { etichetta: r.etichetta, scheda, nota: origine === 'default' ? [collapse(r.se_no!)] : nota, origine, regola: r.id, ...(datiIa.length ? { ia: datiIa } : {}) };
      rc.voci.push(voce);
      if (r.scheda) gruppoVoce.set(voce, [collapse(r.etichetta), [...r.scheda.sigle.map(collapse)].sort().join(','), r.scheda.leggi, r.scheda.gruppo ?? '', r.scheda.finestra ?? ''].join('|'));
      risultato.set(k, rc);
    }
  }
  for (const rc of risultato.values()) rc.voci = unisciVarianti(rc.voci, gruppoVoce);
  return [...risultato.values()].sort((a, b) => a.componente.localeCompare(b.componente));
}

const PRIORITA: Record<Origine, number> = { 'non coincide': 5, 'solo nota': 4, 'piu info scheda': 3, 'manca in nota': 2.5, 'solo scheda': 2, default: 1, 'scheda+nota': 0 };

/**
 * Le regole con la stessa etichetta e la stessa lettura di scheda (es. PPE1 «solo», PPE1+CECM, PPE1+CECM+OPACO) sono varianti dello stesso valore:
 * si confrontano come una riga sola. Se una variante coincide con la scheda la riga e' OK; se nessuna trova niente nella nota e' «manca in nota»; «non coincide» solo se la nota dice qualcosa e nessuna variante coincide. La nota della riga e' l'insieme di quello che
 * hanno letto le varianti.
 */
function unisciVarianti(voci: readonly VoceComponente[], gruppoVoce: ReadonlyMap<VoceComponente, string>): VoceComponente[] {
  const gruppi = new Map<string, VoceComponente[]>();
  for (const v of voci) { const g = gruppoVoce.get(v); if (g) gruppi.set(g, [...(gruppi.get(g) ?? []), v]); }
  const fatti = new Set<string>();
  const out: VoceComponente[] = [];
  for (const v of voci) {
    const g = gruppoVoce.get(v);
    const membri = g ? gruppi.get(g)! : [];
    if (!g || membri.length < 2) { out.push(v); continue; }
    if (fatti.has(g)) continue;
    fatti.add(g);
    const buono = membri.find(m => m.origine === 'scheda+nota');
    const base = buono ?? [...membri].sort((a, b) => PRIORITA[b.origine] - PRIORITA[a.origine])[0]!;
    const conNota = membri.filter(m => m.origine !== 'default');   // il valore «se non lo trova» conta solo se nessuna variante ha letto qualcosa
    const note = [...new Set((conNota.length > 0 ? conNota : membri).flatMap(m => m.nota))];
    const schede = [...new Set(membri.flatMap(m => m.scheda))];
    const ia = membri.find(m => m.ia)?.ia;
    out.push({ ...base, scheda: buono ? buono.scheda : schede, nota: note, ...(ia ? { ia } : {}) });
  }
  return out;
}

export type StatoCommessa = 'solo_scheda' | 'ordini_arrivati' | 'ok' | 'attenzione';

/** Riassunto per la tabella delle commesse (una differenza su cui una persona ha deciso non e' piu' un problema e vale come confermata): senza ordini «solo scheda»; con ordini «attenzione» (differenze o cose dette solo dalla nota), «ok»
 *  (almeno un valore confermato da scheda e nota, nessun problema) oppure «ordini_arrivati» (nessuna regola ha confrontato niente: non si dice OK). */
export function statoCommessa(nOrdini: number, comp: readonly RisultatoComponente[]): { stato: StatoCommessa; problemi: number } {
  if (nOrdini === 0) return { stato: 'solo_scheda', problemi: 0 };
  const problemi = comp.reduce((n, c) => n + c.voci.filter(v => (v.origine === 'non coincide' || v.origine === 'solo nota' || v.origine === 'manca in nota') && !v.decisione).length, 0);
  const confermati = comp.some(c => c.voci.some(v => v.origine === 'scheda+nota' || v.origine === 'piu info scheda' || !!v.decisione));   // la sigla c'e' in scheda e in nota
  return { stato: problemi ? 'attenzione' : confermati ? 'ok' : 'ordini_arrivati', problemi };
}
