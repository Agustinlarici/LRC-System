// Catalogo dei componenti: carica o scarica in Excel (una riga = un codice articolo di un modello, con il suo componente).
// Colonne: Codice (articolo), Modello, Componente. Quello che si carica e' approvato subito, come quando una persona lo scrive a mano.
import * as XLSX from 'xlsx';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db/client.js';
import { audit, type Utente } from './service.js';
import { pickCol } from '../spma/import-logic.js';
import { codiceValido, modelloValido, nomeValido } from './catalogo.js';

export const MAX_RIGHE_CATALOGO = 5000;
export interface VoceExcel { modello: string; codice: string; nome: string }
export interface EsitoCatalogo { total_rows: number; upserted: number; skipped: number; nuove: number; aggiornate: number; warnings: string[] }

const str = (v: unknown): string => (v == null ? '' : String(v).trim());
const motivo = (e: unknown): string => (e instanceof HTTPException ? e.message : 'dati non validi');

/** Legge il file: righe valide (l'ultima vince se un codice e' ripetuto nello stesso modello) e avvisi per quelle saltate. */
export function leggiCatalogoExcel(buffer: Buffer): { voci: VoceExcel[]; total_rows: number; skipped: number; warnings: string[] } {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const foglio = wb.SheetNames[0] ? wb.Sheets[wb.SheetNames[0]] : undefined;
  const righe = foglio ? XLSX.utils.sheet_to_json<Record<string, unknown>>(foglio, { raw: false, defval: null }) : [];
  if (righe.length === 0) return { voci: [], total_rows: 0, skipped: 0, warnings: ['File vuoto'] };
  const h = Object.keys(righe[0] ?? {});
  const col = {
    codice: pickCol(h, 'Codice', 'Codice articolo', 'Articolo', 'Cod. articolo'),
    modello: pickCol(h, 'Modello', 'Model'),
    nome: pickCol(h, 'Componente', 'Nome componente', 'Nome', 'Descrizione'),
  };
  const mancanti = [['Codice', col.codice], ['Modello', col.modello], ['Componente', col.nome]].filter(([, c]) => !c).map(([n]) => n);
  if (mancanti.length > 0) return { voci: [], total_rows: righe.length, skipped: righe.length, warnings: [`Colonne mancanti: ${mancanti.join(', ')}`] };

  const perChiave = new Map<string, VoceExcel>();
  const warnings: string[] = [];
  let skipped = 0;
  righe.forEach((riga, i) => {
    const n = i + 2;   // riga del foglio (la 1 e' l'intestazione)
    const g = (c: string | null) => (c ? riga[c] : null);
    if (!str(g(col.codice)) && !str(g(col.modello)) && !str(g(col.nome))) { skipped++; return; }   // riga vuota
    try {
      const v = { modello: modelloValido(str(g(col.modello))), codice: codiceValido(str(g(col.codice))), nome: nomeValido(str(g(col.nome))) };
      const k = `${v.modello}|${v.codice}`;
      if (perChiave.has(k)) warnings.push(`Riga ${n}: ${v.codice} (${v.modello}) è ripetuto nel file: vale l'ultima riga`);
      perChiave.set(k, v);
    } catch (e) { skipped++; warnings.push(`Riga ${n}: ${motivo(e)}`); }
  });
  return { voci: [...perChiave.values()], total_rows: righe.length, skipped, warnings };
}

export async function importaCatalogoExcel(buffer: Buffer, user: Utente): Promise<EsitoCatalogo> {
  const letto = leggiCatalogoExcel(buffer);
  if (letto.total_rows > MAX_RIGHE_CATALOGO) {
    return { total_rows: letto.total_rows, upserted: 0, skipped: letto.total_rows, nuove: 0, aggiornate: 0, warnings: [`Troppe righe (massimo ${MAX_RIGHE_CATALOGO}): non è stato caricato nulla`] };
  }
  if (letto.voci.length === 0) return { total_rows: letto.total_rows, upserted: 0, skipped: letto.total_rows, nuove: 0, aggiornate: 0, warnings: letto.warnings };
  let nuove = 0, aggiornate = 0;
  await db.begin(async raw => {
    const tx = raw as unknown as typeof db;
    for (const v of letto.voci) {
      // come quando una persona lo scrive a mano: approvata subito, l'automatismo non la cambia piu'
      const [r] = await tx<{ nuova: boolean }[]>`
        INSERT INTO ferrari_catalogo_componente (modello, codice_articolo, nome, origine, stato, creato_da, deciso_da, deciso_at)
        VALUES (${v.modello}, ${v.codice}, ${v.nome}, 'manuale', 'approvata', ${user.username}, ${user.username}, now())
        ON CONFLICT (modello, codice_articolo) DO UPDATE
          SET nome = EXCLUDED.nome, origine = 'manuale', stato = 'approvata', nome_proposto = NULL, nome_scartato = NULL,
              deciso_da = EXCLUDED.deciso_da, deciso_at = now()
        RETURNING (xmax = 0) AS nuova`;
      if (r?.nuova) nuove++; else aggiornate++;
    }
    await audit(tx, user, 'catalogo.importato', 'catalogo', null, { lette: letto.total_rows, nuove, aggiornate, saltate: letto.skipped });
  });
  return { total_rows: letto.total_rows, upserted: nuove + aggiornate, skipped: letto.skipped, nuove, aggiornate, warnings: letto.warnings };
}

/** Le voci approvate, nello stesso formato che si puo' ricaricare. */
export async function esportaCatalogoExcel(): Promise<Buffer> {
  const voci = await db<{ modello: string; codice_articolo: string; nome: string }[]>`
    SELECT modello, codice_articolo, nome FROM ferrari_catalogo_componente WHERE stato = 'approvata' ORDER BY modello, codice_articolo`;
  const foglio = XLSX.utils.aoa_to_sheet([['Codice', 'Modello', 'Componente'], ...voci.map(v => [v.codice_articolo, v.modello, v.nome])]);
  foglio['!cols'] = [18, 12, 40].map(wch => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, foglio, 'Catalogo');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
