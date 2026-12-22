// Fatturazione: regole «per fornitore». Puro (senza DB né BC), così si prova senza BC.
// Una marca tra parentesi quadre nella descrizione ([CPC], [ZANASI]) attiva la regola: il fornitore da cui è arrivato
// un componente della distinta base (cercato in BC in sincronizzazione) decide il prezzo.
// La stessa marca puo' anche comparire come passo «[MARCA]» di una regola normale (vedi regole-base.ts): allora la regola per
// fornitore serve solo a collegare marca -> codice fornitore e il prezzo e' quello della regola normale.
import { z } from 'zod';
import { LISTINO_ID, NOME_COMPONENTE, type Listino } from './listino.js';
import { eRegolaColore, NOME_COLORE, type Colore } from './colore.js';
import { calcola, codice, normalizza, type Calcolo, type Gruppi, type Marche, type Regola, type RegolaApplicata } from './regole-base.js';

export const MAX_REGOLE_FORN = 2000;

/** «[cpc]» o «CPC» -> «CPC». */
export const normalizzaMarca = (m: string): string => m.trim().replace(/^\[+|\]+$/g, '').trim().toUpperCase();

export const RegolaFornInputSchema = z.object({
  nome:         z.string().trim().max(120),
  attiva:       z.boolean(),
  marca:        z.string().trim().min(1).max(40).transform(normalizzaMarca).refine(m => m.length > 0 && !/[[\]]/.test(m), 'Marca non valida (es. CPC)'),
  article_code: z.string().trim().min(1).max(60).transform(codice),      // codice di vendita; '*' = tutti
  fornitore:    z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9_-]+$/).transform(f => f.toUpperCase()),
  prezzo:       z.number().min(-1_000_000).max(1_000_000),
});
export type RegolaFornInput = z.infer<typeof RegolaFornInputSchema>;
export type RegolaForn = RegolaFornInput & { id: number };

/** La descrizione contiene «[MARCA]»? */
export const haMarca = (descrizione: string, marca: string): boolean => normalizza(descrizione).includes(`[${marca}]`);

/**
 * Regole per fornitore applicabili a una riga. `fornitori` = fornitori trovati in BC per la riga.
 * - serve la marca nella descrizione e il fornitore tra quelli trovati;
 * - articolo specifico batte '*' (non si sommano due prezzi per lo stesso fornitore);
 * - se i fornitori trovati con un prezzo sono più di uno il caso è ambiguo: nessun prezzo (la riga si controlla a mano);
 * - `marcheUsate` = marche gia' usate come condizione da una regola normale applicata: non si sommano una seconda volta.
 */
export function calcolaForn(descrizione: string, articolo: string, fornitori: string[], regole: RegolaForn[], marcheUsate: readonly string[] = []): RegolaApplicata[] {
  if (fornitori.length === 0) return [];
  const art = codice(articolo);
  const trovati = new Set(fornitori.map(f => f.toUpperCase()));
  const candidate = regole.filter(r => r.attiva && trovati.has(r.fornitore) && !marcheUsate.includes(r.marca) && haMarca(descrizione, r.marca)
    && (r.article_code === '*' || r.article_code === art));
  const scelte = candidate.some(r => r.article_code !== '*') ? candidate.filter(r => r.article_code !== '*') : candidate;
  if (new Set(scelte.map(r => r.fornitore)).size !== 1) return [];
  const e = scelte[0]!;
  return scelte.length === 1
    ? [{ id: -e.id, nome: `${e.nome.trim() || `[${e.marca}]`} ${e.fornitore}`, prezzo: e.prezzo }]
    : [];   // due regole per lo stesso (marca, articolo, fornitore) non esistono (UNIQUE); due marche diverse nella stessa descrizione: ambiguo
}

/** Somma i prezzi delle regole per fornitore a quelli del calcolo base. */
export function unisci(base: Calcolo, extra: RegolaApplicata[]): Calcolo {
  if (extra.length === 0) return base;
  const applicate = [...base.applicate, ...extra];
  return { applicate, totale: Math.round(applicate.reduce((s, a) => s + a.prezzo, 0) * 100) / 100 };
}

export const elencoFornitori = (s: string): string[] => s.split(',').map(x => x.trim()).filter(Boolean);

/** Marche conosciute (regole per fornitore attive) e marche soddisfatte per una riga, dati i fornitori trovati in BC.
 *  Se i fornitori trovati corrispondono a DUE marche diverse e' ambiguo: nessuna condizione-marca si cumple (la riga si controlla a mano). */
export function contestoMarche(fornitori: string[], articolo: string, regole: RegolaForn[]): Marche {
  const attive = regole.filter(r => r.attiva);
  const conosciute = new Set(attive.map(r => r.marca));
  const art = codice(articolo);
  const trovati = new Set(fornitori.map(f => f.toUpperCase()));
  const marche = new Set(attive.filter(r => trovati.has(r.fornitore) && (r.article_code === '*' || r.article_code === art)).map(r => r.marca));
  return { conosciute, soddisfatte: marche.size === 1 ? marche : new Set() };
}

/** In sincronizzazione: questa riga (articolo) ha una regola normale con passo-marca che si applicherebbe se la marca fosse soddisfatta?
 *  Valuta la regola «ottimisticamente» (tutte le marche soddisfatte): serve solo a non interrogare BC per le righe che non ne hanno bisogno. */
export function richiedeFornitori(descrizione: string, articolo: string, regoleArticolo: Regola[], gruppi: Gruppi, regoleForn: RegolaForn[]): boolean {
  const { conosciute } = contestoMarche([], articolo, regoleForn);
  if (conosciute.size === 0) return false;
  return (calcola(descrizione, articolo, regoleArticolo, gruppi, { conosciute, soddisfatte: conosciute }).marcheUsate?.length ?? 0) > 0;
}

/** Prezzo di una riga: regole normali (con passi-marca) + regole per fornitore, senza doppia somma. Unico punto usato da fatturazione e da «Prezzi in prova».
 *  Con un prezzo di listino BC (stato «ok») le regole «Componente» (senza passi, dell'articolo) non si applicano e il prezzo viene dal listino alla data di spedizione.
 *  Con un colore deciso da BC (stato «ok») le regole «Colore» dell'articolo non si applicano e l'importo viene da LSA_COLORINCREM.
 *  Le altre regole con passi e quelle valide per tutti gli articoli ('*') restano. Senza prezzo da BC (assente, scaduto, ambiguo, non letto) valgono le regole. */
export function calcolaRiga(descrizione: string, articolo: string, fornitori: string, regoleArticolo: Regola[], gruppi: Gruppi, regoleForn: RegolaForn[], listino?: Listino, colore?: Colore): Calcolo {
  const trovati = elencoFornitori(fornitori);
  const prezzoListino = listino?.stato === 'ok' ? listino.prezzo : null;
  const prezzoColore = colore?.stato === 'ok' ? colore.prezzo : null;
  const regole = regoleArticolo.filter(r => r.article_code === '*'
    || !((prezzoListino != null && r.passi.length === 0) || (prezzoColore != null && r.passi.length > 0 && eRegolaColore(r.nome))));
  let base = calcola(descrizione, articolo, regole, gruppi, contestoMarche(trovati, articolo, regoleForn));
  const daBc: RegolaApplicata[] = [];
  if (prezzoListino != null) daBc.push({ id: LISTINO_ID, nome: NOME_COMPONENTE, prezzo: prezzoListino });
  if (prezzoColore != null) daBc.push({ id: LISTINO_ID, nome: NOME_COLORE, prezzo: prezzoColore });
  if (daBc.length > 0) {
    base = { ...base, applicate: [...daBc, ...base.applicate], totale: Math.round((base.totale + daBc.reduce((t, a) => t + a.prezzo, 0)) * 100) / 100 };
  }
  return unisci(base, calcolaForn(descrizione, articolo, trovati, regoleForn, base.marcheUsate));
}
