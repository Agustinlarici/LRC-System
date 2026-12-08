import { describe, expect, it } from 'vitest';
import { descriviSequenza, trovaSequenza, type Gruppi, type PassoSequenza } from '../sequenza.js';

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

describe('gruppi di valori: «@COLORI» = tutti i modi di scrivere, con il valore unico', () => {
  const gruppi: Gruppi = new Map([['COLORI', new Map([['NERO OPACO', 'NERO OPACO'], ['NERO DS 1250', 'NERO OPACO'], ['BLACK MATT', 'NERO OPACO'], ['ROSSO', 'ROSSO']])]]);
  const passi = [passo(['PPE1']), passo(['@COLORI'], 14)];

  it('ogni modo di scrivere da\' il suo valore unico', () => {
    const c = (t: string) => trovaSequenza(t, passi, gruppi)?.[1];
    expect(c('PPE1 NERO DS 1250')).toMatchObject({ testo: 'NERO DS 1250', valore: 'NERO OPACO' });
    expect(c('PPE1 black matt')).toMatchObject({ testo: 'BLACK MATT', valore: 'NERO OPACO' });
    expect(c('PPE1 ROSSO')).toMatchObject({ testo: 'ROSSO', valore: 'ROSSO' });                  // ogni colore il suo valore
  });

  it('a pari posizione vince il modo di scrivere piu\' lungo, qualunque sia l\'ordine nel gruppo', () => {
    const g: Gruppi = new Map([['C', new Map([['NERO', 'A'], ['NERO DS 1250', 'B']])]]);
    expect(trovaSequenza('PPE1 NERO DS 1250', [passo(['PPE1']), passo(['@C'], 14)], g)?.[1]).toMatchObject({ valore: 'B' });
  });

  it('un gruppo sconosciuto o senza il colore del testo non trova niente (non inventa)', () => {
    expect(trovaSequenza('PPE1 NERO DS 1250', [passo(['PPE1']), passo(['@ALTRO'], 14)], gruppi)).toBeNull();
    expect(trovaSequenza('PPE1 VIOLA', passi, gruppi)).toBeNull();
    expect(trovaSequenza('PPE1 NERO DS 1250', passi)).toBeNull();                                // senza gruppi: nessuna parola
  });

  it('si puo\' mescolare un gruppo e parole singole nello stesso passo; senza valore se la parola non viene dal gruppo', () => {
    expect(trovaSequenza('PPE1 GRIGIO', [passo(['PPE1']), passo(['@COLORI', 'GRIGIO'], 14)], gruppi)?.[1]).toEqual(expect.objectContaining({ testo: 'GRIGIO' }));
    expect(trovaSequenza('PPE1 GRIGIO', [passo(['PPE1']), passo(['@COLORI', 'GRIGIO'], 14)], gruppi)?.[1]?.valore).toBeUndefined();
  });

  it('descrizione leggibile con il gruppo', () => {
    expect(descriviSequenza(passi)).toBe('«PPE1», poi entro 14 caratteri @COLORI');
  });
});

describe('con gruppi grandi resta veloce', () => {
  it('500 modi di scrivere su 300 testi in meno di un secondo', () => {
    const alias = new Map(Array.from({ length: 500 }, (_, i) => [`COLORE ${i} SPECIALE`, `VALORE ${i % 50}`] as [string, string]));
    const gruppi: Gruppi = new Map([['COLORI', alias]]);
    const passi = [passo(['PPE1']), passo(['@COLORI'], 30)];
    const t0 = Date.now();
    let trovati = 0;
    for (let i = 0; i < 300; i++) if (trovaSequenza(`VERNICIATURA PPE1 COLORE ${i} SPECIALE E ALTRO TESTO`, passi, gruppi)) trovati++;
    expect(trovati).toBe(300);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

