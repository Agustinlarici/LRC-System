// Regole di lettura («Lettura e controllo»), parte pura: il formato semplice (una riga = una regola) e come diventa una o due RegolaComp,
// cosi' il motore e' lo stesso delle regole dei componenti (sequenza, «la parola letta», testo fisso).
//
//  - CERCA: fino a 3 parole in ordine, ognuna con la sua distanza (come in fatturazione).
//  - ALLORA (se la sequenza si trova): aggiungi a questi componenti la parola letta (quale: 1-3, default l'ultima) oppure un testo fisso.
//  - ALTRIMENTI (se la PRIMA parola non c'e'): aggiungi a questi componenti un testo fisso. Se la prima parola c'e' ma il resto non si legge
//    NON scatta: non si sa cosa c'e' scritto («sconosciuto non e' vuoto»), lo guarda una persona (esito «non letto» nel controllo).

import { z } from 'zod';
import { PassoSequenzaSchema } from './sequenza.js';
import type { RegolaComp } from './regole-comp-base.js';

export const MAX_PASSI_LETTURA = 3;
export const MAX_REGOLE_LETTURA = 500;

const Componenti = z.array(z.string().trim().min(1).max(60)).min(1).max(10);
const Testo = z.string().trim().min(1).max(80);

export const RegolaLetturaSchema = z.object({
  nome: z.string().trim().min(1).max(80),
  attiva: z.boolean(),
  modello: z.string().trim().min(1).max(30).transform(m => m.toUpperCase()),       // '*' = tutti
  passi: z.array(PassoSequenzaSchema).min(1).max(MAX_PASSI_LETTURA),
  allora: z.object({
    componenti: Componenti,
    valore: z.discriminatedUnion('tipo', [
      z.object({ tipo: z.literal('letta'), passo: z.number().int().min(1).max(MAX_PASSI_LETTURA).nullable() }),   // null = l'ultima parola
      z.object({ tipo: z.literal('fisso'), testo: Testo }),
    ]),
  }),
  altrimenti: z.object({ componenti: Componenti, testo: Testo }).nullable(),
  su_scheda: z.boolean(),
  su_ordine: z.boolean(),
}).superRefine((r, ctx) => {
  const v = r.allora.valore;
  if (v.tipo === 'letta' && v.passo !== null && v.passo > r.passi.length) ctx.addIssue({ code: 'custom', path: ['allora'], message: 'La parola da leggere non esiste fra i passi' });
  if (!r.su_scheda && !r.su_ordine) ctx.addIssue({ code: 'custom', path: ['su_scheda'], message: 'La regola deve valere per la scheda o per l\'ordine' });
});
export type RegolaLetturaInput = z.infer<typeof RegolaLetturaSchema>;
export type RegolaLettura = RegolaLetturaInput & { id: number };

/**
 * La regola nel formato del motore: una regola «allora» e, se c'e', una «altrimenti» (nessuna condizione, bloccata da un'eccezione:
 * la prima parola c'e'). Hanno lo STESSO id: il controllo le tratta come una regola sola. `base` sposta gli id (per non confonderli con altre tabelle).
 */
export function comeRegoleComp(r: RegolaLettura, base = 0): RegolaComp[] {
  const comune = { id: r.id + base, nome: r.nome, attiva: r.attiva, modello: r.modello, logica: 'tutte' as const, ferma: false };
  const v = r.allora.valore;
  const allora: RegolaComp = {
    ...comune, eccezioni: [], condizioni: [{ tipo: 'sequenza', passi: r.passi }],
    azioni: [...new Set(r.allora.componenti)].map(componente => ({
      componente, valore: v.tipo === 'fisso' ? { tipo: 'fisso' as const, testo: v.testo } : { tipo: 'cattura' as const, ...(v.passo ? { passo: v.passo } : {}) },
    })),
  };
  if (!r.altrimenti) return [allora];
  const altrimenti: RegolaComp = {
    ...comune, condizioni: [],
    eccezioni: [{ tipo: 'sequenza', passi: [{ cerca: r.passi[0]!.cerca, finestra: null }] }],
    azioni: [...new Set(r.altrimenti.componenti)].map(componente => ({ componente, valore: { tipo: 'fisso' as const, testo: r.altrimenti!.testo } })),
  };
  return [allora, altrimenti];
}
