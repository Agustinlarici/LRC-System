// Ordini produzione: regole in Excel (stesso schema della fatturazione: una riga = una regola, si scarica, si modifica e si ricarica).
// Colonne: Attiva, Modello, Componenti, Etichetta, Sigle scheda, Cosa leggo, Gruppo colori, Cerca 1-3 con Distanza 1-3, Tutti i valori, Se non lo trova, Nome.
// Stessa regola (modello + etichetta + sigle + parole) gia' presente = si aggiornano componenti, stato e il resto; altrimenti si aggiunge.
import * as XLSX from 'xlsx';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import { pickCol } from '../spma/import-logic.js';
import { RegolaSchema, type Regola, type RegolaInput } from './ordini-motore.js';
import { collapse } from './text.js';

export const MAX_REGOLE_ORDINI = 5000;
export interface EsitoImport { total_rows: number; upserted: number; skipped: number; warnings: string[] }

const str = (v: unknown): string => (v == null ? '' : String(v).trim());
const lista = (t: string): string[] => t.split(/\s*(?:,|;|\bo\b|\|)\s*/i).map(x => x.trim()).filter(Boolean);
const leggiSiNo = (v: unknown, predefinito: boolean): boolean => {
  const t = str(v).toLowerCase();
  if (t === '') return predefinito;
  return !['no', 'n', '0', 'false', 'falso'].includes(t);
};

type Leggi = NonNullable<RegolaInput['scheda']>['leggi'];
const leggiDa = (v: unknown): Leggi => {
  const t = collapse(str(v));
  if (t.includes('COLOR')) return 'colori';
  if (t.includes('DESCR')) return 'descrizione';
  if (t.includes('PRESEN') || t.startsWith('SOLO')) return 'presenza';
  if (t === 'VALORE' || t === 'VALORI') return 'valore';
  return 'colori';   // vuoto o altro = come la schermata: i colori se ci sono, altrimenti il testo (valore e testo libero)
};
const testoLeggi: Record<Leggi, string> = { valore: 'Valore', descrizione: 'Descrizione', presenza: 'Solo se c\'è', colori: 'Colori, altrimenti il testo' };

/** Chiave di una regola: due regole uguali non possono coesistere (il file aggiorna quella che c'e'). */
export function chiaveRegolaOrdine(r: Pick<RegolaInput, 'modello' | 'etichetta' | 'scheda' | 'nota'>): string {
  const sigle = (r.scheda?.sigle ?? []).map(collapse).sort().join(',');
  const passi = (r.nota?.passi ?? []).map(p => `${[...new Set(p.cerca.map(collapse))].sort().join(',')}@${p.finestra ?? ''}`).join('>');
  return `${r.modello.toUpperCase()}|${collapse(r.etichetta)}|${sigle}|${passi}`;
}

export function leggiRegoleOrdiniExcel(buffer: Buffer): { regole: RegolaInput[]; total_rows: number; skipped: number; warnings: string[] } {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const foglio = wb.SheetNames[0] ? wb.Sheets[wb.SheetNames[0]] : undefined;
  const righe = foglio ? XLSX.utils.sheet_to_json<Record<string, unknown>>(foglio, { raw: false, defval: null }) : [];
  if (righe.length === 0) return { regole: [], total_rows: 0, skipped: 0, warnings: ['File vuoto'] };
  const h = Object.keys(righe[0] ?? {});
  const col = {
    attiva: pickCol(h, 'Attiva', 'Attivo'), modello: pickCol(h, 'Modello'), componenti: pickCol(h, 'Componenti', 'Componente'),
    etichetta: pickCol(h, 'Etichetta'), sigle: pickCol(h, 'Sigle scheda', 'Sigle', 'Sigla'), leggi: pickCol(h, 'Cosa leggo', 'Leggi'),
    gruppo: pickCol(h, 'Gruppo colori', 'Gruppo'), finestra: pickCol(h, 'Distanza scheda', 'Distanza colore'), coloreDa: pickCol(h, 'Colore da', 'Colore dalla sigla'), tutti: pickCol(h, 'Tutti i valori', 'Tutti'), seNo: pickCol(h, 'Se non lo trova', 'Se non trova'),
    nome: pickCol(h, 'Nome', 'Nome regola'),
    cerca: [pickCol(h, 'Cerca 1'), pickCol(h, 'Cerca 2'), pickCol(h, 'Cerca 3')],
    dist: [pickCol(h, 'Distanza 1'), pickCol(h, 'Distanza 2'), pickCol(h, 'Distanza 3')],
  };
  if (!col.etichetta) return { regole: [], total_rows: righe.length, skipped: righe.length, warnings: ['Colonna minima mancante: Etichetta'] };

  const regole: RegolaInput[] = [];
  const warnings: string[] = [];
  let skipped = 0;
  righe.forEach((riga, i) => {
    const n = i + 2;   // riga del foglio (la 1 e' l'intestazione)
    const get = (c: string | null) => (c ? riga[c] : null);
    const etichetta = str(get(col.etichetta));
    if (!etichetta) { skipped++; warnings.push(`Riga ${n}: etichetta mancante`); return; }
    const sigle = lista(str(get(col.sigle))).map(x => x.toUpperCase());
    const passi = col.cerca.map((c, k) => {
      const d = parseInt(str(get(col.dist[k] ?? null)), 10);
      return { cerca: lista(str(get(c))), finestra: Number.isInteger(d) && d > 0 ? d : null };
    }).filter(p => p.cerca.length > 0);
    const gruppo = str(get(col.gruppo));
    const ds = parseInt(str(get(col.finestra)), 10);
    const coloreDa = lista(str(get(col.coloreDa))).map(x => x.toUpperCase());
    const candidata = {
      nome: str(get(col.nome)) || etichetta,
      attiva: leggiSiNo(get(col.attiva), true),
      modello: str(get(col.modello)) || '*',
      etichetta,
      componenti: lista(str(get(col.componenti))),
      scheda: sigle.length > 0 ? { sigle, leggi: leggiDa(get(col.leggi)), ...(gruppo ? { gruppo: gruppo.toUpperCase() } : {}), ...(Number.isInteger(ds) && ds > 0 ? { finestra: ds } : {}), ...(coloreDa.length > 0 ? { colore_da: coloreDa } : {}) } : null,
      nota: passi.length > 0 ? { passi, tutti: leggiSiNo(get(col.tutti), false) } : null,
      se_no: str(get(col.seNo)) || null,
    };
    const ok = RegolaSchema.safeParse(candidata);
    if (!ok.success) { skipped++; warnings.push(`Riga ${n}: dati non validi (${ok.error.issues[0]?.message})`); return; }
    regole.push(ok.data);
  });
  return { regole, total_rows: righe.length, skipped, warnings };
}

export async function importaRegoleOrdini(buffer: Buffer, user: Utente): Promise<EsitoImport> {
  const letto = leggiRegoleOrdiniExcel(buffer);
  if (letto.regole.length === 0) return { total_rows: letto.total_rows, upserted: 0, skipped: letto.total_rows, warnings: letto.warnings };
  const esistenti = await db<{ id: number; modello: string; etichetta: string; scheda: RegolaInput['scheda']; nota: RegolaInput['nota'] }[]>`
    SELECT id, modello, etichetta, scheda, nota FROM ferrari_regola_ordine`;
  const perChiave = new Map(esistenti.map(r => [chiaveRegolaOrdine(r), Number(r.id)]));
  const nuove = new Set(letto.regole.map(chiaveRegolaOrdine).filter(k => !perChiave.has(k)));
  if (esistenti.length + nuove.size > MAX_REGOLE_ORDINI) {
    return { total_rows: letto.total_rows, upserted: 0, skipped: letto.total_rows, warnings: [`Superato il massimo di ${MAX_REGOLE_ORDINI} regole: non e' stato caricato nulla`] };
  }
  let upserted = 0, nuoveN = 0;
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    for (const r of letto.regole) {
      const k = chiaveRegolaOrdine(r);
      const id = perChiave.get(k);
      if (id !== undefined) {
        await tx`
          UPDATE ferrari_regola_ordine SET nome = ${r.nome}, attiva = ${r.attiva}, componenti = ${r.componenti}, scheda = ${r.scheda ? tx.json(r.scheda) : null},
            nota = ${r.nota ? tx.json(r.nota) : null}, se_no = ${r.se_no}, aggiornato_da = ${user.username}, aggiornato_at = now() WHERE id = ${id}`;
      } else {
        const [x] = await tx<{ id: number }[]>`
          INSERT INTO ferrari_regola_ordine (nome, attiva, modello, etichetta, componenti, scheda, nota, se_no, creato_da)
          VALUES (${r.nome}, ${r.attiva}, ${r.modello}, ${r.etichetta}, ${r.componenti}, ${r.scheda ? tx.json(r.scheda) : null}, ${r.nota ? tx.json(r.nota) : null}, ${r.se_no}, ${user.username})
          RETURNING id`;
        perChiave.set(k, Number(x!.id));   // due righe uguali nello stesso file: la seconda aggiorna la prima
        nuoveN++;
      }
      upserted++;
    }
    await audit(tx, user, 'regola_ordine.importate', 'regola_ordine', null, { lette: letto.total_rows, caricate: upserted, nuove: nuoveN, saltate: letto.skipped });
  });
  return { total_rows: letto.total_rows, upserted, skipped: letto.skipped, warnings: letto.warnings };
}

export function esportaRegoleOrdini(regole: readonly Regola[]): Buffer {
  const intestazione = ['Attiva', 'Modello', 'Componenti', 'Etichetta', 'Sigle scheda', 'Cosa leggo', 'Gruppo colori', 'Distanza scheda', 'Colore da',
    'Cerca 1', 'Distanza 1', 'Cerca 2', 'Distanza 2', 'Cerca 3', 'Distanza 3', 'Tutti i valori', 'Se non lo trova', 'Nome'];
  const righe = regole.map(r => {
    const p = (i: number) => r.nota?.passi[i];
    return [r.attiva ? 'Sì' : 'No', r.modello, r.componenti.join(', '), r.etichetta, r.scheda?.sigle.join(', ') ?? '', r.scheda ? testoLeggi[r.scheda.leggi] : '', r.scheda?.gruppo ?? '', r.scheda?.finestra ?? '', r.scheda?.colore_da?.join(', ') ?? '',
      p(0)?.cerca.join(', ') ?? '', p(0)?.finestra ?? '', p(1)?.cerca.join(', ') ?? '', p(1)?.finestra ?? '', p(2)?.cerca.join(', ') ?? '', p(2)?.finestra ?? '',
      r.nota?.tutti ? 'Sì' : '', r.se_no ?? '', r.nome];
  });
  const wb = XLSX.utils.book_new();
  const foglio = XLSX.utils.aoa_to_sheet([intestazione, ...righe]);
  foglio['!cols'] = [8, 10, 28, 16, 18, 26, 12, 12, 16, 18, 10, 18, 10, 18, 10, 12, 16, 24].map(wch => ({ wch }));
  XLSX.utils.book_append_sheet(wb, foglio, 'Regole');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
