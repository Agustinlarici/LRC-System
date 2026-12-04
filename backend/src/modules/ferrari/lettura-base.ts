// Regole di lettura («Lettura e controllo»), parte pura: il formato semplice (una riga = una regola) e come diventa una RegolaComp,
// cosi' il motore e' lo stesso delle regole dei componenti (sequenza + «la parola letta»).

import { z } from 'zod';
import { PassoSequenzaSchema } from './sequenza.js';
import type { RegolaComp } from './regole-comp-base.js';

export const MAX_PASSI_LETTURA = 3;
export const MAX_REGOLE_LETTURA = 500;

export const RegolaLetturaSchema = z.object({
  nome: z.string().trim().min(1).max(80),
  attiva: z.boolean(),
  modello: z.string().trim().min(1).max(30).transform(m => m.toUpperCase()),       // '*' = tutti
  passi: z.array(PassoSequenzaSchema).min(1).max(MAX_PASSI_LETTURA),
  legge: z.number().int().min(1).max(MAX_PASSI_LETTURA).nullable(),                // null = l'ultima parola
  componenti: z.array(z.string().trim().min(1).max(60)).min(1).max(10),
  su_scheda: z.boolean(),
  su_ordine: z.boolean(),
}).superRefine((r, ctx) => {
  if (r.legge !== null && r.legge > r.passi.length) ctx.addIssue({ code: 'custom', path: ['legge'], message: 'La parola da leggere non esiste fra i passi' });
  if (!r.su_scheda && !r.su_ordine) ctx.addIssue({ code: 'custom', path: ['su_scheda'], message: 'La regola deve valere per la scheda o per l\'ordine' });
});
export type RegolaLetturaInput = z.infer<typeof RegolaLetturaSchema>;
export type RegolaLettura = RegolaLetturaInput & { id: number };

/** La regola nel formato del motore. L'id e' quello della riga: il controllo lo usa per sapere di quale regola parla. */
export function comeRegolaComp(r: RegolaLettura): RegolaComp {
  return {
    id: r.id, nome: r.nome, attiva: r.attiva, modello: r.modello, logica: 'tutte', ferma: false, eccezioni: [],
    condizioni: [{ tipo: 'sequenza', passi: r.passi }],
    azioni: [...new Set(r.componenti)].map(componente => ({ componente, valore: { tipo: 'cattura' as const, ...(r.legge ? { passo: r.legge } : {}) } })),
  };
}
