// Ordini produzione: risposte su «TML5 e' TML05?». Dati inventati. Serve FERRARI_TEST_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

describe.skipIf(!URL)('Ordini produzione — sigle scritte in modo diverso', () => {
  let db: typeof import('../../../db/client.js').db;
  let m: typeof import('../ordini-alias.js');
  const utente = { id: 1, username: 'prova', display_name: 'Prova', role: 'admin' } as never;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    ({ db } = await import('../../../db/client.js'));
    m = await import('../ordini-alias.js');
    await db`DELETE FROM ordini_sigla_alias`;
  });
  afterAll(async () => { await db`DELETE FROM ordini_sigla_alias`; await db.end(); });

  it('decide, cambia idea, annulla', async () => {
    await m.decidiAlias(utente, ' tml5 ', 'tml05');
    await m.decidiAlias(utente, 'ABC1', null);
    expect(await m.elencoAlias()).toEqual([{ scritto: 'ABC1', sigla: null }, { scritto: 'TML5', sigla: 'TML05' }]);
    await m.decidiAlias(utente, 'TML5', 'TML15');
    expect((await m.mappaAlias()).get('TML5')).toBe('TML15');
    await m.annullaAlias(utente, 'TML5');
    expect((await m.mappaAlias()).has('TML5')).toBe(false);
  });
});
