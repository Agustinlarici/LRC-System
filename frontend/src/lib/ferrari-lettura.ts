// «Lettura e controllo»: regole di lettura semplici (una riga = una regola), valori e controllo scheda ↔ ordine.
import { api } from '@/lib/api';

export const MAX_PASSI = 3;
export interface Passo { cerca: string[]; finestra: number | null }

export interface RegolaLettura {
  id?: number; nome: string; attiva: boolean; modello: string;
  passi: Passo[];
  /** Se la sequenza si trova: aggiungi ai componenti la parola letta (passo 1-3, null = l'ultima) oppure un testo fisso. */
  allora: { componenti: string[]; valore: { tipo: 'letta'; passo: number | null } | { tipo: 'fisso'; testo: string } };
  /** Se la PRIMA parola non c'e': aggiungi ai componenti un testo fisso (null = non fare niente). */
  altrimenti: { componenti: string[]; testo: string } | null;
  su_scheda: boolean; su_ordine: boolean;
}

export const letturaApi = {
  elenco: () => api.get<{ regole: RegolaLettura[] }>('/api/ferrari/lettura/regole'),
  salva: (regole: RegolaLettura[]) => api.put<{ regole: RegolaLettura[] }>('/api/ferrari/lettura/regole', { regole: regole.map(r => ({ nome: r.nome, attiva: r.attiva, modello: r.modello, passi: r.passi, allora: r.allora, altrimenti: r.altrimenti, su_scheda: r.su_scheda, su_ordine: r.su_ordine })) }),
};

// Valori: «come si scrive» → «valore unico», per gruppo (es. COLORI). Nelle regole si cerca con «@COLORI».
export interface VoceValore { gruppo: string; alias: string; valore: string }
export const valoriApi = {
  elenco: () => api.get<{ valori: VoceValore[] }>('/api/ferrari/valori'),
  salva: (valori: VoceValore[]) => api.put<{ valori: VoceValore[] }>('/api/ferrari/valori', { valori }),
};

// Controllo scheda ↔ ordine: le stesse regole leggono la scheda e la descrizione degli ordini.
export type EsitoControllo = 'ok' | 'diverso' | 'non_letto' | 'manca' | 'in_piu';
export interface RigaControllo {
  regola: { id: number; nome: string }; componente: string; atteso: string[]; dichiarato: string[]; esito: EsitoControllo; nota?: string;
}
// Lettura della IA (sciolta, senza regole) contro quella delle regole, per componente.
export type EsitoIa = 'concorda' | 'diverso' | 'solo_ia' | 'solo_regole' | 'senza_evidenza';
export interface RigaIa { componente: string; regole: string[]; ia: string[]; esito: EsitoIa; nota: string }
export interface LetturaIa {
  stato: 'assente' | 'senza_componenti' | 'letta'; righe: RigaIa[]; riepilogo: Record<EsitoIa, number>; letta_il?: string;
}

export interface EsitoCommessa {
  commessa: string; modello: string; ordini: { righe: number; con_testo: number }; regole_confrontate: number;
  controllo: RigaControllo[]; riepilogo: Record<EsitoControllo, number>; avvisi: string[]; ia: LetturaIa;
}
export const controlloApi = {
  commessa: (commessa: string) => api.get<EsitoCommessa>(`/api/ferrari/controllo?commessa=${encodeURIComponent(commessa)}`),
};
