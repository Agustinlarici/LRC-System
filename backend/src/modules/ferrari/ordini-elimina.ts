// Ordini produzione: eliminazione definitiva di una scheda (es. scheda di prova inventata).
// Cancella la scheda e quello che ne dipende; la cancellazione resta nello storico (ferrari_audit, di sola aggiunta).
// Vale anche per «Programma produzione (schede)»: la tabella e' la stessa. Non si annulla (solo da backup).

import { HTTPException } from 'hono/http-exception';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';

export async function eliminaScheda(user: Utente, fileId: number): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    const [f] = await tx<{ id: number; commessa: string | null; modello: string | null; filename: string; sha256: string; stato: string }[]>`
      SELECT id, commessa, modello, filename, sha256, stato FROM ferrari_file WHERE id = ${fileId} FOR UPDATE`;
    if (!f) throw new HTTPException(404, { message: 'Scheda non trovata' });
    // vale solo per questa transazione: i trigger di sola aggiunta lasciano passare il DELETE di file, analisi e decisioni
    await tx`SELECT set_config('ferrari.elimina_scheda', 'on', true)`;
    await tx`DELETE FROM ferrari_decisione WHERE file_id = ${fileId}`;
    await tx`DELETE FROM ferrari_confronto WHERE file_id = ${fileId}`;
    await tx`DELETE FROM ferrari_analisi WHERE file_id = ${fileId}`;
    await tx`DELETE FROM ferrari_ia_job WHERE file_id = ${fileId}`;
    await tx`UPDATE ferrari_codice SET file_origine_id = NULL WHERE file_origine_id = ${fileId}`;
    await tx`UPDATE ferrari_componente SET file_origine_id = NULL WHERE file_origine_id = ${fileId}`;
    await tx`UPDATE ferrari_file SET sostituito_da = NULL WHERE sostituito_da = ${fileId}`;
    await tx`DELETE FROM ferrari_file WHERE id = ${fileId}`;
    await audit(tx, user, 'ordini.scheda_eliminata', 'file', fileId,
      { commessa: f.commessa, modello: f.modello, filename: f.filename, sha256: f.sha256, stato: f.stato });
  });
}
