// «Ordini produzione»: tabella delle commesse (schede gia' lette dal programma) con lo stato degli ordini.
import { api } from '@/lib/api';

export interface RigaCommessa {
  id: number; commessa: string; modello: string | null; celle: Record<string, string>;
}
export interface TabellaCommesse {
  modelli: { modello: string; schede: number }[]; modello: string; termini: string[]; righe: RigaCommessa[];
}

export const commesseApi = {
  tabella: (modello = '', q = '') =>
    api.get<TabellaCommesse>(`/api/ferrari/ordini-tabella?modello=${encodeURIComponent(modello)}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  /** commessa → quanti articoli hanno gli ordini (0 = non ancora arrivati). */
  ordini: async (commesse: string[]) =>
    commesse.length === 0 ? {} as Record<string, number>
      : (await api.get<{ ordini: Record<string, number> }>(`/api/ferrari/ordini-stato?commesse=${encodeURIComponent(commesse.join(','))}`)).ordini,
};

export interface SchedaEsclusa { id: number; commessa: string | null; modello: string | null; filename: string; escluso_at: string; escluso_da: string | null; motivo: string | null }

/** Schede escluse solo da «Ordini produzione» (lo stato della scheda non cambia). */
export const escluseApi = {
  elenco: async () => (await api.get<{ escluse: SchedaEsclusa[] }>('/api/ferrari/ordini-schede/escluse')).escluse,
  escludi: (id: number, motivo: string) => api.post<{ ok: true }>(`/api/ferrari/ordini-schede/${id}/escludi`, { motivo }),
  ripristina: (id: number) => api.post<{ ok: true }>(`/api/ferrari/ordini-schede/${id}/ripristina`),
};
