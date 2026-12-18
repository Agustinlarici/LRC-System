// Ordini produzione: siglas per cui la differenza tra lettura IA e VM non va segnalata (es. testo libero sempre diverso).
// Vale solo per la sezione nuova: «Programma produzione (schede)» e l'analisi IA non cambiano.

import { HTTPException } from 'hono/http-exception';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import { collapse } from './text.js';

export const MAX_SIGLA = 40;

export async function sigleIgnorate(): Promise<string[]> {
  return (await db<{ sigla: string }[]>`SELECT sigla FROM ordini_ia_sigla_ignorata ORDER BY sigla`).map(r => r.sigla);
}

export async function ignoraSigla(user: Utente, sigla: string): Promise<string> {
  const s = collapse(sigla);
  if (!s) throw new HTTPException(400, { message: 'Scrivi una sigla' });
  if (s.length > MAX_SIGLA) throw new HTTPException(400, { message: `La sigla è troppo lunga (massimo ${MAX_SIGLA} caratteri)` });
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    const r = await tx`INSERT INTO ordini_ia_sigla_ignorata (sigla, creata_da) VALUES (${s}, ${user.username}) ON CONFLICT (sigla) DO NOTHING`;
    if (r.count > 0) await audit(tx, user, 'ordini.ia_sigla_ignorata', 'sigla', s, null);
  });
  return s;
}

export async function seguiSigla(user: Utente, sigla: string): Promise<void> {
  const s = collapse(sigla);
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    const r = await tx`DELETE FROM ordini_ia_sigla_ignorata WHERE sigla = ${s}`;
    if (r.count > 0) await audit(tx, user, 'ordini.ia_sigla_seguita', 'sigla', s, null);
  });
}

export interface DiscrepanzaIa { codice: string; tipo: string; dettaglio?: string }

/** Discrepanze IA ≠ VM per sigla (chiave normalizzata), senza le siglas ignorate. Il testo dice la sigla, così si sa quale ignorare. */
export function iaPerSigla(discrepanze: readonly DiscrepanzaIa[] | null | undefined, ignorate: ReadonlySet<string>): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const x of discrepanze ?? []) {
    const k = collapse(x.codice);
    if (ignorate.has(k)) continue;
    (m.get(k) ?? m.set(k, []).get(k)!).push(`${x.codice}: ${String(x.dettaglio ?? x.tipo)}`.slice(0, 200));
  }
  return m;
}
