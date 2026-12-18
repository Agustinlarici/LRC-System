import { describe, expect, it } from 'vitest';
import { valutaFatturato, type DatiFatturato } from '../fatturato.js';

const d = (x: Partial<DatiFatturato>): DatiFatturato => ({ fatt_importo: 100, fatt_qta: 2, fatt_n_sped: 1, ...x });

describe('confronto con il fatturato', () => {
  it('coincide: unica spedizione, stessa quantita\', importo uguale al totale STR', () => {
    expect(valutaFatturato(2, 100, d({}))).toEqual({ stato: 'coincide', importo: 100, differenza: 0 });
  });
  it('tolleranza di 0,01 euro per gli arrotondamenti; oltre = differisce con la differenza col segno', () => {
    expect(valutaFatturato(2, 100.01, d({})).stato).toBe('coincide');
    expect(valutaFatturato(2, 100.02, d({}))).toEqual({ stato: 'differisce', importo: 100, differenza: -0.02 });
    expect(valutaFatturato(2, 90, d({}))).toEqual({ stato: 'differisce', importo: 100, differenza: 10 });
  });
  it('rumore in virgola mobile di BC (4303.349999999999) non crea differenze', () => {
    expect(valutaFatturato(3, 4303.35, d({ fatt_importo: 4303.349999999999, fatt_qta: 3 })).stato).toBe('coincide');
  });
  it('non fatturato: nessuna riga fattura (quantita 0), senza importo ne differenza', () => {
    expect(valutaFatturato(2, 100, d({ fatt_importo: 0, fatt_qta: 0 }))).toEqual({ stato: 'non_fatturato', importo: null, differenza: null });
  });
  it('parziale: piu spedizioni sulla stessa riga d\'ordine o quantita fatturata diversa da quella spedita; mostra l\'importo ma non confronta', () => {
    expect(valutaFatturato(5, 7172.25, d({ fatt_importo: 90000, fatt_qta: 66, fatt_n_sped: 2 }))).toEqual({ stato: 'parziale', importo: 90000, differenza: null });
    expect(valutaFatturato(2, 100, d({ fatt_qta: 1, fatt_importo: 50 }))).toEqual({ stato: 'parziale', importo: 50, differenza: null });
    expect(valutaFatturato(2, 100, d({ fatt_n_sped: 0 })).stato).toBe('parziale');              // BC non ha restituito il conteggio: non e' sicuro
  });
  it('non letto: colonne NULL (righe vecchie, lettura da BC fallita o riga senza ordine)', () => {
    expect(valutaFatturato(2, 100, { fatt_importo: null, fatt_qta: null, fatt_n_sped: null })).toEqual({ stato: 'non_letto', importo: null, differenza: null });
  });
});
