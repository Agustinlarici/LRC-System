// Ordini produzione → Prezzi (prova): regole di prezzo (CRUD) e confronto con la fatturazione attuale.
// SOLA LETTURA sulla fatturazione: legge fatt_riga / fatt_regola / fatt_gruppo / fatt_regola_forn e riusa le sue funzioni di calcolo senza modificarle.
// Permesso: 'fatturazione' (i prezzi non si vedono con il solo permesso delle schede).

import { HTTPException } from 'hono/http-exception';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import { indicizza, normalizza, type Gruppi, type Passo, type Regola as RegolaFatt } from '../fatturazione/regole-base.js';
import { listinoDaRiga } from '../fatturazione/listino.js';
import { coloreDaRiga } from '../fatturazione/colore.js';
import { calcolaRiga, type RegolaForn } from '../fatturazione/regole-forn.js';
import { componentiCommesse } from './ordini-regole.js';
import { calcolaPrezzoNuovo, confrontaPrezzi, type RegolaPrezzo, type RegolaPrezzoInput, type StatoConfronto } from './prezzi-base.js';

type Tx = typeof db;
const arrotonda = (n: number): number => Math.round(n * 100) / 100;

interface Riga {
  id: number; nome: string; attiva: boolean; article_code: string; componente: string | null;
  condizioni: RegolaPrezzo['condizioni']; prezzo: string;
}
const comeRegola = (r: Riga): RegolaPrezzo => ({ ...r, id: Number(r.id), prezzo: Number(r.prezzo) });

export async function elencoRegolePrezzo(): Promise<RegolaPrezzo[]> {
  return (await db<Riga[]>`
    SELECT id, nome, attiva, article_code, componente, condizioni, prezzo::text
    FROM ferrari_regola_prezzo ORDER BY article_code, nome, id`).map(comeRegola);
}

export async function creaRegolaPrezzo(user: Utente, r: RegolaPrezzoInput): Promise<number> {
  return db.begin(async raw => {
    const tx = raw as unknown as Tx;
    const [x] = await tx<{ id: number }[]>`
      INSERT INTO ferrari_regola_prezzo (nome, attiva, article_code, componente, condizioni, prezzo, creato_da)
      VALUES (${r.nome}, ${r.attiva}, ${r.article_code}, ${r.componente}, ${tx.json(r.condizioni)}, ${r.prezzo}, ${user.username})
      RETURNING id`;
    await audit(tx, user, 'regola_prezzo.creata', 'regola_prezzo', String(x!.id), { nome: r.nome });
    return Number(x!.id);
  });
}

export async function aggiornaRegolaPrezzo(user: Utente, id: number, r: RegolaPrezzoInput): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as Tx;
    const res = await tx`
      UPDATE ferrari_regola_prezzo SET nome = ${r.nome}, attiva = ${r.attiva}, article_code = ${r.article_code}, componente = ${r.componente},
        condizioni = ${tx.json(r.condizioni)}, prezzo = ${r.prezzo}, aggiornato_da = ${user.username}, aggiornato_at = now()
      WHERE id = ${id}`;
    if (res.count === 0) throw new HTTPException(404, { message: 'Regola non trovata' });
    await audit(tx, user, 'regola_prezzo.modificata', 'regola_prezzo', String(id), { nome: r.nome, attiva: r.attiva });
  });
}

export async function eliminaRegolaPrezzo(user: Utente, id: number): Promise<void> {
  await db.begin(async raw => {
    const tx = raw as unknown as Tx;
    const res = await tx`DELETE FROM ferrari_regola_prezzo WHERE id = ${id}`;
    if (res.count === 0) throw new HTTPException(404, { message: 'Regola non trovata' });
    await audit(tx, user, 'regola_prezzo.eliminata', 'regola_prezzo', String(id), {});
  });
}

// ─── Confronto con la fatturazione attuale ────────────────────────────────────

export const MAX_RIGHE_CONFRONTO = 3000;

export interface FiltroConfronto { from?: string; to?: string; commessa?: string; solo?: 'diverse' | 'tutte' }
export interface RigaConfronto {
  shipment_id: string; line_no: number; shipment_date: string | null; commessa: string; article_code: string; quantity: number;
  attuale: { prezzo: number; regole: string[] }; nuovo: { prezzo: number; regole: string[] };
  stato: StatoConfronto; da_controllare: boolean;
}
export interface RiepilogoConfronto {
  righe: number; uguali: number; diverse: number; senza_dati: number; da_controllare: number;
  totale_attuale: number; totale_nuovo: number; troncato: boolean;
}

interface RigaDespacho { shipment_id: string; line_no: number; shipment_date: string | null; article_code: string; quantity: string; commessa: string; descrizione: string; fornitori: string; listino_stato: string | null; listino_prezzo: string | null; colore_stato: string | null; colore_prezzo: string | null; colore_codice: string | null }

export async function confrontoPrezzi(f: FiltroConfronto): Promise<{ riepilogo: RiepilogoConfronto; righe: RigaConfronto[] }> {
  const like = (v: string) => '%' + v.replace(/[%_\\]/g, m => '\\' + m) + '%';
  const despachi = await db<RigaDespacho[]>`
    SELECT shipment_id, line_no, shipment_date::text, article_code, quantity::text, commessa, descrizione, fornitori, listino_stato, listino_prezzo::text, colore_stato, colore_prezzo::text, colore_codice
    FROM fatt_riga
    WHERE customer_account IN (SELECT conto FROM fatt_conto)
      ${f.from ? db`AND shipment_date >= ${f.from}` : db``}
      ${f.to ? db`AND shipment_date <= ${f.to}` : db``}
      ${f.commessa ? db`AND commessa ILIKE ${like(f.commessa)}` : db``}
    ORDER BY shipment_date DESC NULLS LAST, shipment_id DESC, line_no
    LIMIT ${MAX_RIGHE_CONFRONTO + 1}`;
  const troncato = despachi.length > MAX_RIGHE_CONFRONTO;
  const righeDb = despachi.slice(0, MAX_RIGHE_CONFRONTO);

  // Fatturazione attuale: sola lettura, stesse query e stesso calcolo della pagina Fatturazione.
  const [regoleF, gruppiF, regoleForn, regoleNuove] = await Promise.all([
    db<{ id: string; nome: string; attiva: boolean; article_code: string; prezzo: string; condizioni: { passi: Passo[] }[] }[]>`
      SELECT id, nome, attiva, article_code, prezzo::text, condizioni FROM fatt_regola ORDER BY article_code, id`,
    db<{ nome: string; parole: string[] }[]>`SELECT nome, parole FROM fatt_gruppo ORDER BY nome`,
    db<{ id: string; nome: string; attiva: boolean; marca: string; article_code: string; fornitore: string; prezzo: string }[]>`
      SELECT id, nome, attiva, marca, article_code, fornitore, prezzo::text FROM fatt_regola_forn ORDER BY marca, article_code, fornitore`,
    elencoRegolePrezzo(),
  ]);
  const regole: RegolaFatt[] = regoleF.map(r => ({ id: Number(r.id), nome: r.nome, attiva: r.attiva, article_code: r.article_code, prezzo: Number(r.prezzo), passi: r.condizioni[0]?.passi ?? [] }));
  const forn: RegolaForn[] = regoleForn.map(r => ({ ...r, id: Number(r.id), prezzo: Number(r.prezzo) }));
  const gruppi: Gruppi = new Map(gruppiF.map(x => [normalizza(x.nome), x.parole]));
  const perArticolo = indicizza(regole);

  // Componenti per commessa (scheda + nota ordine), a blocchi.
  const commesse = [...new Set(righeDb.map(r => r.commessa).filter(Boolean))];
  const perCommessa = new Map<string, Awaited<ReturnType<typeof componentiCommesse>>[number]>();
  for (let i = 0; i < commesse.length; i += 400) {
    for (const c of await componentiCommesse(commesse.slice(i, i + 400))) perCommessa.set(c.commessa, c);
  }

  const out: RigaConfronto[] = righeDb.map(r => {
    const q = Number(r.quantity);
    const att = calcolaRiga(r.descrizione, r.article_code, r.fornitori, perArticolo(r.article_code), gruppi, forn, listinoDaRiga(r), coloreDaRiga(r));
    const nuovo = calcolaPrezzoNuovo(r.article_code, perCommessa.get(r.commessa)?.componenti ?? [], regoleNuove);
    return {
      shipment_id: r.shipment_id, line_no: r.line_no, shipment_date: r.shipment_date, commessa: r.commessa, article_code: r.article_code, quantity: q,
      attuale: { prezzo: att.totale, regole: att.applicate.map(a => a.nome) }, nuovo: { prezzo: nuovo.totale, regole: nuovo.applicate.map(a => a.nome) },
      stato: confrontaPrezzi(att.totale, nuovo), da_controllare: nuovo.da_controllare,
    };
  });
  const riepilogo: RiepilogoConfronto = {
    righe: out.length, uguali: out.filter(x => x.stato === 'uguale').length, diverse: out.filter(x => x.stato === 'diverso').length,
    senza_dati: out.filter(x => x.stato === 'senza_dati').length, da_controllare: out.filter(x => x.da_controllare).length,
    totale_attuale: arrotonda(out.reduce((s, x) => s + x.attuale.prezzo * x.quantity, 0)),
    totale_nuovo: arrotonda(out.reduce((s, x) => s + x.nuovo.prezzo * x.quantity, 0)), troncato,
  };
  return { riepilogo, righe: f.solo === 'tutte' ? out : out.filter(x => x.stato !== 'uguale') };
}
