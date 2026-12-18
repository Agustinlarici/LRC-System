// Ordini produzione: controllo con il SOP. Stesso funzionamento di «Controllo SOP» di Programma produzione (schede), ma il valore di ogni
// colonna si ricava dai componenti delle regole nuove (tutti i valori letti dalla scheda, uniti con «/»; se non c'e' niente, il valore base).
// Tabelle proprie (ordini_sop_*). Lettura dell'Excel e confronto delle celle sono le stesse funzioni pure di sop-base.ts.

import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import {
  confrontaCella, confrontaColore, leggiSop, REGOLE_SUGGERITE, rigaConDati, ricava, SopError,
  type Differenza, type EsitoCella, type RigaSop, type StatoColonna,
} from './sop-base.js';
import { componentiCommesse } from './ordini-regole.js';
import { chiaveCommessa } from './ordini-stato.js';
import { collapse } from './text.js';
import type { RisultatoComponente } from './ordini-motore.js';
import type { Opzione } from './types.js';

const MAX_IMPORT_CONSERVATI = 5;
const MAX_DIFFERENZE = 20000;
// Ogni blocco rilegge gli ordini (la vista prod_order_unified si scorre tutta ogni volta): pochi blocchi grandi, non tanti piccoli
const BLOCCO = 1000;
const UNISCI = '/';

// ─── Regole delle colonne ─────────────────────────────────────────────────────

const Nome = z.string().trim().min(1).max(60);
export const RegolaColonnaSchema = z.discriminatedUnion('tipo', [
  // come nel vecchio SOP: sigle della scheda (con valore base) e colore
  z.object({ colonna: Nome, tipo: z.literal('sigle'), sigle: z.array(z.string().trim().min(1).max(60)).max(200), base: z.string().trim().max(40), unisci: z.string().max(3) }),
  z.object({ colonna: Nome, tipo: z.literal('colore'), codici: z.array(z.string().trim().min(1).max(30)).max(40), extra: z.string().trim().max(40) }),
  z.object({ colonna: Nome, tipo: z.literal('componente'), componente: z.string().trim().min(1).max(80), base: z.string().trim().max(40) }),
  z.object({ colonna: Nome, tipo: z.literal('mercato'), mappa: z.record(z.string().max(60), z.string().max(60)) }),
]);
export type RegolaColonna = z.infer<typeof RegolaColonnaSchema>;

export async function leggiRegoleColonne(): Promise<RegolaColonna[]> {
  const righe = await db<{ colonna: string; tipo: string; parametri: Record<string, unknown> }[]>`
    SELECT colonna, tipo, parametri FROM ordini_sop_colonna ORDER BY ordine, colonna`;
  const out: RegolaColonna[] = [];
  for (const r of righe) {
    const p = RegolaColonnaSchema.safeParse({ colonna: r.colonna, tipo: r.tipo, ...r.parametri });
    if (p.success) out.push(p.data);
  }
  return out;
}

const parametri = (r: RegolaColonna): Record<string, unknown> => { const { colonna: _c, tipo: _t, ...resto } = r; return resto; };

export async function salvaRegoleColonne(user: Utente, regole: RegolaColonna[]): Promise<number> {
  const nomi = regole.map(r => r.colonna.toUpperCase());
  if (new Set(nomi).size !== nomi.length) throw new HTTPException(400, { message: 'Una colonna ha piu\' di una regola' });
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    await tx`DELETE FROM ordini_sop_colonna`;
    for (const [i, r] of regole.entries()) {
      await tx`INSERT INTO ordini_sop_colonna (colonna, ordine, tipo, parametri) VALUES (${r.colonna}, ${i}, ${r.tipo}, ${tx.json(parametri(r) as never)})`;
    }
    await audit(tx, user, 'ordini_sop.regole_salvate', 'ordini_sop', null, { colonne: regole.length });
  });
  return regole.length;
}

/**
 * Come nel vecchio SOP: le regole suggerite (ANT = PACF/PUR, CODINI = EXAB/EXAT...) per le colonne che non ne hanno una; poi, per le colonne ancora
 * senza regola che hanno lo stesso nome di un componente del catalogo, la regola «componente». Ritorna quante.
 */
export async function aggiungiRegoleSuggerite(user: Utente): Promise<number> {
  const imp = (await elencoImport())[0];
  const attuali = await leggiRegoleColonne();
  const usate = new Set(attuali.map(r => collapse(r.colonna)));
  const nuove: RegolaColonna[] = REGOLE_SUGGERITE
    .filter(r => !usate.has(collapse(r.colonna))).map(({ ordine: _o, ...r }) => r as RegolaColonna);
  for (const r of nuove) usate.add(collapse(r.colonna));
  const nomi = await db<{ nome: string }[]>`SELECT DISTINCT nome FROM ferrari_catalogo_componente WHERE stato = 'approvata'`;
  const perNome = new Map(nomi.map(n => [collapse(n.nome), n.nome]));
  for (const col of imp?.colonne ?? []) {
    const k = collapse(col);
    const comp = perNome.get(k);
    if (comp && !usate.has(k)) { nuove.push({ colonna: col, tipo: 'componente', componente: comp, base: '' }); usate.add(k); }
  }
  if (nuove.length === 0) return 0;
  await salvaRegoleColonne(user, [...attuali, ...nuove]);
  return nuove.length;
}

// ─── Valore di una colonna ────────────────────────────────────────────────────

/** Tutti i valori letti dalla scheda per il componente (o, se la regola non ha trovato niente, il suo «se non lo trova»), uniti con «/». Senza valori: il valore base. */
export function valoreComponente(componenti: readonly RisultatoComponente[], nome: string, base: string): string {
  const c = componenti.find(x => collapse(x.componente) === collapse(nome));
  const valori = (c?.voci ?? []).flatMap(v => (v.scheda.length > 0 ? v.scheda : v.origine === 'default' ? v.nota : []));
  const unici = [...new Set(valori.map(v => v.trim()).filter(Boolean))];
  return unici.length > 0 ? unici.join(UNISCI) : base;
}

// ─── Caricamento del SOP ──────────────────────────────────────────────────────

export interface ImportSop { id: number; filename: string; colonne: string[]; righe: number; con_dati: number; caricato_da: string | null; caricato_at: Date }

export async function importaSop(user: Utente, filename: string, buf: Buffer): Promise<ImportSop> {
  let foglio;
  try { foglio = leggiSop(buf); } catch (e) {
    if (e instanceof SopError) throw new HTTPException(400, { message: e.message });
    throw e;
  }
  const nome = filename.replace(/[\\/]/g, '_').slice(0, 200) || 'SOP.xlsx';
  return db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    const [imp] = await tx<ImportSop[]>`
      INSERT INTO ordini_sop_import (filename, colonne, righe, con_dati, caricato_da)
      VALUES (${nome}, ${tx.json(foglio.colonne as never)}, ${foglio.righe.length}, ${foglio.conDati}, ${user.username})
      RETURNING id::int AS id, filename, colonne, righe, con_dati, caricato_da, caricato_at`;
    for (let i = 0; i < foglio.righe.length; i += 2000) {
      const blocco = foglio.righe.slice(i, i + 2000);
      await tx`
        INSERT INTO ordini_sop_riga (import_id, commessa, valori)
        SELECT ${imp!.id}, t.c, t.v::jsonb FROM unnest(${blocco.map(r => r.commessa)}::text[], ${blocco.map(r => JSON.stringify(r.valori))}::text[]) AS t(c, v)`;
    }
    await tx`DELETE FROM ordini_sop_import WHERE id NOT IN (SELECT id FROM ordini_sop_import ORDER BY id DESC LIMIT ${MAX_IMPORT_CONSERVATI})`;
    await audit(tx, user, 'ordini_sop.caricato', 'ordini_sop', imp!.id, { filename: nome, righe: foglio.righe.length, con_dati: foglio.conDati });
    return imp!;
  });
}

export const elencoImport = () => db<ImportSop[]>`
  SELECT id::int AS id, filename, colonne, righe, con_dati, caricato_da, caricato_at FROM ordini_sop_import ORDER BY id DESC LIMIT 10`;

// ─── Differenze gia' viste ────────────────────────────────────────────────────

export interface ChiaveDifferenza { commessa: string; colonna: string; sop: string; vm: string }
const chiaveDifferenza = (d: ChiaveDifferenza) => [d.commessa, d.colonna, d.sop, d.vm].join('\u0000');

export const MAX_NOTA = 500;
interface Visto { da: string | null; at: string; nota: string | null }

async function leggiViste(): Promise<Map<string, Visto>> {
  const righe = await db<{ commessa: string; colonna: string; sop: string; vm: string; visto_da: string | null; visto_at: Date; nota: string | null }[]>`
    SELECT commessa, colonna, sop, vm, visto_da, visto_at, nota FROM ordini_sop_visto`;
  return new Map(righe.map(r => [chiaveDifferenza(r), { da: r.visto_da, at: r.visto_at.toISOString(), nota: r.nota }]));
}

/**
 * Segna come viste (o torna «da vedere») le differenze indicate. Ritorna quante ne ha cambiate.
 * `nota` (cosa e' successo): se c'e' si salva (anche su una differenza gia' vista, cosi' si corregge); vuota = si toglie; senza `nota` (undefined) quella esistente resta.
 */
export async function segnaViste(user: Utente, differenze: ChiaveDifferenza[], viste: boolean, nota?: string): Promise<number> {
  if (differenze.length === 0) return 0;
  const testo = nota === undefined ? undefined : nota.trim().slice(0, MAX_NOTA) || null;
  const unici = [...new Map(differenze.map(d => [chiaveDifferenza(d), d])).values()];
  return db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    let n = 0;
    for (let i = 0; i < unici.length; i += 500) {
      const blocco = unici.slice(i, i + 500);
      const arr = (k: keyof ChiaveDifferenza) => blocco.map(d => d[k]);
      const r = viste
        ? testo === undefined
          ? await tx`
              INSERT INTO ordini_sop_visto (commessa, colonna, sop, vm, visto_da)
              SELECT t.c, t.col, t.s, t.v, ${user.username} FROM unnest(${arr('commessa')}::text[], ${arr('colonna')}::text[], ${arr('sop')}::text[], ${arr('vm')}::text[]) AS t(c, col, s, v)
              ON CONFLICT DO NOTHING RETURNING 1`
          : await tx`
              INSERT INTO ordini_sop_visto (commessa, colonna, sop, vm, visto_da, nota)
              SELECT t.c, t.col, t.s, t.v, ${user.username}, ${testo} FROM unnest(${arr('commessa')}::text[], ${arr('colonna')}::text[], ${arr('sop')}::text[], ${arr('vm')}::text[]) AS t(c, col, s, v)
              ON CONFLICT (commessa, colonna, sop, vm) DO UPDATE SET nota = EXCLUDED.nota RETURNING 1`
        : await tx`
            DELETE FROM ordini_sop_visto v USING unnest(${arr('commessa')}::text[], ${arr('colonna')}::text[], ${arr('sop')}::text[], ${arr('vm')}::text[]) AS t(c, col, s, vv)
            WHERE v.commessa = t.c AND v.colonna = t.col AND v.sop = t.s AND v.vm = t.vv RETURNING 1`;
      n += r.length;
    }
    if (n > 0) await audit(tx, user, viste ? 'ordini_sop.viste' : 'ordini_sop.da_rivedere', 'ordini_sop', null, { differenze: n, con_nota: !!testo });
    return n;
  });
}

// ─── Confronto ────────────────────────────────────────────────────────────────

interface SchedaCommessa { file_id: number; opzioni: Pick<Opzione, 'codice' | 'valore'>[] }

export async function confrontoSop(importId?: number) {
  const [imp] = importId === undefined
    ? await db<ImportSop[]>`SELECT id::int AS id, filename, colonne, righe, con_dati, caricato_da, caricato_at FROM ordini_sop_import ORDER BY id DESC LIMIT 1`
    : await db<ImportSop[]>`SELECT id::int AS id, filename, colonne, righe, con_dati, caricato_da, caricato_at FROM ordini_sop_import WHERE id = ${importId}`;
  if (!imp) throw new HTTPException(404, { message: 'Carica prima l\'Excel del SOP' });
  const regole = (await leggiRegoleColonne()).filter(r => imp.colonne.includes(r.colonna));
  const righe: RigaSop[] = (await db<{ commessa: string; valori: Record<string, string> }[]>`
    SELECT commessa, valori FROM ordini_sop_riga WHERE import_id = ${imp.id} ORDER BY commessa`).filter(rigaConDati);

  const colonne = new Map<string, StatoColonna>(regole.map(r => [r.colonna, { colonna: r.colonna, ok: 0, diverso: 0, solo_sop: 0, solo_vm: 0 }]));
  const differenze: Differenza[] = [];
  const nonCaricate: string[] = [];
  const viste = await leggiViste();
  let confrontate = 0, tutteOk = 0, conDifferenze = 0, senzaRegolaMercato = 0, vedute = 0;
  const serveOpzioni = regole.some(r => r.tipo !== 'componente');   // sigle, colore e mercato leggono le opzioni della scheda
  const serveComponenti = regole.some(r => r.tipo === 'componente');   // il calcolo dei componenti (regole, ordini) pesa: solo se una regola lo usa

  for (let i = 0; i < righe.length; i += BLOCCO) {
    const blocco = righe.slice(i, i + BLOCCO);
    const chiavi = [...new Set(blocco.map(r => chiaveCommessa(r.commessa)).filter(Boolean))];
    const calcolate = new Map((serveComponenti ? await componentiCommesse(blocco.map(r => r.commessa), undefined, BLOCCO) : []).map(c => [chiaveCommessa(c.commessa), c]));
    // la scheda (le opzioni per sigle/colore/mercato e il collegamento): la stessa che usano le regole, cioe' l'ultima valida della commessa
    const schede = new Map<string, SchedaCommessa>();
    if (regole.length > 0) {
      const trovate = await db<{ id: number; chiave: string; opzioni: SchedaCommessa['opzioni'] | null }[]>`
        SELECT DISTINCT ON (ltrim(commessa, '0')) id, ltrim(commessa, '0') AS chiave, ${serveOpzioni ? db`canonico->'opzioni'` : db`NULL::jsonb`} AS opzioni
        FROM ferrari_file
        WHERE ltrim(commessa, '0') = ANY(${chiavi}) AND canonico IS NOT NULL AND stato NOT IN ('QUARANTENA', 'RIFIUTATO', 'SOSTITUITO') AND escluso_ordini_at IS NULL
        ORDER BY ltrim(commessa, '0'), caricato_at DESC`;
      for (const t of trovate) schede.set(t.chiave, { file_id: Number(t.id), opzioni: t.opzioni ?? [] });
    }
    for (const riga of blocco) {
      const k = chiaveCommessa(riga.commessa);
      const calc = calcolate.get(k);
      const scheda = schede.get(k);
      if (!scheda || (serveComponenti && !calc?.ha_scheda)) { nonCaricate.push(riga.commessa); continue; }
      confrontate++;
      const nuoveDiff: Differenza[] = [];
      for (const r of regole) {
        const sop = riga.valori[r.colonna] ?? '';
        let vm: string; let nota: 'senza_regola' | undefined; let esito: EsitoCella;
        if (r.tipo === 'componente') { vm = valoreComponente(calc?.componenti ?? [], r.componente, r.base); esito = confrontaCella(sop, vm); }
        else {
          const v = ricava(scheda.opzioni, r);
          vm = v.valore; nota = v.nota;
          esito = r.tipo === 'colore' ? confrontaColore(sop, v.candidati ?? [], r.extra) : confrontaCella(sop, vm);
        }
        colonne.get(r.colonna)![esito]++;
        if (nota === 'senza_regola') senzaRegolaMercato++;
        if (esito !== 'ok') nuoveDiff.push({ commessa: riga.commessa, file_id: scheda.file_id, colonna: r.colonna, sop, vm, tipo: esito, ...(nota ? { nota } : {}) });
      }
      if (nuoveDiff.length === 0) tutteOk++; else conDifferenze++;
      for (const d of nuoveDiff) {
        const v = viste.get(chiaveDifferenza(d));
        if (v) vedute++;
        if (differenze.length < MAX_DIFFERENZE) differenze.push(v ? { ...d, visto: v } : d);
      }
    }
  }
  const conRegola = new Set(regole.map(r => r.colonna));
  return {
    import: imp,
    riepilogo: {
      righe_sop: imp.righe, con_dati: righe.length, confrontate, non_caricate: nonCaricate.length, tutte_ok: tutteOk, con_differenze: conDifferenze,
      differenze_totali: [...colonne.values()].reduce((a, c) => a + c.diverso + c.solo_sop + c.solo_vm, 0), mercato_senza_regola: senzaRegolaMercato,
      viste: vedute,
    },
    colonne: [...colonne.values()],
    colonne_senza_regola: imp.colonne.filter(c => !conRegola.has(c)),
    differenze,
    troncato: differenze.length >= MAX_DIFFERENZE,
    non_caricate: nonCaricate.slice(0, 500),
    regole_mancanti: regole.length === 0,
  };
}
