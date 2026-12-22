// Ordini produzione: regole assegnate ai componenti e calcolo dei componenti di una commessa (scheda + nota ordine).
// La logica di lettura e di confronto e' in ordini-motore.ts. Del testo degli ordini non esce mai niente: solo i valori letti dalle regole.

import { decisioniPer } from './ordini-decisioni.js';
import { iaPerSigla, sigleIgnorate } from './ordini-ia-ignorate.js';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import { leggiCategorie, raggruppa, type Gruppo } from './categorie-base.js';
import { cellaOpzione } from './matrice.js';
import { mappaAlias } from './ordini-alias.js';
import { conSottoSigle, type DaConfermare } from './ordini-sottosigle.js';
import { associazioniApprovate } from './associazioni.js';
import { conosciute, staccaParole } from './ordini-attaccate.js';
import { collapse } from './text.js';
import { chiaveCommessa, MAX_COMMESSE_STATO } from './ordini-stato.js';
import { righeOrdini } from './ordini-sorgente.js';
import { applicaDecisioni, applicaRegole, statoCommessa, type ArticoloOrdine, type ComponenteCatalogo, type Regola, type RegolaInput, type RisultatoComponente, type StatoCommessa } from './ordini-motore.js';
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
  /** Righe d'ordine (codice + testo della nota): solo se richieste (`conArticoli`), per la pagina «Analisi in diretta». */
  articoli?: ArticoloOrdine[];
}

/** Componenti letti dalla scheda e dalla nota ordine, per commessa. `regole` si puo' passare (la «prova» usa una regola non ancora salvata). */
export async function componentiCommesse(commesse: readonly string[], regole?: readonly Regola[], max = MAX_COMMESSE_STATO, conArticoli = false): Promise<ComponentiCommessa[]> {
  const lista = [...new Set(commesse.map(x => x.trim()).filter(Boolean))].slice(0, max);
  if (lista.length === 0) return [];
  const chiavi = [...new Set(lista.map(chiaveCommessa).filter(Boolean))];
  const associazioni = await associazioniApprovate();
  const [schede, righe, cat, gruppi, tutte] = await Promise.all([
    db<{ id: number; chiave: string; canonico: Canonico }[]>`
      SELECT DISTINCT ON (ltrim(commessa, '0')) id, ltrim(commessa, '0') AS chiave, canonico - 'celle' AS canonico   -- senza le celle grezze: non servono e pesano
      FROM ferrari_file
      WHERE ltrim(commessa, '0') = ANY(${chiavi}) AND canonico IS NOT NULL AND stato NOT IN ('QUARANTENA', 'RIFIUTATO', 'SOSTITUITO')
      ORDER BY ltrim(commessa, '0'), caricato_at DESC`,
    righeOrdini(chiavi),
    db<ComponenteCatalogo[]>`
      SELECT modello, codice_articolo AS codice, nome FROM ferrari_catalogo_componente WHERE stato = 'approvata'`,
    leggiGruppi(),
    regole ? Promise.resolve(regole) : elencoRegole(),
  ]);
  const scheda = new Map(schede.map(s => [s.chiave, s.canonico]));
  // Dove la IA legge la scheda in modo diverso dalla VM (discrepanze gia' calcolate dall'analisi di «Programma produzione schede»): non si chiede niente alla IA.
  const discr = schede.length === 0 ? [] : await db<{ file_id: number; discrepanze: { codice: string; tipo: string; dettaglio: string }[] }[]>`
    SELECT DISTINCT ON (j.file_id) j.file_id, r.discrepanze
    FROM ferrari_ia_job j JOIN ferrari_ia_risultato r ON r.job_id = j.id
    WHERE j.file_id = ANY(${schede.map(s => Number(s.id))})
    ORDER BY j.file_id, r.creato_at DESC`;
  const ignorate = new Set(await sigleIgnorate());
  const decisioni = await decisioniPer(chiavi);
  const alias = await mappaAlias();
  const iaPerFile = new Map<number, Map<string, string[]>>();
  for (const d of discr) iaPerFile.set(Number(d.file_id), iaPerSigla(d.discrepanze, ignorate));
  const fileDi = new Map(schede.map(s => [s.chiave, Number(s.id)]));
  const perChiave = new Map<string, ArticoloOrdine[]>();
  const note = conosciute(tutte.flatMap(r => [...(r.scheda?.sigle ?? []), ...(r.nota?.passi.flatMap(p => p.cerca).filter(x => !x.startsWith('@')) ?? [])]), gruppi);
  for (const r of righe) (perChiave.get(r.chiave) ?? perChiave.set(r.chiave, []).get(r.chiave)!).push({ codice: r.codice, testo: staccaParole(r.testo, note) });
  return lista.map(c => {
    const k = chiaveCommessa(c);
    const s = scheda.get(k);
    const articoli = perChiave.get(k) ?? [];
    const modello = s?.header.tipo_matricola.modello ?? '';
    const { opzioni } = conSottoSigle(s?.opzioni ?? [], sigleDelleRegole(tutte, modello), alias);   // anche le sigle scritte dentro un altro testo
    const comp = applicaDecisioni(applicaRegole(tutte, opzioni, articoli, cat, s?.header.tipo_matricola.modello ?? null, gruppi, iaPerFile.get(fileDi.get(k) ?? -1), associazioni), decisioni.get(k) ?? []);
    const n = new Set(articoli.map(a => a.codice)).size;
    return { commessa: c, modello: s?.header.tipo_matricola.modello ?? null, ha_scheda: !!s, n_ordini: n, ...statoCommessa(n, comp), componenti: comp, ...(conArticoli ? { articoli } : {}) };
  });
}

export interface TabellaOrdini {
  modelli: { modello: string; schede: number }[]; modello: string; termini: string[];
  /** Colonne per categoria (stesse categorie di «Programma produzione (schede)»); [] se non ce ne sono. */
  gruppi: Gruppo[];
  /** `ia_diff`: quante differenze VM/IA riguardano sigle che hanno una regola (e non sono ignorate). */
  righe: { id: number; commessa: string; modello: string | null; celle: Record<string, string>; ia_diff: number }[];
  /** Sigle scritte in modo diverso nei testi (es. TML5): si chiede a una persona. Una voce per scrittura, con la prima commessa in cui compare. */
  daConfermare: (DaConfermare & { commessa: string })[];
}

/** Siglas (colonne) usate dalle regole attive per un modello, nell'ordine in cui compaiono. Non dipende dalla configurazione del programma «schede». */
export function sigleDelleRegole(regole: readonly Regola[], modello: string): string[] {
  const m = modello.toUpperCase();
  const out: string[] = [];
  for (const r of regole) {
    if (!r.attiva || !r.scheda) continue;
    const rm = r.modello.toUpperCase();
    if (rm !== '*' && !(m.startsWith(rm) || rm.startsWith(m))) continue;
    for (const s of r.scheda.sigle) { const k = collapse(s); if (k && !out.includes(k)) out.push(k); }
  }
  return out;
}

/** Tabella commesse × siglas di «Ordini produzione»: le colonne sono le siglas lette dalle regole attive, le celle il valore trovato nella scheda. */
export async function tabellaOrdini(modello?: string, q?: string): Promise<TabellaOrdini> {
  const modelli = await db<{ modello: string; schede: number }[]>`
    SELECT modello, count(*)::int AS schede FROM ferrari_file
    WHERE stato NOT IN ('SOSTITUITO', 'QUARANTENA', 'RIFIUTATO') AND modello IS NOT NULL
    GROUP BY modello ORDER BY max(caricato_at) DESC`;
  const scelto = (modello?.trim().toUpperCase() || modelli[0]?.modello) ?? '';
  if (!scelto) return { modelli, modello: '', termini: [], gruppi: [], righe: [], daConfermare: [] };
  const termini = sigleDelleRegole(await elencoRegole(), scelto);
  const schede = await db<{ id: number; canonico: Canonico }[]>`
    SELECT id, canonico - 'celle' AS canonico FROM ferrari_file
    WHERE modello = ${scelto} AND stato NOT IN ('SOSTITUITO', 'QUARANTENA', 'RIFIUTATO') AND canonico IS NOT NULL
    ORDER BY caricato_at DESC, id DESC LIMIT 1000`;
  const cerca = q?.trim();
  const mostrate = (cerca ? schede.filter(s => (s.canonico.header.commessa ?? '').includes(cerca)) : schede).slice(0, 500);
  const discr = mostrate.length === 0 ? [] : await db<{ file_id: number; discrepanze: { codice: string; tipo: string; dettaglio: string }[] }[]>`
    SELECT DISTINCT ON (j.file_id) j.file_id, r.discrepanze
    FROM ferrari_ia_job j JOIN ferrari_ia_risultato r ON r.job_id = j.id
    WHERE j.file_id = ANY(${mostrate.map(s => Number(s.id))})
    ORDER BY j.file_id, r.creato_at DESC`;
  const ignorate = new Set(await sigleIgnorate());
  const conRegola = new Set(termini);
  const diffPerFile = new Map(discr.map(d => [Number(d.file_id),
    [...iaPerSigla(d.discrepanze, ignorate).entries()].reduce((n, [k, v]) => n + (conRegola.has(k) ? v.length : 0), 0)]));
  const alias = await mappaAlias();
  const daConfermare = new Map<string, DaConfermare & { commessa: string }>();
  const righe = mostrate.map(s => {
    const commessa = s.canonico.header.commessa ?? '';
    const sotto = conSottoSigle(s.canonico.opzioni, termini, alias);
    for (const x of sotto.daConfermare) if (!daConfermare.has(x.scritto)) daConfermare.set(x.scritto, { ...x, commessa });
    const celle: Record<string, string> = {};
    for (const t of termini) {
      const o = sotto.opzioni.find(x => collapse(x.codice) === t);   // come nella tabella «schede»: vale la prima voce con quella sigla
      if (!o) continue;
      const dentro = sotto.dentro.get(t);
      celle[t] = dentro ? `${cellaOpzione(o)} (in ${dentro})` : cellaOpzione(o);
    }
    return { id: Number(s.id), commessa, modello: s.canonico.header.tipo_matricola.modello, celle, ia_diff: diffPerFile.get(Number(s.id)) ?? 0 };
  });
  const descrizioni = new Map<string, string>();
  for (const s of schede) for (const o of s.canonico.opzioni) {
    const k = collapse(o.codice);
    if (!descrizioni.has(k) && o.descrizione) descrizioni.set(k, o.descrizione);
  }
  const gruppi = raggruppa(termini, descrizioni, await leggiCategorie(db));
  return { modelli, modello: scelto, termini, gruppi, righe, daConfermare: [...daConfermare.values()] };
}
