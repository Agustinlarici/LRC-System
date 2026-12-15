// Catalogo dei componenti per modello: lettura, ricerca nei pedidi e decisioni. La logica di scelta e' in catalogo-base.ts.
// Le scritture di una persona sono sempre «approvate»; quello che trova il programma e' solo una proposta fino all'approvazione.

import { HTTPException } from 'hono/http-exception';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import { compatta, leggiPedidi, riconcilia, type VoceCatalogo } from './catalogo-base.js';

type Tx = typeof db;

export const modelloValido = (m: string): string => {
  const v = String(m ?? '').replace(/\s+/g, '').toUpperCase();
  if (v.length < 2 || v.length > 30) throw new HTTPException(400, { message: 'Scrivi il modello (per esempio F171VS)' });
  return v;
};
export const codiceValido = (c: string): string => {
  const v = compatta(String(c ?? '')).toUpperCase();
  if (!v || v.length > 60) throw new HTTPException(400, { message: 'Scrivi il codice articolo' });
  return v;
};
export const nomeValido = (n: string): string => {
  const v = compatta(String(n ?? ''));
  if (!v || v.length > 200) throw new HTTPException(400, { message: 'Scrivi il nome del componente' });
  return v;
};

export interface VoceElenco extends VoceCatalogo {
  n_commesse: number; esempio: string | null; creato_da: string; deciso_da: string | null; deciso_at: string | null;
}

export async function elencoCatalogo(modello?: string) {
  const m = modello ? modello.replace(/\s+/g, '').toUpperCase() : null;
  const voci = (await db<VoceElenco[]>`
    SELECT id, modello, codice_articolo, nome, origine, stato, nome_proposto, nome_scartato, n_commesse, esempio, creato_da, deciso_da, deciso_at::text
    FROM ferrari_catalogo_componente
    WHERE (${m}::text IS NULL OR modello = ${m})
    ORDER BY modello, codice_articolo`).map(r => ({ ...r, id: Number(r.id) }));
  const modelli = (await db<{ modello: string; n: number }[]>`
    SELECT modello, count(*)::int AS n FROM ferrari_catalogo_componente GROUP BY modello ORDER BY modello`);
  return { voci, modelli };
}

/** Legge i pedidi (Confermato + Forecast) e aggiorna il catalogo: nuove proposte e differenze di nome da approvare. Non tocca quello deciso da una persona. */
export async function cercaNeiPedidi(user: Utente) {
  const righe = await db<{ codice: string; descrizione: string; n: number }[]>`
    SELECT codice_articolo AS codice, descrizione, count(DISTINCT commessa)::int AS n
    FROM prod_order_unified
    WHERE codice_articolo <> '' AND descrizione IS NOT NULL AND descrizione <> ''
    GROUP BY codice_articolo, descrizione
    LIMIT 200000`;
  const { letti, scartati } = leggiPedidi(righe);
  return db.begin(async raw => {
    const tx = raw as unknown as Tx;
    const esistenti = (await tx<VoceCatalogo[]>`
      SELECT id, modello, codice_articolo, nome, origine, stato, nome_proposto, nome_scartato FROM ferrari_catalogo_componente FOR UPDATE`)
      .map(r => ({ ...r, id: Number(r.id) }));
    const ops = riconcilia(esistenti, letti);
    let nuove = 0, differenze = 0;
    for (const o of ops) {
      if (o.tipo === 'nuova') {
        const l = o.letto;
        await tx`
          INSERT INTO ferrari_catalogo_componente (modello, codice_articolo, nome, origine, stato, n_commesse, esempio, creato_da)
          VALUES (${l.modello}, ${l.codice}, ${l.nome}, 'automatica', 'proposta', ${l.n}, ${l.esempio}, ${user.username})
          ON CONFLICT (modello, codice_articolo) DO NOTHING`;
        nuove++;
      } else {
        if (o.nome_proposto) differenze++;
        await tx`
          UPDATE ferrari_catalogo_componente
          SET nome = COALESCE(${o.nome ?? null}, nome), nome_proposto = ${o.nome_proposto}, n_commesse = ${o.n}, esempio = ${o.esempio}
          WHERE id = ${o.id}`;
      }
    }
    const esito = { nuove, differenze, senza_modello: scartati };
    await audit(tx, user, 'catalogo.ricerca', 'catalogo', null, esito);
    return esito;
  });
}

/** Una persona aggiunge (o corregge) una voce: e' approvata subito e l'automatismo non la cambia piu'. */
export async function salvaVoce(user: Utente, input: { modello: string; codice_articolo: string; nome: string }): Promise<number> {
  const modello = modelloValido(input.modello), codice = codiceValido(input.codice_articolo), nome = nomeValido(input.nome);
  return db.begin(async raw => {
    const tx = raw as unknown as Tx;
    const [r] = await tx<{ id: number }[]>`
      INSERT INTO ferrari_catalogo_componente (modello, codice_articolo, nome, origine, stato, creato_da, deciso_da, deciso_at)
      VALUES (${modello}, ${codice}, ${nome}, 'manuale', 'approvata', ${user.username}, ${user.username}, now())
      ON CONFLICT (modello, codice_articolo) DO UPDATE
        SET nome = EXCLUDED.nome, origine = 'manuale', stato = 'approvata', nome_proposto = NULL, nome_scartato = NULL,
            deciso_da = EXCLUDED.deciso_da, deciso_at = now()
      RETURNING id`;
    await audit(tx, user, 'catalogo.salvata', 'catalogo', r!.id, { modello, codice, nome });
    return Number(r!.id);
  });
}

async function leggi(tx: Tx, id: number): Promise<VoceCatalogo> {
  const [r] = await tx<VoceCatalogo[]>`
    SELECT id, modello, codice_articolo, nome, origine, stato, nome_proposto, nome_scartato FROM ferrari_catalogo_componente WHERE id = ${id} FOR UPDATE`;
  if (!r) throw new HTTPException(404, { message: 'Voce non trovata' });
  return { ...r, id: Number(r.id) };
}

/** Cambia modello e/o nome di una voce: diventa «manuale» e approvata. */
export async function modificaVoce(user: Utente, id: number, input: { modello?: string; nome?: string }): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as Tx;
    const v = await leggi(tx, id);
    const modello = input.modello !== undefined ? modelloValido(input.modello) : v.modello;
    const nome = input.nome !== undefined ? nomeValido(input.nome) : v.nome;
    if (modello !== v.modello) {
      const [altra] = await tx<{ id: number }[]>`SELECT id FROM ferrari_catalogo_componente WHERE modello = ${modello} AND codice_articolo = ${v.codice_articolo}`;
      if (altra) throw new HTTPException(409, { message: `Il codice ${v.codice_articolo} c'è già nel modello ${modello}` });
    }
    await tx`
      UPDATE ferrari_catalogo_componente
      SET modello = ${modello}, nome = ${nome}, origine = 'manuale', stato = 'approvata', nome_proposto = NULL, nome_scartato = NULL,
          deciso_da = ${user.username}, deciso_at = now()
      WHERE id = ${id}`;
    await audit(tx, user, 'catalogo.modificata', 'catalogo', id, { modello, nome });
  });
}

/** Approva una proposta, oppure un nome nuovo letto nei pedidi per una voce gia' approvata. */
export async function approvaVoce(user: Utente, id: number): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as Tx;
    const v = await leggi(tx, id);
    if (v.stato === 'proposta') {
      await tx`UPDATE ferrari_catalogo_componente SET stato = 'approvata', deciso_da = ${user.username}, deciso_at = now() WHERE id = ${id}`;
    } else if (v.stato === 'approvata' && v.nome_proposto) {
      await tx`UPDATE ferrari_catalogo_componente SET nome = nome_proposto, nome_proposto = NULL, deciso_da = ${user.username}, deciso_at = now() WHERE id = ${id}`;
    } else throw new HTTPException(409, { message: 'Non c\'è niente da approvare' });
    await audit(tx, user, 'catalogo.approvata', 'catalogo', id, null);
  });
}

/** Scarta una proposta, oppure un nome nuovo proposto per una voce approvata (che non si ripropone). */
export async function scartaVoce(user: Utente, id: number): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as Tx;
    const v = await leggi(tx, id);
    if (v.stato === 'proposta') {
      await tx`UPDATE ferrari_catalogo_componente SET stato = 'rifiutata', deciso_da = ${user.username}, deciso_at = now() WHERE id = ${id}`;
    } else if (v.stato === 'approvata' && v.nome_proposto) {
      await tx`UPDATE ferrari_catalogo_componente SET nome_scartato = nome_proposto, nome_proposto = NULL, deciso_da = ${user.username}, deciso_at = now() WHERE id = ${id}`;
    } else throw new HTTPException(409, { message: 'Non c\'è niente da scartare' });
    await audit(tx, user, 'catalogo.scartata', 'catalogo', id, null);
  });
}

export async function eliminaVoce(user: Utente, id: number): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as Tx;
    const v = await leggi(tx, id);
    await tx`DELETE FROM ferrari_catalogo_componente WHERE id = ${id}`;
    await audit(tx, user, 'catalogo.eliminata', 'catalogo', id, { modello: v.modello, codice: v.codice_articolo });
  });
}
