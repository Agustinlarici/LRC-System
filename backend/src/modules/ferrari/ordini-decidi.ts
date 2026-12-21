// Ordini produzione: scegliere quale dei due vale (scheda o nota) per una differenza, e annullare la scelta.
// Il server ricontrolla che la differenza esista ancora e sia quella che la persona vedeva (stessa impronta): non si decide su dati vecchi.

import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import { DECIDIBILI, firmaVoce } from './ordini-motore.js';
import { componentiCommesse } from './ordini-regole.js';
import { chiaveCommessa } from './ordini-stato.js';
import { collapse } from './text.js';

const Valori = z.array(z.string().max(400)).max(50);
export const DecisioneInputSchema = z.object({
  commessa: z.string().trim().min(1).max(30),
  componente: z.string().trim().min(1).max(200),
  etichetta: z.string().trim().min(1).max(60),
  scheda: Valori, nota: Valori,
  scelta: z.enum(['scheda', 'nota']),
});
export type DecisioneInput = z.infer<typeof DecisioneInputSchema>;

export async function decidi(user: Utente, i: DecisioneInput): Promise<void> {
  const [c] = await componentiCommesse([i.commessa]);
  const firma = firmaVoce(i.scheda, i.nota);
  const voce = c?.componenti.find(k => collapse(k.componente) === collapse(i.componente))?.voci
    .find(v => collapse(v.etichetta) === collapse(i.etichetta) && DECIDIBILI.includes(v.origine) && firmaVoce(v.scheda, v.nota) === firma);
  if (!c || !voce) throw new HTTPException(409, { message: 'La differenza è cambiata o non esiste più: ricarica la pagina' });
  const chiave = chiaveCommessa(i.commessa);
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    await tx`
      INSERT INTO ordini_decisione (commessa, componente, etichetta, firma, scelta, scheda, nota, decisa_da)
      VALUES (${chiave}, ${collapse(i.componente)}, ${collapse(i.etichetta)}, ${firma}, ${i.scelta}, ${voce.scheda}, ${voce.nota}, ${user.username})
      ON CONFLICT (commessa, componente, etichetta, firma)
      DO UPDATE SET scelta = EXCLUDED.scelta, decisa_da = EXCLUDED.decisa_da, decisa_at = now()`;
    await audit(tx, user, 'ordini.decisione', 'commessa', chiave,
      { componente: i.componente, etichetta: i.etichetta, scelta: i.scelta, origine: voce.origine, scheda: voce.scheda, nota: voce.nota });
  });
}

export async function annullaDecisione(user: Utente, id: number): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    const [d] = await tx<{ commessa: string; componente: string; etichetta: string; scelta: string }[]>`
      DELETE FROM ordini_decisione WHERE id = ${id} RETURNING commessa, componente, etichetta, scelta`;
    if (!d) throw new HTTPException(404, { message: 'Decisione non trovata' });
    await audit(tx, user, 'ordini.decisione_annullata', 'commessa', d.commessa, { componente: d.componente, etichetta: d.etichetta, scelta: d.scelta });
  });
}
