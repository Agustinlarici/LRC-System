// «Lettura e controllo»: regole di lettura semplici (una riga = una regola), valori e controllo scheda ↔ ordine.
import { api } from '@/lib/api';

export const MAX_PASSI = 3;
export interface Passo { cerca: string[]; finestra: number | null }

export interface RegolaLettura {
  id?: number; nome: string; attiva: boolean; modello: string;
  passi: Passo[]; legge: number | null; componenti: string[]; su_scheda: boolean; su_ordine: boolean;
}

export const letturaApi = {
  elenco: () => api.get<{ regole: RegolaLettura[] }>('/api/ferrari/lettura/regole'),
  salva: (regole: RegolaLettura[]) => api.put<{ regole: RegolaLettura[] }>('/api/ferrari/lettura/regole', { regole: regole.map(r => ({ nome: r.nome, attiva: r.attiva, modello: r.modello, passi: r.passi, legge: r.legge, componenti: r.componenti, su_scheda: r.su_scheda, su_ordine: r.su_ordine })) }),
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
export interface EsitoCommessa {
  commessa: string; modello: string; ordini: { righe: number; con_testo: number }; regole_confrontate: number;
  controllo: RigaControllo[]; riepilogo: Record<EsitoControllo, number>; avvisi: string[];
}
export const controlloApi = {
  commessa: (commessa: string) => api.get<EsitoCommessa>(`/api/ferrari/controllo?commessa=${encodeURIComponent(commessa)}`),
};
