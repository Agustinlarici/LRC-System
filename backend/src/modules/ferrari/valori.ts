// Valori di Ferrari: «come si scrive» → «valore unico», per gruppo. Salvataggio dell'elenco intero (come le regole) e lettura per le regole.
// Una sequenza con «@COLORI» cerca tutti i modi di scrivere un colore e la regola aggiunge il valore unico (vedi sequenza.ts).

import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import type { Gruppi } from './sequenza.js';
import { collapse } from './text.js';

export const MAX_VALORI = 5000;

export const VoceValoreSchema = z.object({
  gruppo: z.string().trim().min(1).max(40),
  alias: z.string().trim().min(1).max(60),
  valore: z.string().trim().min(1).max(60),
});
export type VoceValore = z.infer<typeof VoceValoreSchema>;

/** Maiuscolo, senza accenti, spazi compressi: lo stesso confronto che usano le regole. */
const pulita = (v: VoceValore): VoceValore => ({ gruppo: collapse(v.gruppo), alias: collapse(v.alias), valore: collapse(v.valore) });

export async function leggiValori(): Promise<VoceValore[]> {
  return db<VoceValore[]>`SELECT gruppo, alias, valore FROM ferrari_valore ORDER BY gruppo, valore, alias`;
}

export function comeGruppi(voci: readonly VoceValore[]): Gruppi {
  const out = new Map<string, Map<string, string>>();
  for (const v of voci) (out.get(v.gruppo) ?? out.set(v.gruppo, new Map()).get(v.gruppo)!).set(v.alias, v.valore);
  return out;
}

export async function leggiGruppi(): Promise<Gruppi> {
  return comeGruppi(await leggiValori());
}

/** Sostituisce l'elenco. Lo stesso modo di scrivere in un gruppo non puo' avere due valori diversi (sarebbe ambiguo): si rifiuta. */
export async function salvaValori(user: Utente, voci: VoceValore[]): Promise<VoceValore[]> {
  if (voci.length > MAX_VALORI) throw new HTTPException(400, { message: `Massimo ${MAX_VALORI} valori` });
  const viste = new Map<string, VoceValore>();
  for (const v of voci.map(pulita)) {
    const k = `${v.gruppo}\u0000${v.alias}`;
    const prima = viste.get(k);
    if (prima && prima.valore !== v.valore) throw new HTTPException(400, { message: `«${v.alias}» (${v.gruppo}) ha due valori diversi: «${prima.valore}» e «${v.valore}»` });
    viste.set(k, v);
  }
  const lista = [...viste.values()];
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    await tx`DELETE FROM ferrari_valore`;
    for (let i = 0; i < lista.length; i += 500) {
      await tx`INSERT INTO ferrari_valore ${tx(lista.slice(i, i + 500).map(v => ({ ...v, creato_da: user.username })))}`;
    }
    await audit(tx, user, 'valori.salvati', 'valori', null, { valori: lista.length });
  });
  return leggiValori();
}
