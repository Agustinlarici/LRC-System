// Fatturazione: incremento di prezzo per il colore, letto da BC. Puro (senza DB ne' BC), si prova senza BC.
// COLORINCREM dice quanto costa (importo) ogni coppia famiglia/colore per articolo; FAMILYCOLOR dice quando un colore vale:
// la parola chiave deve comparire nella descrizione, la data di spedizione deve stare tra inizio e fine (vuota = senza limite)
// e tra piu' colori vince la priorita' PIU' BASSA. Se il colore e' deciso, sostituisce le regole «Colore» dell'articolo;
// negli altri casi (assente, nessun colore, ambiguo, non letto) valgono le regole come prima.

export type StatoColore = 'ok' | 'assente' | 'nessun_colore' | 'ambiguo';
export interface Colore { stato: StatoColore | null; prezzo: number | null; codice: string | null }   // stato null = non letto da BC
export interface EsitoColore { stato: StatoColore; prezzo: number | null; codice: string | null }

/** Una riga di LSA_COLORINCREM: importo del colore (famiglia/colore) per l'articolo. */
export interface IncrementoColore { famiglia: string; colore: string; importo: number }
/** Una riga di LSA_FAMILYCOLOR. Date «AAAA-MM-GG» o '' (= senza limite). */
export interface FamigliaColore { famiglia: string; colore: string; inizio: string; fine: string; parolaChiave: string; priorita: number }
export type FamiglieColore = Map<string, FamigliaColore[]>;   // chiave: chiaveFamiglia(famiglia, colore)

export const NOME_COLORE = 'Colore';   // nome della regola sostituita: la colonna resta quella

const codice = (s: string): string => s.trim().toUpperCase();
const importo5 = (n: number): number => Math.round(n * 1e5) / 1e5;
export const chiaveFamiglia = (famiglia: string, colore: string): string => `${codice(famiglia)}|${codice(colore)}`;
/** Una regola e' di colore se il nome comincia per «Colore» (es. «Colore», «Colore RAL»). */
export const eRegolaColore = (nome: string): boolean => /^COLORE(\s|$)/.test(codice(nome).replace(/\s+/g, ' '));

export function prezzoColore(incrementi: IncrementoColore[], famiglie: FamiglieColore, descrizione: string, data: string): EsitoColore {
  if (incrementi.length === 0) return { stato: 'assente', prezzo: null, codice: null };
  const testo = codice(descrizione).replace(/\s+/g, ' ');
  const candidati: { codice: string; importo: number; priorita: number }[] = [];
  for (const inc of incrementi) {
    const righe = (famiglie.get(chiaveFamiglia(inc.famiglia, inc.colore)) ?? []).filter(f => {
      const k = codice(f.parolaChiave).replace(/\s+/g, ' ');
      return k !== '' && testo.includes(k) && (!f.inizio || f.inizio <= data) && (!f.fine || f.fine >= data);
    });
    if (righe.length > 0) candidati.push({ codice: `${codice(inc.famiglia)}/${codice(inc.colore)}`, importo: importo5(inc.importo), priorita: Math.min(...righe.map(f => f.priorita)) });
  }
  if (candidati.length === 0) return { stato: 'nessun_colore', prezzo: null, codice: null };
  const migliore = Math.min(...candidati.map(c => c.priorita));
  const vincenti = candidati.filter(c => c.priorita === migliore);
  const importi = [...new Set(vincenti.map(c => c.importo))];
  return importi.length === 1
    ? { stato: 'ok', prezzo: importi[0]!, codice: vincenti[0]!.codice }
    : { stato: 'ambiguo', prezzo: null, codice: vincenti.map(c => c.codice).sort().join(' | ') };
}

/** Colonne di fatt_riga -> Colore. */
export const coloreDaRiga = (r: { colore_stato: string | null; colore_prezzo: string | null; colore_codice: string | null }): Colore => ({
  stato: (r.colore_stato as StatoColore | null) ?? null,
  prezzo: r.colore_prezzo == null ? null : Number(r.colore_prezzo),
  codice: r.colore_codice,
});
