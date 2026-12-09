// Fatturazione: regole «per fornitore». Puro (senza DB né BC), così si prova senza BC.
// Una marca tra parentesi quadre nella descrizione ([CPC], [ZANASI]) attiva la regola: il fornitore da cui è arrivato
// un componente della distinta base (cercato in BC in sincronizzazione) decide il prezzo.
import { z } from 'zod';
import { codice, normalizza, type Calcolo, type RegolaApplicata } from './regole-base.js';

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
 * - se i fornitori trovati con un prezzo sono più di uno il caso è ambiguo: nessun prezzo (la riga si controlla a mano).
 */
export function calcolaForn(descrizione: string, articolo: string, fornitori: string[], regole: RegolaForn[]): RegolaApplicata[] {
  if (fornitori.length === 0) return [];
  const art = codice(articolo);
  const trovati = new Set(fornitori.map(f => f.toUpperCase()));
  const candidate = regole.filter(r => r.attiva && trovati.has(r.fornitore) && haMarca(descrizione, r.marca)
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
