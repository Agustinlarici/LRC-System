import { describe, expect, it } from 'vitest';
import { prezzoListino, type RigaListino } from '../listino.js';

const r = (x: Partial<RigaListino> & Pick<RigaListino, 'prezzo'>): RigaListino =>
  ({ tipo: 0, codice: 'C558', inizio: '', fine: '', valuta: '', qtaMinima: 0, variante: '', ...x });
const p = (righe: RigaListino[], cliente = 'C558', data = '2026-11-17') => prezzoListino(righe, cliente, data);

describe('prezzo di listino BC alla data di spedizione', () => {
  it('una riga valida: stato ok con il suo prezzo; date vuote = senza limite', () => {
    expect(p([r({ prezzo: 100 })])).toEqual({ stato: 'ok', prezzo: 100 });
    expect(p([r({ prezzo: 100, inizio: '2026-01-01', fine: '2026-12-31' })])).toEqual({ stato: 'ok', prezzo: 100 });
  });
  it('estremi inclusi: vale anche il giorno di inizio e quello di fine', () => {
    expect(p([r({ prezzo: 100, inizio: '2026-11-17' })]).stato).toBe('ok');
    expect(p([r({ prezzo: 100, fine: '2026-11-17' })]).stato).toBe('ok');
  });
  it('storico prezzi senza data di fine: vince l\'inizio piu recente non successivo alla data (caso reale)', () => {
    const storico = [r({ prezzo: 3168.27, inizio: '2026-04-13' }), r({ prezzo: 3168.53, inizio: '2026-11-16' })];
    expect(p(storico, 'C558', '2026-11-17')).toEqual({ stato: 'ok', prezzo: 3168.53 });
    expect(p(storico, 'C558', '2026-09-16')).toEqual({ stato: 'ok', prezzo: 3168.27 });            // spedizione di settembre: il prezzo di allora
    expect(p([r({ prezzo: 0 }), r({ prezzo: 3176.03, inizio: '2026-09-14' })]).prezzo).toBe(3176.03);   // riga a 0 senza date: vince la piu recente
  });
  it('scaduto: ci sono prezzi per il cliente ma nessuno valido a quella data (prima dell\'inizio o dopo la fine)', () => {
    expect(p([r({ prezzo: 100, inizio: '2026-11-18' })])).toEqual({ stato: 'scaduto', prezzo: null });
    expect(p([r({ prezzo: 100, fine: '2026-11-16' })])).toEqual({ stato: 'scaduto', prezzo: null });
  });
  it('assente: nessuna riga, o solo di altri clienti / gruppi clienti', () => {
    expect(p([])).toEqual({ stato: 'assente', prezzo: null });
    expect(p([r({ prezzo: 100, codice: 'C999' })])).toEqual({ stato: 'assente', prezzo: null });
    expect(p([r({ prezzo: 100, tipo: 1, codice: 'C558' })])).toEqual({ stato: 'assente', prezzo: null });
  });
  it('il cliente si confronta senza badare a maiuscole e spazi', () => {
    expect(p([r({ prezzo: 100, codice: ' c558 ' })], 'C558').stato).toBe('ok');
  });
  it('ambiguo: stesso inizio e prezzi diversi; stesso inizio e stesso prezzo no', () => {
    expect(p([r({ prezzo: 100, inizio: '2026-01-01' }), r({ prezzo: 101, inizio: '2026-01-01' })])).toEqual({ stato: 'ambiguo', prezzo: null });
    expect(p([r({ prezzo: 100, inizio: '2026-01-01' }), r({ prezzo: 100, inizio: '2026-01-01' })])).toEqual({ stato: 'ok', prezzo: 100 });
  });
  it('righe con valuta, quantita minima o variante non si sanno applicare: si ignorano', () => {
    expect(p([r({ prezzo: 100, valuta: 'USD' })]).stato).toBe('assente');
    expect(p([r({ prezzo: 100, qtaMinima: 10 })]).stato).toBe('assente');
    expect(p([r({ prezzo: 100, variante: 'V1' })]).stato).toBe('assente');
    expect(p([r({ prezzo: 100 }), r({ prezzo: 50, qtaMinima: 10, inizio: '2026-05-01' })])).toEqual({ stato: 'ok', prezzo: 100 });
  });
  it('«tutti i clienti» vale solo se il cliente non ha un prezzo valido suo', () => {
    const tutti = r({ prezzo: 90, tipo: 2, codice: '' });
    expect(p([tutti]).prezzo).toBe(90);
    expect(p([tutti, r({ prezzo: 100 })]).prezzo).toBe(100);
    expect(p([tutti, r({ prezzo: 100, inizio: '2027-01-01' })]).prezzo).toBe(90);                  // il prezzo del cliente non e' ancora valido
  });
  it('toglie il rumore in virgola mobile del prezzo', () => {
    expect(p([r({ prezzo: 4162.1900000000005 })]).prezzo).toBe(4162.19);
  });
});
