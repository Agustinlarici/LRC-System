// Catalogo dei componenti per modello: tipi e chiamate verso /api/ferrari/catalogo.
import { api } from '@/lib/api';

export interface VoceCatalogo {
  id: number; modello: string; codice_articolo: string; nome: string;
  origine: 'manuale' | 'automatica'; stato: 'proposta' | 'approvata' | 'rifiutata';
  nome_proposto: string | null; n_commesse: number; esempio: string | null;
}
export interface ElencoCatalogo { voci: VoceCatalogo[]; modelli: { modello: string; n: number }[] }
export interface EsitoRicerca { nuove: number; differenze: number; senza_modello: number }

const B = '/api/ferrari/catalogo';
export const catalogoApi = {
  elenco: (modello = '') => api.get<ElencoCatalogo>(`${B}${modello ? `?modello=${encodeURIComponent(modello)}` : ''}`),
  ricerca: () => api.post<EsitoRicerca>(`${B}/ricerca`, undefined, 120_000),
  aggiungi: (v: { modello: string; codice_articolo: string; nome: string }) => api.post<{ id: number }>(B, v),
  modifica: (id: number, v: { modello?: string; nome?: string }) => api.patch<{ ok: true }>(`${B}/${id}`, v),
  approva: (id: number) => api.post<{ ok: true }>(`${B}/${id}/approva`),
  scarta: (id: number) => api.post<{ ok: true }>(`${B}/${id}/scarta`),
  elimina: (id: number) => api.delete<{ ok: true }>(`${B}/${id}`),
};
