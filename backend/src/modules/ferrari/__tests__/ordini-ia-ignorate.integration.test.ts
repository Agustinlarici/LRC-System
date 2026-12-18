// Ordini produzione: siglas IA ignorate. Dati inventati. Serve FERRARI_TEST_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const URL = process.env.FERRARI_TEST_DATABASE_URL;

describe.skipIf(!URL)('Ordini produzione — siglas IA ignorate', () => {
  let db: typeof import('../../../db/client.js').db;
  let m: typeof import('../ordini-ia-ignorate.js');
  const utente = { id: 1, username: 'prova', display_name: 'Prova', role: 'admin' } as never;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    ({ db } = await import('../../../db/client.js'));
    m = await import('../ordini-ia-ignorate.js');
    await db`DELETE FROM ordini_ia_sigla_ignorata`;
  });
  afterAll(async () => { await db`DELETE FROM ordini_ia_sigla_ignorata`; await db.end(); });

  it('ignora e segui, normalizza, senza doppioni, 400 se vuota o troppo lunga', async () => {
    expect(await m.ignoraSigla(utente, '  livr ')).toBe('LIVR');
    await m.ignoraSigla(utente, 'LIVR');
    await m.ignoraSigla(utente, 'nrcc');
    expect(await m.sigleIgnorate()).toEqual(['LIVR', 'NRCC']);
    await expect(m.ignoraSigla(utente, '   ')).rejects.toMatchObject({ status: 400 });
    await expect(m.ignoraSigla(utente, 'X'.repeat(41))).rejects.toMatchObject({ status: 400 });
    await m.seguiSigla(utente, 'livr');
    expect(await m.sigleIgnorate()).toEqual(['NRCC']);
    const az = await db<{ azione: string }[]>`SELECT azione FROM ferrari_audit WHERE entita = 'sigla' AND entita_id = 'LIVR' ORDER BY id`;
    expect(az.map(a => a.azione)).toEqual(['ordini.ia_sigla_ignorata', 'ordini.ia_sigla_seguita']);
  });
});
