// Regole di lettura («Lettura e controllo»): salvataggio dell'elenco intero (come le altre regole di Ferrari) e lettura per il controllo.

import { HTTPException } from 'hono/http-exception';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import { MAX_REGOLE_LETTURA, type RegolaLettura, type RegolaLetturaInput } from './lettura-base.js';

export async function leggiRegoleLettura(): Promise<RegolaLettura[]> {
  const righe = await db<(Omit<RegolaLettura, 'id'> & { id: string })[]>`
    SELECT id, nome, attiva, modello, passi, allora, altrimenti, su_scheda, su_ordine FROM ferrari_lettura_regola ORDER BY ordine, id`;
  return righe.map(r => ({ ...r, id: Number(r.id) }));
}

/** Sostituisce l'elenco (l'ordine e' quello della lista). Ritorna le regole salvate, con i loro id. */
export async function salvaRegoleLettura(user: Utente, regole: RegolaLetturaInput[]): Promise<RegolaLettura[]> {
  if (regole.length > MAX_REGOLE_LETTURA) throw new HTTPException(400, { message: `Massimo ${MAX_REGOLE_LETTURA} regole` });
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    await tx`DELETE FROM ferrari_lettura_regola`;
    for (const [i, r] of regole.entries()) {
      await tx`
        INSERT INTO ferrari_lettura_regola (ordine, nome, attiva, modello, passi, allora, altrimenti, su_scheda, su_ordine, creato_da)
        VALUES (${i}, ${r.nome}, ${r.attiva}, ${r.modello}, ${tx.json(r.passi as never)}, ${tx.json(r.allora as never)}, ${r.altrimenti ? tx.json(r.altrimenti as never) : null},
                ${r.su_scheda}, ${r.su_ordine}, ${user.username})`;
    }
    await audit(tx, user, 'lettura.salvate', 'lettura', null, { regole: regole.length });
  });
  return leggiRegoleLettura();
}
