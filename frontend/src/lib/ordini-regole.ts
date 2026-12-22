// «Ordini produzione»: regole assegnate ai componenti, valori (colori e varianti) e componenti letti per commessa.
import { api } from '@/lib/api';

export interface PassoNota { cerca: string[]; finestra: number | null }
export interface Regola {
  id: number; nome: string; attiva: boolean; modello: string; etichetta: string; componenti: string[];
  scheda: { sigle: string[]; leggi: 'valore' | 'descrizione' | 'presenza' | 'colori'; gruppo?: string; finestra?: number | null; colore_da?: string[] } | null;
  nota: { passi: PassoNota[]; tutti: boolean } | null;
  se_no: string | null;
}
export type RegolaInput = Omit<Regola, 'id'>;

export type Origine = 'scheda+nota' | 'piu info scheda' | 'solo scheda' | 'manca in nota' | 'solo nota' | 'non coincide' | 'default';
/** Una persona ha scelto quale dei due vale (scheda o nota). Non cambia i dati: scheda, nota e origine restano quelli letti. */
export interface DecisioneVoce { id: number; scelta: 'scheda' | 'nota'; da: string; at: string }
export interface VoceComponente { etichetta: string; scheda: string[]; nota: string[]; origine: Origine; regola: number; ia?: string[]; decisione?: DecisioneVoce }
/** Le differenze su cui si puo' decidere (come nel server). */
export const DECIDIBILI: readonly Origine[] = ['non coincide', 'solo nota', 'manca in nota', 'piu info scheda'];
export interface RisultatoComponente { componente: string; codici: string[]; voci: VoceComponente[] }
export interface ComponentiCommessa {
  commessa: string; modello: string | null; ha_scheda: boolean; n_ordini: number;
  stato: 'solo_scheda' | 'ordini_arrivati' | 'ok' | 'attenzione'; problemi: number; componenti: RisultatoComponente[];
  /** Righe d'ordine (solo con `conTesti`). */
  articoli?: { codice: string; testo: string }[];
}
export interface Valore { gruppo: string; alias: string; valore: string }

const B = '/api/ferrari';
export const regoleApi = {
  elenco: async () => (await api.get<{ regole: Regola[] }>(`${B}/regole-ordini`)).regole,
  crea: (r: RegolaInput) => api.post<{ id: number }>(`${B}/regole-ordini`, r),
  salva: (id: number, r: RegolaInput) => api.put<{ ok: true }>(`${B}/regole-ordini/${id}`, r),
  elimina: (id: number) => api.delete<{ ok: true }>(`${B}/regole-ordini/${id}`),
  prova: (regola: RegolaInput, commessa: string) => api.post<ComponentiCommessa>(`${B}/regole-ordini/prova`, { regola, commessa }),
  valori: async () => (await api.get<{ valori: Valore[] }>(`${B}/valori`)).valori,
  decidi: (d: { commessa: string; componente: string; etichetta: string; scheda: string[]; nota: string[]; scelta: 'scheda' | 'nota' }) => api.post<{ ok: true }>(`${B}/ordini-decisioni`, d),
  annullaDecisione: (id: number) => api.delete<{ ok: true }>(`${B}/ordini-decisioni/${id}`),
  salvaValori: async (valori: Valore[]) => (await api.put<{ valori: Valore[] }>(`${B}/valori`, { valori })).valori,
  /** `conTesti`: aggiunge le righe d'ordine di ogni commessa (max 5 commesse). */
  componenti: async (commesse: string[], conTesti = false) =>
    commesse.length === 0 ? [] as ComponentiCommessa[]
      : (await api.get<{ commesse: ComponentiCommessa[] }>(`${B}/ordini-componenti?commesse=${encodeURIComponent(commesse.join(','))}${conTesti ? '&testi=1' : ''}`)).commesse,
};

export const ETICHETTA_ORIGINE: Record<Origine, string> = {
  'scheda+nota': 'scheda + nota', 'piu info scheda': 'più info in scheda', 'solo scheda': 'solo scheda', 'manca in nota': 'manca nella nota', 'solo nota': 'solo nota', 'non coincide': 'non coincide', default: 'valore predefinito',
};
