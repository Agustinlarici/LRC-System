// Ordini produzione: eliminazione definitiva di una scheda. Dati inventati. Serve FERRARI_TEST_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

describe.skipIf(!URL)('Ordini produzione — elimina scheda', () => {
  let db: typeof import('../../../db/client.js').db;
  let eliminaScheda: typeof import('../ordini-elimina.js').eliminaScheda;
  const utente = { id: 1, username: 'prova', display_name: 'Prova', role: 'admin' } as never;
  const nuova = async (tag: string) => {
    const [f] = await db<{ id: number }[]>`
      INSERT INTO ferrari_file (filename, original, sha256, size_bytes, commessa, modello, stato, caricato_da)
      VALUES (${`elim-${tag}.xlsx`}, ${Buffer.from(tag)}, ${tag.padEnd(64, '0')}, 1, ${'9988' + tag}, 'F171', 'VALIDATO', 'prova') RETURNING id`;
    return Number(f.id);
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    ({ db } = await import('../../../db/client.js'));
    ({ eliminaScheda } = await import('../ordini-elimina.js'));
  });
  afterAll(async () => {
    await db`SELECT set_config('ferrari.elimina_scheda', 'on', false)`;
    await db`DELETE FROM ferrari_file WHERE filename LIKE 'elim-%'`;
    await db.end();
  });

  it('cancella la scheda con analisi, confronto e decisione, lascia traccia nello storico e il trigger resta attivo fuori', async () => {
    const id = await nuova('a1');
    const id2 = await nuova('a2');
    const [an] = await db<{ id: number }[]>`INSERT INTO ferrari_analisi (file_id, fonte, risultato) VALUES (${id}, 'vm', '{}'::jsonb) RETURNING id`;
    const [cf] = await db<{ id: number }[]>`INSERT INTO ferrari_confronto (file_id, analisi_vm_id, esito, risultato) VALUES (${id}, ${an.id}, 'VERDE', '{}'::jsonb) RETURNING id`;
    await db`INSERT INTO ferrari_decisione (file_id, confronto_id, item_key, decisione, username) VALUES (${id}, ${cf.id}, 'k', 'ignora', 'prova')`;
    await db`UPDATE ferrari_file SET sostituito_da = ${id} WHERE id = ${id2}`;

    await eliminaScheda(utente, id);

    expect((await db`SELECT 1 FROM ferrari_file WHERE id = ${id}`).length).toBe(0);
    expect((await db`SELECT 1 FROM ferrari_analisi WHERE file_id = ${id}`).length).toBe(0);
    expect((await db`SELECT 1 FROM ferrari_decisione WHERE file_id = ${id}`).length).toBe(0);
    const [altra] = await db<{ sostituito_da: number | null }[]>`SELECT sostituito_da FROM ferrari_file WHERE id = ${id2}`;
    expect(altra.sostituito_da).toBeNull();
    const [a] = await db<{ azione: string; dettagli: { commessa: string } }[]>`SELECT azione, dettagli FROM ferrari_audit WHERE entita = 'file' AND entita_id = ${String(id)} ORDER BY id DESC LIMIT 1`;
    expect(a.azione).toBe('ordini.scheda_eliminata');
    expect(a.dettagli.commessa).toBe('9988a1');

    // fuori da eliminaScheda il DELETE resta vietato, anche sulle altre tabelle di sola aggiunta
    await db`SELECT set_config('ferrari.elimina_scheda', 'off', false)`;
    await expect(db`DELETE FROM ferrari_file WHERE id = ${id2}`).rejects.toThrow(/sola aggiunta/);
    await expect(db`DELETE FROM ferrari_audit WHERE entita = 'file'`).rejects.toThrow(/sola aggiunta/);
  });

  it('404 se la scheda non esiste', async () => {
    await expect(eliminaScheda(utente, 987654321)).rejects.toMatchObject({ status: 404 });
  });

  it('lo stesso file si puo\' ricaricare dopo averlo eliminato (sha256 libero)', async () => {
    const id = await nuova('a3');
    await eliminaScheda(utente, id);
    await expect(nuova('a3')).resolves.toBeGreaterThan(0);
  });
});
