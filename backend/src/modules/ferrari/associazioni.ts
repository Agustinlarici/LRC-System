// Sigle ↔ componenti: lettura, calcolo delle proposte dagli ordini e decisioni. La logica di scelta e' in associazioni-base.ts.
// Quello che calcola il programma e' solo una proposta; quello che scrive una persona e' approvato subito e il calcolo non lo tocca piu'.
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import { proponi, TUTTI_MODELLI, type Associazione, type NotaComponente } from './associazioni-base.js';
import { collapse } from './text.js';
import { conosciute, staccaParole } from './ordini-attaccate.js';
import { leggiGruppi } from './valori.js';

type Tx = typeof db;

export const AssociazioneInputSchema = z.object({
  modello: z.string().trim().min(2).max(30).transform(v => v.replace(/\s+/g, '').toUpperCase()),
  sigla: z.string().trim().min(1).max(30).transform(v => v.toUpperCase()),
  componente: z.string().trim().min(1).max(200),
});

export interface VoceAssociazione {
  id: number; modello: string; sigla: string; componente: string; stato: 'proposta' | 'approvata' | 'scartata'; origine: 'automatica' | 'manuale';
  n_note: number; n_totale: number; creato_da: string; deciso_da: string | null;
}

export async function elencoAssociazioni(): Promise<VoceAssociazione[]> {
  return (await db<VoceAssociazione[]>`
    SELECT id, modello, sigla, componente, stato, origine, n_note, n_totale, creato_da, deciso_da
    FROM ferrari_sigla_componente ORDER BY modello, componente, n_note DESC NULLS LAST, sigla LIMIT 20000`).map(r => ({ ...r, id: Number(r.id) }));
}

/** Associazioni approvate: la regola senza componenti scritti le usa per sapere dove si applica. */
export async function associazioniApprovate(): Promise<Associazione[]> {
  return db<Associazione[]>`SELECT modello, sigla, componente FROM ferrari_sigla_componente WHERE stato = 'approvata'`;
}

/** Legge le note degli ordini e le sigle delle schede e aggiorna le proposte. Non tocca quello deciso da una persona. */
export async function calcolaProposte(user: Utente): Promise<{ nuove: number; aggiornate: number; tolte: number; componenti: number }> {
  const catalogo = await db<{ modello: string; codice: string; nome: string }[]>`
    SELECT modello, codice_articolo AS codice, nome FROM ferrari_catalogo_componente WHERE stato = 'approvata'`;
  if (catalogo.length === 0) return { nuove: 0, aggiornate: 0, tolte: 0, componenti: 0 };
  const righe = await db<{ codice: string; testo: string; n: number }[]>`
    SELECT codice_articolo AS codice, concat_ws(' ', descrizione, descrizione_estesa) AS testo, count(DISTINCT commessa)::int AS n
    FROM prod_order_unified
    WHERE codice_articolo <> '' AND codice_articolo = ANY(${[...new Set(catalogo.map(c => c.codice))]})
    GROUP BY codice_articolo, concat_ws(' ', descrizione, descrizione_estesa)
    LIMIT 200000`;
  const perCodice = new Map<string, { modello: string; nome: string }[]>();
  for (const c of catalogo) perCodice.set(c.codice, [...(perCodice.get(c.codice) ?? []), c]);
  const note: NotaComponente[] = [];
  for (const r of righe) for (const c of perCodice.get(r.codice) ?? []) note.push({ modello: c.modello, componente: c.nome, testo: r.testo, n: r.n });

  const sigleRighe = await db<{ modello: string; sigla: string }[]>`
    SELECT DISTINCT f.modello, upper(o->>'codice') AS sigla
    FROM ferrari_file f, jsonb_array_elements(f.canonico->'opzioni') o
    WHERE f.canonico IS NOT NULL AND f.modello IS NOT NULL AND f.stato NOT IN ('QUARANTENA', 'RIFIUTATO', 'SOSTITUITO') AND coalesce(o->>'codice', '') <> ''`;
  const sigle = new Map<string, Set<string>>();
  for (const s of sigleRighe) sigle.set(s.modello, (sigle.get(s.modello) ?? new Set<string>()).add(s.sigla));
  // Le note possono nominare sigle che la scheda caricata di questo modello non ha: si cercano anche tutte le sigle viste in qualsiasi scheda
  // e quelle delle regole, e decide la persona.
  const tutte = new Set<string>(sigleRighe.map(s => s.sigla));
  for (const r of await db<{ scheda: { sigle?: string[] } | null }[]>`SELECT scheda FROM ferrari_regola_ordine WHERE scheda IS NOT NULL`) for (const x of r.scheda?.sigle ?? []) tutte.add(x.toUpperCase());
  sigle.set(TUTTI_MODELLI, tutte);
  const attaccate = conosciute(tutte, await leggiGruppi());
  for (const n of note) n.testo = staccaParole(n.testo, attaccate);

  const proposte = proponi(note, sigle);
  return db.begin(async raw => {
    const tx = raw as unknown as Tx;
    let nuove = 0, aggiornate = 0;
    const chiavi = new Set<string>();
    for (const p of proposte) {
      chiavi.add(`${p.modello}|${p.sigla}|${collapse(p.componente)}`);
      const [e] = await tx<{ id: number; stato: string }[]>`
        SELECT id, stato FROM ferrari_sigla_componente WHERE modello = ${p.modello} AND sigla = ${p.sigla} AND componente = ${p.componente} FOR UPDATE`;
      if (!e) {
        await tx`INSERT INTO ferrari_sigla_componente (modello, sigla, componente, stato, origine, n_note, n_totale, creato_da)
                 VALUES (${p.modello}, ${p.sigla}, ${p.componente}, 'proposta', 'automatica', ${p.n_note}, ${p.n_totale}, ${user.username})`;
        nuove++;
      } else {
        await tx`UPDATE ferrari_sigla_componente SET n_note = ${p.n_note}, n_totale = ${p.n_totale} WHERE id = ${e.id}`;    // lo stato deciso da una persona non cambia
        aggiornate++;
      }
    }
    // le proposte automatiche che i dati di oggi non confermano piu' si tolgono; approvate, scartate e manuali restano
    const vecchie = await tx<{ id: number; modello: string; sigla: string; componente: string }[]>`
      SELECT id, modello, sigla, componente FROM ferrari_sigla_componente WHERE stato = 'proposta' AND origine = 'automatica'`;
    const daTogliere = vecchie.filter(v => !chiavi.has(`${v.modello}|${v.sigla}|${collapse(v.componente)}`)).map(v => v.id);
    if (daTogliere.length > 0) await tx`DELETE FROM ferrari_sigla_componente WHERE id = ANY(${daTogliere})`;
    const esito = { nuove, aggiornate, tolte: daTogliere.length, componenti: new Set(note.map(n => `${n.modello}|${collapse(n.componente)}`)).size };
    await audit(tx, user, 'associazioni.calcolo', 'associazione', null, esito);
    return esito;
  });
}

/** Una persona aggiunge un'associazione: e' approvata subito (anche se era stata scartata). */
export async function salvaAssociazione(user: Utente, input: z.infer<typeof AssociazioneInputSchema>): Promise<number> {
  return db.begin(async raw => {
    const tx = raw as unknown as Tx;
    const [r] = await tx<{ id: number }[]>`
      INSERT INTO ferrari_sigla_componente (modello, sigla, componente, stato, origine, creato_da, deciso_da, deciso_at)
      VALUES (${input.modello}, ${input.sigla}, ${input.componente}, 'approvata', 'manuale', ${user.username}, ${user.username}, now())
      ON CONFLICT (modello, sigla, componente) DO UPDATE SET stato = 'approvata', origine = 'manuale', deciso_da = EXCLUDED.deciso_da, deciso_at = now()
      RETURNING id`;
    await audit(tx, user, 'associazioni.salvata', 'associazione', r!.id, input);
    return Number(r!.id);
  });
}

export async function decidiAssociazione(user: Utente, id: number, stato: 'approvata' | 'scartata'): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as Tx;
    const [r] = await tx<{ id: number }[]>`
      UPDATE ferrari_sigla_componente SET stato = ${stato}, deciso_da = ${user.username}, deciso_at = now() WHERE id = ${id} RETURNING id`;
    if (!r) throw new HTTPException(404, { message: 'Associazione non trovata' });
    await audit(tx, user, `associazioni.${stato}`, 'associazione', id, null);
  });
}

export async function eliminaAssociazione(user: Utente, id: number): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as Tx;
    const [r] = await tx<{ id: number }[]>`DELETE FROM ferrari_sigla_componente WHERE id = ${id} RETURNING id`;
    if (!r) throw new HTTPException(404, { message: 'Associazione non trovata' });
    await audit(tx, user, 'associazioni.eliminata', 'associazione', id, null);
  });
}
