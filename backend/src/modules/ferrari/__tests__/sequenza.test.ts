import { describe, expect, it } from 'vitest';
import { descriviSequenza, trovaSequenza, type PassoSequenza } from '../sequenza.js';

const passo = (cerca: string[], finestra: number | null = null): PassoSequenza => ({ cerca, finestra });
const testi = (t: string, passi: PassoSequenza[]) => trovaSequenza(t, passi)?.map(c => c.testo) ?? null;

describe('lettore di sequenze', () => {
  it('«PPE1, entro 10 caratteri NERO»: legge la parola trovata', () => {
    expect(testi('VERNICE PPE1 NERO LUCIDO', [passo(['PPE1']), passo(['NERO', 'ROSSO'], 10)])).toEqual(['PPE1', 'NERO']);
    expect(testi('VERNICE PPE1 ROSSO LUCIDO', [passo(['PPE1']), passo(['NERO', 'ROSSO'], 10)])).toEqual(['PPE1', 'ROSSO']);   // ogni colore il suo valore
  });

  it('tre passi: PPE1, entro 10 NERO, entro 10 OPACO', () => {
    const passi = [passo(['PPE1']), passo(['NERO'], 10), passo(['OPACO'], 10)];
    expect(testi('PPE1 NERO OPACO', passi)).toEqual(['PPE1', 'NERO', 'OPACO']);
    expect(testi('PPE1 NERO LUCIDO', passi)).toBeNull();                          // manca l'ultimo passo: la sequenza non c'e'
  });

  it('la parola deve starci TUTTA nella finestra, contando lo spazio che la separa dal passo precedente (come in fatturazione)', () => {
    expect(testi('PPE1 NERO OPACO', [passo(['PPE1']), passo(['NERO OPACO'], 10)])).toBeNull();                 // « NERO OPACO» sono 11 caratteri
    expect(testi('PPE1 NERO OPACO', [passo(['PPE1']), passo(['NERO OPACO'], 11)])).toEqual(['PPE1', 'NERO OPACO']);
  });

  it('fuori finestra non si trova', () => {
    const passi = [passo(['PPE1']), passo(['NERO'], 5)];
    expect(testi('PPE1 NERO', passi)).toEqual(['PPE1', 'NERO']);                  // « NERO» sta in 5 caratteri
    expect(testi('PPE1 VERNICE NERO', passi)).toBeNull();
  });

  it('solo parole intere: PPE10 non e\' PPE1', () => {
    expect(testi('PPE10 NERO', [passo(['PPE1']), passo(['NERO'], 10)])).toBeNull();
  });

  it('maiuscole, accenti e spazi multipli non contano', () => {
    expect(testi('ppe1    nèro', [passo(['PPE1']), passo(['NERO'], 10)])).toEqual(['PPE1', 'NERO']);
  });

  it('a pari posizione vince la parola piu\' lunga: NERO OPACO prima di NERO', () => {
    expect(testi('PPE1 NERO OPACO', [passo(['PPE1']), passo(['NERO', 'NERO OPACO'], 12)])).toEqual(['PPE1', 'NERO OPACO']);
    expect(testi('PPE1 NERO OPACO', [passo(['PPE1']), passo(['NERO OPACO', 'NERO'], 12)])).toEqual(['PPE1', 'NERO OPACO']);   // l'ordine delle alternative non conta
  });

  it('se la prima occorrenza non porta a niente prova le altre', () => {
    expect(testi('PPE1 VERNICE SPECIALE PPE1 NERO', [passo(['PPE1']), passo(['NERO'], 10)])).toEqual(['PPE1', 'NERO']);
  });

  it('senza passi non dice nulla', () => {
    expect(trovaSequenza('PPE1 NERO', [])).toBeNull();
  });

  it('descrizione leggibile', () => {
    expect(descriviSequenza([passo(['PPE1']), passo(['NERO', 'ROSSO'], 10)])).toBe('«PPE1», poi entro 10 caratteri «NERO» o «ROSSO»');
  });
});
