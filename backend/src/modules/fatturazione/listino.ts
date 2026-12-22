// Fatturazione: prezzo di listino di BC (tabella Sales Price) per articolo e cliente alla data di spedizione. Puro (senza DB ne' BC), si prova senza BC.
// Come BC: valgono le righe del cliente (o «tutti i clienti») con inizio <= data e fine >= data (data vuota = senza limite); tra quelle vince
// l'inizio piu' recente. Solo righe semplici: senza valuta, quantita' minima o variante (le altre non si sanno applicare: si ignorano).
// Se il listino da' un prezzo, quello sostituisce le regole «Componente» (regole senza passi dell'articolo); negli altri casi restano le regole.

export type StatoListino = 'ok' | 'assente' | 'scaduto' | 'ambiguo';
export interface Listino { stato: StatoListino | null; prezzo: number | null }   // stato null = non letto da BC
export interface EsitoListino { stato: StatoListino; prezzo: number | null }

/** Riga di Sales Price. Le date sono «AAAA-MM-GG» o '' (= senza limite). `tipo`: 0 = cliente, 1 = gruppo clienti, 2 = tutti i clienti. */
export interface RigaListino { tipo: number; codice: string; inizio: string; fine: string; prezzo: number; valuta: string; qtaMinima: number; variante: string }

export const NOME_COMPONENTE = 'Componente';   // la regola sostituita: la colonna resta quella
export const LISTINO_ID = 0;                   // id delle regole applicate da BC (listino e colore): le regole normali hanno id > 0, quelle per fornitore < 0

const codice = (s: string): string => s.trim().toUpperCase();
const prezzo5 = (n: number): number => Math.round(n * 1e5) / 1e5;   // toglie il rumore in virgola mobile (4162.1900000000005)

export function prezzoListino(righe: RigaListino[], cliente: string, data: string): EsitoListino {
  const cli = codice(cliente);
  const semplici = righe.filter(r => !r.valuta && !(r.qtaMinima > 0) && !r.variante
    && ((r.tipo === 0 && codice(r.codice) === cli) || r.tipo === 2));
  if (semplici.length === 0) return { stato: 'assente', prezzo: null };
  const vale = (r: RigaListino) => (!r.inizio || r.inizio <= data) && (!r.fine || r.fine >= data);
  const delCliente = semplici.filter(r => r.tipo === 0 && vale(r));
  const valide = delCliente.length > 0 ? delCliente : semplici.filter(r => r.tipo === 2 && vale(r));   // il prezzo del cliente batte «tutti i clienti»
  if (valide.length === 0) return { stato: 'scaduto', prezzo: null };
  const ultimoInizio = valide.reduce((m, r) => (r.inizio > m ? r.inizio : m), '');
  const prezzi = [...new Set(valide.filter(r => r.inizio === ultimoInizio).map(r => prezzo5(r.prezzo)))];
  return prezzi.length === 1 ? { stato: 'ok', prezzo: prezzi[0]! } : { stato: 'ambiguo', prezzo: null };
}

/** Colonne di fatt_riga -> Listino. */
export const listinoDaRiga = (r: { listino_stato: string | null; listino_prezzo: string | null }): Listino => ({
  stato: (r.listino_stato as StatoListino | null) ?? null,
  prezzo: r.listino_prezzo == null ? null : Number(r.listino_prezzo),
});
