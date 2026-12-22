// Ordini produzione: le risposte delle persone su «TML5 e' TML05?». Valgono per tutte le schede.

import { HTTPException } from 'hono/http-exception';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import { collapse } from './text.js';

export async function elencoAlias(): Promise<{ scritto: string; sigla: string | null }[]> {
  return db<{ scritto: string; sigla: string | null }[]>`SELECT scritto, sigla FROM ordini_sigla_alias ORDER BY scritto`;
}

export async function mappaAlias(): Promise<Map<string, string | null>> {
  return new Map((await elencoAlias()).map(a => [a.scritto, a.sigla]));
}

export async function decidiAlias(user: Utente, scritto: string, sigla: string | null): Promise<void> {
  const s = collapse(scritto);
  const g = sigla === null ? null : collapse(sigla);
  if (!s || g === '') throw new HTTPException(400, { message: 'Sigla mancante' });
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    await tx`INSERT INTO ordini_sigla_alias (scritto, sigla, creata_da) VALUES (${s}, ${g}, ${user.username})
             ON CONFLICT (scritto) DO UPDATE SET sigla = EXCLUDED.sigla, creata_da = EXCLUDED.creata_da, creata_at = now()`;
    await audit(tx, user, 'ordini.sigla_alias', 'sigla', s, { sigla: g });
  });
}

export async function annullaAlias(user: Utente, scritto: string): Promise<void> {
  const s = collapse(scritto);
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    const r = await tx`DELETE FROM ordini_sigla_alias WHERE scritto = ${s}`;
    if (r.count > 0) await audit(tx, user, 'ordini.sigla_alias_annullata', 'sigla', s, null);
  });
}
