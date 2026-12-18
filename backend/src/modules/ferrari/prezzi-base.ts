// Ordini produzione → Prezzi (prova), parte pura (nessun database): prezzo di una riga di despacho calcolato dai VALORI dei componenti
// letti dalle regole di «Ordini produzione» (es. componente «Spoiler», Colore = ROSSO), per confrontarlo con la fatturazione attuale.
// Stessa logica della fatturazione di oggi: i prezzi di TUTTE le regole che coincidono si sommano (cosi' il confronto e' alla pari).
// Non modifica niente della fatturazione: qui si calcola e basta.

import { z } from 'zod';
import { collapse } from './text.js';
import type { RisultatoComponente, VoceComponente } from './ordini-motore.js';

export const MAX_REGOLE_PREZZO = 5000;

export const CondizioneSchema = z.object({
  etichetta: z.string().trim().min(1).max(60),                       // come si chiama nel componente (es. Colore)
  valori: z.array(z.string().trim().min(1).max(60)).min(1).max(40),  // alternative: basta che il componente abbia uno di questi valori
});
export const RegolaPrezzoSchema = z.object({
  nome: z.string().trim().min(1).max(120),
  attiva: z.boolean().default(true),
  article_code: z.string().trim().min(1).max(60).default('*').transform(c => c.toUpperCase()),
  componente: z.string().trim().min(1).max(200).nullable().default(null),
  condizioni: z.array(CondizioneSchema).max(3).default([]),
  prezzo: z.number().min(-1_000_000).max(1_000_000),
});
export type RegolaPrezzoInput = z.infer<typeof RegolaPrezzoSchema>;
export type RegolaPrezzo = RegolaPrezzoInput & { id: number };

const arrotonda = (n: number): number => Math.round(n * 100) / 100;

/** I valori di una voce per il prezzo: quello che dice la nota (e' cio' che e' stato ordinato), altrimenti la scheda. `dubbio` = scheda e nota non coincidono. */
export function valoriPerPrezzo(v: VoceComponente): { valori: string[]; dubbio: boolean } {
  const dubbio = v.origine === 'non coincide' || v.origine === 'piu info scheda';
  return { valori: (v.nota.length ? v.nota : v.scheda).map(collapse).filter(Boolean), dubbio };
}

export interface PrezzoRiga {
  totale: number; applicate: { id: number; nome: string; prezzo: number }[];
  senza_componente: boolean;       // nessun componente della commessa ha questo articolo: valgono solo le regole senza condizioni
  da_controllare: boolean;         // una voce usata ha scheda e nota diverse
}

/** Prezzo nuovo di una riga: `componenti` sono quelli della commessa (da ordini-regole.componentiCommesse). */
export function calcolaPrezzoNuovo(articolo: string, componenti: readonly RisultatoComponente[], regole: readonly RegolaPrezzo[]): PrezzoRiga {
  const art = articolo.trim().toUpperCase();
  const candidati = componenti.filter(c => c.codici.some(x => x.trim().toUpperCase() === art));
  const applicate: PrezzoRiga['applicate'] = [];
  let dubbio = false;
  for (const r of regole) {
    if (!r.attiva) continue;
    if (r.article_code !== '*' && r.article_code !== art) continue;
    const comp = r.componente ? candidati.filter(c => collapse(c.componente) === collapse(r.componente!)) : candidati;
    if (r.condizioni.length === 0) {
      if (r.componente && comp.length === 0) continue;                  // «vale per il componente X» ma la riga non e' in X
      applicate.push({ id: r.id, nome: r.nome, prezzo: r.prezzo });
      continue;
    }
    let ok = false, d = false;
    for (const c of comp) {
      const dettagli = r.condizioni.map(cond => {
        const voci = c.voci.filter(v => collapse(v.etichetta) === collapse(cond.etichetta)).map(valoriPerPrezzo);
        const cercati = new Set(cond.valori.map(collapse));
        const trovata = voci.find(v => v.valori.some(x => cercati.has(x)));
        return { trovata: !!trovata, dubbio: !!trovata?.dubbio };
      });
      if (dettagli.every(x => x.trovata)) { ok = true; d = dettagli.some(x => x.dubbio); break; }
    }
    if (!ok) continue;
    applicate.push({ id: r.id, nome: r.nome, prezzo: r.prezzo });
    dubbio = dubbio || d;
  }
  return { totale: arrotonda(applicate.reduce((s, a) => s + a.prezzo, 0)), applicate, senza_componente: candidati.length === 0, da_controllare: dubbio };
}

export type StatoConfronto = 'uguale' | 'diverso' | 'senza_dati';

/** Uguale (entro mezzo centesimo), diverso, oppure «senza dati»: la riga non ha un componente (ordini non arrivati o articolo fuori catalogo) e i prezzi non coincidono. */
export function confrontaPrezzi(attuale: number, nuovo: PrezzoRiga): StatoConfronto {
  if (Math.abs(attuale - nuovo.totale) < 0.005) return 'uguale';
  return nuovo.senza_componente ? 'senza_dati' : 'diverso';
}
