// «Ordini produzione» → Prezzi (prova): regole di prezzo e confronto con la fatturazione attuale (che non si modifica).
import { api } from '@/lib/api';

export interface Condizione { etichetta: string; valori: string[] }
export interface RegolaPrezzo {
  id: number; nome: string; attiva: boolean; article_code: string; componente: string | null; condizioni: Condizione[]; prezzo: number;
}
export type RegolaPrezzoInput = Omit<RegolaPrezzo, 'id'>;

export type StatoConfronto = 'uguale' | 'diverso' | 'senza_dati';
export interface RigaConfronto {
  shipment_id: string; line_no: number; shipment_date: string | null; commessa: string; article_code: string; quantity: number;
  attuale: { prezzo: number; regole: string[] }; nuovo: { prezzo: number; regole: string[] };
  stato: StatoConfronto; da_controllare: boolean;
}
export interface RiepilogoConfronto {
  righe: number; uguali: number; diverse: number; senza_dati: number; da_controllare: number;
  totale_attuale: number; totale_nuovo: number; troncato: boolean;
}

const B = '/api/ferrari/prezzi';
export const prezziApi = {
  regole: async () => (await api.get<{ regole: RegolaPrezzo[] }>(`${B}/regole`)).regole,
  crea: (r: RegolaPrezzoInput) => api.post<{ id: number }>(`${B}/regole`, r),
  salva: (id: number, r: RegolaPrezzoInput) => api.put<{ ok: true }>(`${B}/regole/${id}`, r),
  elimina: (id: number) => api.delete<{ ok: true }>(`${B}/regole/${id}`),
  confronto: (f: { from?: string; to?: string; commessa?: string; tutte?: boolean }) => {
    const p = new URLSearchParams();
    if (f.from) p.set('from', f.from);
    if (f.to) p.set('to', f.to);
    if (f.commessa) p.set('commessa', f.commessa);
    if (f.tutte) p.set('solo', 'tutte');
    return api.get<{ riepilogo: RiepilogoConfronto; righe: RigaConfronto[] }>(`${B}/confronto?${p.toString()}`, 120_000);
  },
};
export const euro = (n: number): string => n.toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
