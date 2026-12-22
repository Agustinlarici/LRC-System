// «Ordini produzione»: tabella delle commesse (schede gia' lette dal programma) con lo stato degli ordini.
import { api } from '@/lib/api';

export interface RigaCommessa {
  /** differenze VM/IA sulle sigle che hanno una regola */
  ia_diff?: number;
  id: number; commessa: string; modello: string | null; celle: Record<string, string>;
}
export interface TabellaCommesse {
  modelli: { modello: string; schede: number }[]; modello: string; termini: string[]; righe: RigaCommessa[];
  gruppi?: { categoria: string | null; termini: string[] }[];   // colonne per categoria ([] se non ce ne sono)
  /** Sigle scritte in modo diverso dentro un testo (es. TML5): da confermare. */
  daConfermare?: SiglaDaConfermare[];
}
export interface SiglaDaConfermare { scritto: string; suggeriti: string[]; dentro: string; frase: string; commessa: string }

export const aliasApi = {
  elenco: async () => (await api.get<{ alias: { scritto: string; sigla: string | null }[] }>('/api/ferrari/ordini-alias')).alias,
  decidi: (scritto: string, sigla: string | null) => api.post<{ ok: true }>('/api/ferrari/ordini-alias', { scritto, sigla }),
  annulla: (scritto: string) => api.delete<{ ok: true }>(`/api/ferrari/ordini-alias/${encodeURIComponent(scritto)}`),
};

export const commesseApi = {
  tabella: (modello = '', q = '') =>
    api.get<TabellaCommesse>(`/api/ferrari/ordini-tabella?modello=${encodeURIComponent(modello)}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  /** commessa → quanti articoli hanno gli ordini (0 = non ancora arrivati). */
  ordini: async (commesse: string[]) =>
    commesse.length === 0 ? {} as Record<string, number>
      : (await api.get<{ ordini: Record<string, number> }>(`/api/ferrari/ordini-stato?commesse=${encodeURIComponent(commesse.join(','))}`)).ordini,
  /** Elimina la scheda per sempre (anche in «Programma produzione (schede)»). */
  elimina: (id: number) => api.delete<{ ok: true }>(`/api/ferrari/ordini-schede/${id}`),
};

/** Siglas per cui «IA ≠ lettura» non si segnala. */
export const iaSigleApi = {
  elenco: async () => (await api.get<{ sigle: string[] }>('/api/ferrari/ordini-ia-sigle')).sigle,
  ignora: (sigla: string) => api.post<{ sigla: string }>('/api/ferrari/ordini-ia-sigle', { sigla }),
  segui: (sigla: string) => api.delete<{ ok: true }>(`/api/ferrari/ordini-ia-sigle/${encodeURIComponent(sigla)}`),
};
