// Ordini produzione: schede escluse. Una scheda esclusa sparisce dalla sezione «Ordini produzione» (commesse, componenti, SOP, associazioni)
// ma non cambia stato e non si cancella: «Programma produzione (schede)» la vede come prima. Si puo' ripristinare.

import { HTTPException } from 'hono/http-exception';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';

export const MAX_MOTIVO = 500;

export interface SchedaEsclusa { id: number; commessa: string | null; modello: string | null; filename: string; escluso_at: string; escluso_da: string | null; motivo: string | null }

export async function elencoEscluse(): Promise<SchedaEsclusa[]> {
  const righe = await db<{ id: number; commessa: string | null; modello: string | null; filename: string; escluso_at: Date; escluso_da: string | null; motivo: string | null }[]>`
    SELECT id, commessa, modello, filename, escluso_ordini_at AS escluso_at, escluso_ordini_da AS escluso_da, escluso_ordini_motivo AS motivo
    FROM ferrari_file WHERE escluso_ordini_at IS NOT NULL ORDER BY escluso_ordini_at DESC LIMIT 500`;
  return righe.map(r => ({ ...r, id: Number(r.id), escluso_at: r.escluso_at.toISOString() }));
}

export async function escludiScheda(user: Utente, fileId: number, motivo: string): Promise<void> {
  const m = motivo.trim();
  if (!m) throw new HTTPException(400, { message: 'Il motivo è obbligatorio' });
  if (m.length > MAX_MOTIVO) throw new HTTPException(400, { message: `Il motivo è troppo lungo (massimo ${MAX_MOTIVO} caratteri)` });
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    const [f] = await tx<{ id: number; commessa: string | null; escluso: Date | null }[]>`
      SELECT id, commessa, escluso_ordini_at AS escluso FROM ferrari_file WHERE id = ${fileId} FOR UPDATE`;
    if (!f) throw new HTTPException(404, { message: 'Scheda non trovata' });
    if (f.escluso) throw new HTTPException(409, { message: 'La scheda è già esclusa' });
    await tx`UPDATE ferrari_file SET escluso_ordini_at = now(), escluso_ordini_da = ${user.username}, escluso_ordini_motivo = ${m} WHERE id = ${fileId}`;
    await audit(tx, user, 'ordini.scheda_esclusa', 'file', fileId, { commessa: f.commessa, motivo: m });
  });
}

export async function ripristinaScheda(user: Utente, fileId: number): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    const [f] = await tx<{ id: number; commessa: string | null; escluso: Date | null }[]>`
      SELECT id, commessa, escluso_ordini_at AS escluso FROM ferrari_file WHERE id = ${fileId} FOR UPDATE`;
    if (!f) throw new HTTPException(404, { message: 'Scheda non trovata' });
    if (!f.escluso) throw new HTTPException(409, { message: 'La scheda non è esclusa' });
    await tx`UPDATE ferrari_file SET escluso_ordini_at = NULL, escluso_ordini_da = NULL, escluso_ordini_motivo = NULL WHERE id = ${fileId}`;
    await audit(tx, user, 'ordini.scheda_ripristinata', 'file', fileId, { commessa: f.commessa });
  });
}
