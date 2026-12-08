// Ordini produzione: regole assegnate ai componenti e calcolo dei componenti di una commessa (scheda + nota ordine).
// La logica di lettura e di confronto e' in ordini-motore.ts. Del testo degli ordini non esce mai niente: solo i valori letti dalle regole.

import { HTTPException } from 'hono/http-exception';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import { chiaveCommessa, MAX_COMMESSE_STATO } from './ordini-stato.js';
import { applicaRegole, statoCommessa, type ArticoloOrdine, type ComponenteCatalogo, type Regola, type RegolaInput, type RisultatoComponente, type StatoCommessa } from './ordini-motore.js';
import { leggiGruppi } from './valori.js';
import type { Canonico } from './types.js';

interface Riga {
  id: number; nome: string; attiva: boolean; modello: string; etichetta: string; componenti: string[];
  scheda: Regola['scheda']; nota: Regola['nota']; se_no: string | null;
}
const comeRegola = (r: Riga): Regola => ({ ...r, id: Number(r.id) });

export async function elencoRegole(): Promise<Regola[]> {
  return (await db<Riga[]>`
    SELECT id, nome, attiva, modello, etichetta, componenti, scheda, nota, se_no
    FROM ferrari_regola_ordine ORDER BY etichetta, nome, id`).map(comeRegola);
}

export async function creaRegola(user: Utente, r: RegolaInput): Promise<number> {
  return db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    const [x] = await tx<{ id: number }[]>`
      INSERT INTO ferrari_regola_ordine (nome, attiva, modello, etichetta, componenti, scheda, nota, se_no, creato_da)
      VALUES (${r.nome}, ${r.attiva}, ${r.modello}, ${r.etichetta}, ${r.componenti},
              ${r.scheda ? tx.json(r.scheda) : null}, ${r.nota ? tx.json(r.nota) : null}, ${r.se_no}, ${user.username})
      RETURNING id`;
    await audit(tx, user, 'regola_ordine.creata', 'regola_ordine', String(x!.id), { nome: r.nome });
    return Number(x!.id);
  });
}

export async function aggiornaRegola(user: Utente, id: number, r: RegolaInput): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    const res = await tx`
      UPDATE ferrari_regola_ordine SET nome = ${r.nome}, attiva = ${r.attiva}, modello = ${r.modello}, etichetta = ${r.etichetta},
        componenti = ${r.componenti}, scheda = ${r.scheda ? tx.json(r.scheda) : null}, nota = ${r.nota ? tx.json(r.nota) : null},
        se_no = ${r.se_no}, aggiornato_da = ${user.username}, aggiornato_at = now()
      WHERE id = ${id}`;
    if (res.count === 0) throw new HTTPException(404, { message: 'Regola non trovata' });
    await audit(tx, user, 'regola_ordine.modificata', 'regola_ordine', String(id), { nome: r.nome, attiva: r.attiva });
  });
}

export async function eliminaRegola(user: Utente, id: number): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    const res = await tx`DELETE FROM ferrari_regola_ordine WHERE id = ${id}`;
    if (res.count === 0) throw new HTTPException(404, { message: 'Regola non trovata' });
    await audit(tx, user, 'regola_ordine.eliminata', 'regola_ordine', String(id), {});
  });
}

export interface ComponentiCommessa {
  commessa: string; modello: string | null; ha_scheda: boolean; n_ordini: number;
  stato: StatoCommessa; problemi: number; componenti: RisultatoComponente[];
}

/** Componenti letti dalla scheda e dalla nota ordine, per commessa. `regole` si puo' passare (la «prova» usa una regola non ancora salvata). */
export async function componentiCommesse(commesse: readonly string[], regole?: readonly Regola[]): Promise<ComponentiCommessa[]> {
  const lista = [...new Set(commesse.map(x => x.trim()).filter(Boolean))].slice(0, MAX_COMMESSE_STATO);
  if (lista.length === 0) return [];
  const chiavi = [...new Set(lista.map(chiaveCommessa).filter(Boolean))];
  const [schede, righe, cat, gruppi, tutte] = await Promise.all([
    db<{ chiave: string; canonico: Canonico }[]>`
      SELECT DISTINCT ON (ltrim(commessa, '0')) ltrim(commessa, '0') AS chiave, canonico
      FROM ferrari_file
      WHERE ltrim(commessa, '0') = ANY(${chiavi}) AND canonico IS NOT NULL AND stato NOT IN ('QUARANTENA', 'RIFIUTATO', 'SOSTITUITO')
      ORDER BY ltrim(commessa, '0'), caricato_at DESC`,
    db<{ chiave: string; codice: string; testo: string }[]>`
      SELECT ltrim(commessa, '0') AS chiave, codice_articolo AS codice,
             concat_ws(' ', descrizione, descrizione_estesa) AS testo
      FROM prod_order_unified
      WHERE ltrim(commessa, '0') = ANY(${chiavi}) AND codice_articolo <> ''`,
    db<ComponenteCatalogo[]>`
      SELECT modello, codice_articolo AS codice, nome FROM ferrari_catalogo_componente WHERE stato = 'approvata'`,
    leggiGruppi(),
    regole ? Promise.resolve(regole) : elencoRegole(),
  ]);
  const scheda = new Map(schede.map(s => [s.chiave, s.canonico]));
  const perChiave = new Map<string, ArticoloOrdine[]>();
  for (const r of righe) (perChiave.get(r.chiave) ?? perChiave.set(r.chiave, []).get(r.chiave)!).push({ codice: r.codice, testo: r.testo });
  return lista.map(c => {
    const k = chiaveCommessa(c);
    const s = scheda.get(k);
    const articoli = perChiave.get(k) ?? [];
    const comp = applicaRegole(tutte, s?.opzioni ?? [], articoli, cat, s?.header.tipo_matricola.modello ?? null, gruppi);
    const n = new Set(articoli.map(a => a.codice)).size;
    return { commessa: c, modello: s?.header.tipo_matricola.modello ?? null, ha_scheda: !!s, n_ordini: n, ...statoCommessa(n, comp), componenti: comp };
  });
}
