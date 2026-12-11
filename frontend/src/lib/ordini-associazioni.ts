// «Ordini produzione» → Associazioni: sigle della scheda collegate ai componenti del catalogo.
import { api } from '@/lib/api';

export interface Associazione {
  id: number; modello: string; sigla: string; componente: string; stato: 'proposta' | 'approvata' | 'scartata'; origine: 'automatica' | 'manuale';
  n_note: number; n_totale: number; creato_da: string; deciso_da: string | null;
}
export interface EsitoCalcolo { nuove: number; aggiornate: number; tolte: number; componenti: number }

const B = '/api/ferrari/associazioni';
export const associazioniApi = {
  elenco: async () => (await api.get<{ associazioni: Associazione[] }>(B)).associazioni,
  calcola: () => api.post<EsitoCalcolo>(`${B}/calcola`, undefined, 120_000),
  aggiungi: (v: { modello: string; sigla: string; componente: string }) => api.post<{ id: number }>(B, v),
  approva: (id: number) => api.post<{ ok: true }>(`${B}/${id}/approva`),
  scarta: (id: number) => api.post<{ ok: true }>(`${B}/${id}/scarta`),
  elimina: (id: number) => api.delete<{ ok: true }>(`${B}/${id}`),
};
