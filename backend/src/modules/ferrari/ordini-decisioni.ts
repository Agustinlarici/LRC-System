// Ordini produzione: decisioni «quale dei due vale» (scheda o nota) quando non coincidono. Lettura, per componentiCommesse.
// Le scrive ordini-decidi.ts. Non toccano prezzi ne' SOP: cambiano solo lo stato della commessa e quello che mostra la pagina Componenti.

import { db } from '../../db/client.js';
import type { DecisioneSalvata } from './ordini-motore.js';

/** Decisioni per commessa (chiave senza zeri iniziali). */
export async function decisioniPer(chiavi: readonly string[]): Promise<Map<string, DecisioneSalvata[]>> {
  const out = new Map<string, DecisioneSalvata[]>();
  if (chiavi.length === 0) return out;
  const righe = await db<{ id: string; commessa: string; componente: string; etichetta: string; firma: string; scelta: 'scheda' | 'nota'; decisa_da: string; decisa_at: Date }[]>`
    SELECT id, commessa, componente, etichetta, firma, scelta, decisa_da, decisa_at FROM ordini_decisione WHERE commessa = ANY(${[...chiavi]})`;
  for (const r of righe) {
    (out.get(r.commessa) ?? out.set(r.commessa, []).get(r.commessa)!).push({
      id: Number(r.id), componente: r.componente, etichetta: r.etichetta, firma: r.firma, scelta: r.scelta, da: r.decisa_da, at: r.decisa_at.toISOString(),
    });
  }
  return out;
}
