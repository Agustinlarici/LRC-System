import { describe, expect, it } from 'vitest';
import { sigleDelleRegole } from '../ordini-regole.js';
import { applicaRegole, statoCommessa, RegolaSchema, type Regola, type RegolaInput } from '../ordini-motore.js';
import { trovaSequenza, trovaTutte } from '../sequenza.js';
import type { Opzione } from '../types.js';

const opz = (codice: string, valore: string, descrizione = '', libero = ''): Opzione => ({
  riga: 1, sezione: null, codice, descrizione, valore, nota: '',
  blocchi_testo: libero ? [{ n: 1, righe: [1], testo: libero }] : [],
});
const regola = (x: Partial<RegolaInput> & { id: number }): Regola => ({
  ...RegolaSchema.parse({
    nome: 'r', etichetta: 'Colore', componenti: ['Spoiler'], scheda: { sigle: ['AAA1'], leggi: 'valore' },
    nota: { passi: [{ cerca: ['@COLORI'], finestra: null }], tutti: false }, ...x,
  }), id: x.id,
});
const gruppi = new Map([['COLORI', new Map([['ROSSO CORSA', 'ROSSO'], ['ROSSO', 'ROSSO'], ['NERO OPACO', 'NERO'], ['NERO', 'NERO']])]]);
const cat = [{ modello: 'X100', codice: 'ART-1', nome: 'Spoiler' }];
const art = (t: string) => [{ codice: 'ART-1', testo: t }];

describe('motore ordini produzione', () => {
  it('scheda e nota dicono lo stesso (anche scritto diverso) = scheda+nota', () => {
    const r = applicaRegole([regola({ id: 1 })], [opz('AAA1', 'Rosso Corsa')], art('X100-SPOILER ROSSO'), cat, 'X100', gruppi);
    expect(r[0]!.voci[0]).toMatchObject({ origine: 'scheda+nota', scheda: ['ROSSO'] });
  });
  it('colori diversi = non coincide; stato attenzione', () => {
    const r = applicaRegole([regola({ id: 1 })], [opz('AAA1', 'NERO')], art('X100-SPOILER ROSSO'), cat, 'X100', gruppi);
    expect(r[0]!.voci[0]!.origine).toBe('non coincide');
    expect(statoCommessa(1, r)).toEqual({ stato: 'attenzione', problemi: 1 });
  });
  it('solo scheda e solo nota', () => {
    expect(applicaRegole([regola({ id: 1 })], [opz('AAA1', 'NERO')], [], cat, 'X100', gruppi)[0]!.voci[0]!.origine).toBe('solo scheda');
    expect(applicaRegole([regola({ id: 1 })], [], art('X100-SPOILER ROSSO'), cat, 'X100', gruppi)[0]!.voci[0]!.origine).toBe('solo nota');
  });
  it('«Solo se c\'è»: sigla nella scheda e parola nella nota = scheda+nota; «Valore» con la nota che dice solo la sigla = piu\' info in scheda', () => {
    const solo = (leggi: 'presenza' | 'valore') => regola({ id: 1, scheda: { sigle: ['PNTI'], leggi }, nota: { passi: [{ cerca: ['PNTI'], finestra: null }], tutti: false } });
    const scheda = [opz('PNTI', 'ALFA')];
    expect(applicaRegole([solo('presenza')], scheda, art('X100-SPOILER PNTI'), cat, 'X100', gruppi)[0]!.voci[0]!.origine).toBe('scheda+nota');
    expect(applicaRegole([solo('valore')], scheda, art('X100-SPOILER PNTI'), cat, 'X100', gruppi)[0]!.voci[0]!.origine).toBe('piu info scheda');
    // la nota la nomina tre volte (stesso valore): un solo valore, nessun problema
    expect(applicaRegole([solo('presenza')], scheda, [...art('PNTI uno'), ...art('PNTI due'), ...art('PNTI tre')], cat, 'X100', gruppi)[0]!.voci[0]!.origine).toBe('scheda+nota');
    // solo la nota nomina la sigla: resta un problema (cosa detta solo dalla nota)
    expect(applicaRegole([solo('presenza')], [], art('X100-SPOILER PNTI'), cat, 'X100', gruppi)[0]!.voci[0]!.origine).toBe('solo nota');
  });
  describe('varianti della stessa regola (stessa etichetta e stessa sigla di scheda): una riga sola', () => {
    const solo = regola({ id: 1, nota: { passi: [{ cerca: ['PNTI'], finestra: null }], tutti: false } });                                  // la parola sola
    const colore = regola({ id: 2, nota: { passi: [{ cerca: ['PNTI'], finestra: null }, { cerca: ['@COLORI'], finestra: null }], tutti: false } });   // parola + colore
    const altra = regola({ id: 3, nota: { passi: [{ cerca: ['PNTI'], finestra: null }, { cerca: ['OPACO'], finestra: 20 }], tutti: false } });
    const sch = (v: string) => [{ ...opz('AAA1', v) }];
    it('se una variante coincide la riga e\' OK (e le altre non danno errore)', () => {
      const r = applicaRegole([solo, colore, altra], sch('NERO'), art('X100 PNTI NERO'), cat, 'X100', gruppi);
      expect(r[0]!.voci).toHaveLength(1);
      expect(r[0]!.voci[0]).toMatchObject({ origine: 'scheda+nota', scheda: ['NERO'] });
      expect(statoCommessa(1, r)).toEqual({ stato: 'ok', problemi: 0 });
    });
    it('se nessuna trova niente nella nota e\' «manca in nota», da controllare', () => {
      const r = applicaRegole([solo, colore, altra], sch('NERO'), art('X100 ALTRO'), cat, 'X100', gruppi);
      expect(r[0]!.voci).toHaveLength(1);
      expect(r[0]!.voci[0]!.origine).toBe('manca in nota');
      expect(statoCommessa(1, r).problemi).toBe(1);
    });
    it('se la nota dice altro e nessuna variante coincide e\' «non coincide», con quello che hanno letto le varianti', () => {
      const r = applicaRegole([solo, colore, altra], sch('NERO'), art('X100 PNTI ROSSO'), cat, 'X100', gruppi);
      expect(r[0]!.voci).toHaveLength(1);
      expect(r[0]!.voci[0]).toMatchObject({ origine: 'non coincide' });
      expect(r[0]!.voci[0]!.nota.sort()).toEqual(['PNTI', 'ROSSO']);
      expect(statoCommessa(1, r)).toEqual({ stato: 'attenzione', problemi: 1 });
    });
    it('etichetta o sigla diversa: restano righe separate', () => {
      const x = regola({ id: 4, etichetta: 'Altro' });
      const y = regola({ id: 5, scheda: { sigle: ['BBB2'], leggi: 'valore' } });
      expect(applicaRegole([colore, x, y], [opz('AAA1', 'NERO'), opz('BBB2', 'NERO')], art('X100 PNTI NERO'), cat, 'X100', gruppi)[0]!.voci).toHaveLength(3);
    });
  });
  it('senza ordini lo stato e\' «solo scheda»', () => {
    expect(statoCommessa(0, [])).toEqual({ stato: 'solo_scheda', problemi: 0 });
    expect(statoCommessa(2, [])).toEqual({ stato: 'ordini_arrivati', problemi: 0 });   // ordini arrivati ma nessuna regola li ha confrontati: non e' «OK»
  });
  it('«se non lo trova» mette il valore', () => {
    const r = applicaRegole([regola({ id: 1, se_no: 'Standard' })], [], art('X100-SPOILER'), cat, 'X100', gruppi);
    expect(r[0]!.voci[0]).toMatchObject({ origine: 'default', nota: ['STANDARD'] });
  });
  it('una regola va in piu\' componenti; regola spenta o di un altro modello non conta', () => {
    const c2 = [...cat, { modello: 'X100', codice: 'ART-2', nome: 'Paraurti' }];
    const a = [{ codice: 'ART-1', testo: 'ROSSO' }, { codice: 'ART-2', testo: 'NERO' }];
    const r = applicaRegole([regola({ id: 1, componenti: ['spoiler', 'PARAURTI'], scheda: null })], [], a, c2, 'X100', gruppi);
    expect(r.map(x => [x.componente, x.voci[0]!.nota[0]])).toEqual([['Paraurti', 'NERO'], ['Spoiler', 'ROSSO']]);
    expect(applicaRegole([regola({ id: 1, attiva: false })], [opz('AAA1', 'NERO')], [], cat, 'X100', gruppi)).toEqual([]);
    expect(applicaRegole([regola({ id: 1, modello: 'Y200' })], [opz('AAA1', 'NERO')], [], cat, 'X100', gruppi)).toEqual([]);
  });
  it('componente con piu\' valori (livrea): tutti i colori', () => {
    const r = applicaRegole([regola({ id: 1, scheda: null, nota: { passi: [{ cerca: ['@COLORI'], finestra: null }], tutti: true } })],
      [], art('X100-SPOILER NERO OPACO CON BANDE ROSSO CORSA'), cat, 'X100', gruppi);
    expect(r[0]!.voci[0]!.nota).toEqual(['NERO', 'ROSSO']);
  });
  it('la regola deve leggere almeno scheda o nota; «tutti» solo con un passo', () => {
    expect(RegolaSchema.safeParse({ nome: 'x', etichetta: 'y', scheda: null, nota: null }).success).toBe(false);
    expect(RegolaSchema.safeParse({ nome: 'x', etichetta: 'y', nota: { passi: [{ cerca: ['A'], finestra: null }, { cerca: ['B'], finestra: 5 }], tutti: true } }).success).toBe(false);
  });
});

describe('scheda «colori»: colori trovati, altrimenti quello che c\'e\'', () => {
  const rc = (id: number) => regola({ id, scheda: { sigle: ['AAA1'], leggi: 'colori' }, nota: null });
  it('trova i colori nel testo libero', () => {
    const r = applicaRegole([rc(1)], [opz('AAA1', '', '', 'Spoiler rosso corsa e nero')], art('X100-SPOILER'), cat, 'X100', gruppi);
    expect(r[0]!.voci[0]!.scheda).toEqual(expect.arrayContaining(['ROSSO', 'NERO']));
  });
  it('cerca il colore in tutta la riga (anche descrizione e nota) e con «finestra» solo nei primi caratteri', () => {
    const o = { ...opz('AAA1', '', 'Spoiler ROSSO CORSA'), nota: 'poi nero' };
    const lungo = regola({ id: 1, scheda: { sigle: ['AAA1'], leggi: 'colori' }, nota: null });
    expect(applicaRegole([lungo], [o], art('X100-SPOILER'), cat, 'X100', gruppi)[0]!.voci[0]!.scheda).toEqual(expect.arrayContaining(['ROSSO', 'NERO']));
    const corto = regola({ id: 1, scheda: { sigle: ['AAA1'], leggi: 'colori', finestra: 20 }, nota: null });
    expect(applicaRegole([corto], [o], art('X100-SPOILER'), cat, 'X100', gruppi)[0]!.voci[0]!.scheda).toEqual(['ROSSO']);
  });
  it('senza colori riconosciuti mette il testo cosi\' com\'e\'', () => {
    const r = applicaRegole([rc(1)], [opz('AAA1', 'Carbonio lucido')], art('X100-SPOILER'), cat, 'X100', gruppi);
    expect(r[0]!.voci[0]!.scheda).toEqual(['CARBONIO LUCIDO']);
  });
});

describe('marca IA sulle voci', () => {
  it('le discrepanze della IA sulle sigle della regola arrivano nella voce', () => {
    const ia = new Map([['AAA1', ['valore diverso']]]);
    const r = applicaRegole([regola({ id: 1, nota: null })], [opz('AAA1', 'ROSSO')], art('X100-SPOILER'), cat, 'X100', gruppi, ia);
    expect(r[0]!.voci[0]!.ia).toEqual(['valore diverso']);
  });
  it('senza discrepanze non c\'e\' marca', () => {
    const r = applicaRegole([regola({ id: 1, nota: null })], [opz('AAA1', 'ROSSO')], art('X100-SPOILER'), cat, 'X100', gruppi);
    expect(r[0]!.voci[0]!.ia).toBeUndefined();
  });
});

describe('sequenza: prefisso e tutte le occorrenze', () => {
  it('«PARAURT*» legge PARAURTI e PARAURTO ma non una parola che inizia diversamente', () => {
    expect(trovaSequenza('NUOVO PARAURTI ANT', [{ cerca: ['PARAURT*'], finestra: null }])?.[0]?.testo).toBe('PARAURTI');
    expect(trovaSequenza('SOPRAPARAURTI', [{ cerca: ['PARAURT*'], finestra: null }])).toBeNull();
  });
  it('trovaTutte non ripete NERO dentro NERO OPACO', () => {
    expect(trovaTutte('NERO OPACO E ROSSO', { cerca: ['NERO', 'NERO OPACO', 'ROSSO'], finestra: null }).map(c => c.testo)).toEqual(['NERO OPACO', 'ROSSO']);
  });
});

describe('colonne della tabella commesse', () => {
  it('sono le sigle delle regole attive per il modello, senza doppioni e nell\'ordine delle regole', () => {
    const r = [regola({ id: 1, scheda: { sigle: ['AAA1', 'bbb2'], leggi: 'valore' } }), regola({ id: 2, scheda: { sigle: ['BBB2', 'CCC3'], leggi: 'valore' } }),
      regola({ id: 3, attiva: false, scheda: { sigle: ['SPENTA'], leggi: 'valore' } }), regola({ id: 4, modello: 'Y200', scheda: { sigle: ['ALTRO'], leggi: 'valore' } }),
      regola({ id: 5, scheda: null })];
    expect(sigleDelleRegole(r, 'X100')).toEqual(['AAA1', 'BBB2', 'CCC3']);
  });

  describe('«piu info scheda»: stessa sigla, la scheda dice di piu\'', () => {
    const solo = regola({ id: 1, scheda: { sigle: ['PNTI'], leggi: 'valore' }, nota: { passi: [{ cerca: ['PNTI'], finestra: null }], tutti: false } });
    it('la nota nomina solo la sigla e la scheda ha il colore: piu info, non e\' un problema e conta come confermato', () => {
      const r = applicaRegole([solo], [opz('PNTI', 'NERO')], art('X100 PNTI'), cat, 'X100', gruppi);
      expect(r[0]!.voci[0]).toMatchObject({ origine: 'piu info scheda', scheda: ['NERO'], nota: ['PNTI'] });
      expect(statoCommessa(1, r)).toEqual({ stato: 'ok', problemi: 0 });
    });
    it('la nota dice un altro colore: resta non coincide', () => {
      const colore = regola({ id: 2, scheda: { sigle: ['PNTI'], leggi: 'valore' } });   // nota: @COLORI
      const r = applicaRegole([colore], [opz('PNTI', 'NERO')], art('X100 ROSSO'), cat, 'X100', gruppi);
      expect(r[0]!.voci[0]!.origine).toBe('non coincide');
    });
  });

  describe('sigla con valore «SI» (es. HBSA ... SI) con la lettura predefinita', () => {
    const hbsa = (leggi: 'colori' | 'valore') => regola({ id: 1, etichetta: 'HBSA', scheda: { sigle: ['HBSA'], leggi }, nota: { passi: [{ cerca: ['HBSA'], finestra: null }], tutti: false } });
    const scheda = [opz('HBSA', 'SI', 'CAVALLINO+BADGE FERRARI SATIN')];
    it('la scheda ha la sigla e la nota la nomina: scheda+nota (prima: solo nota perche\' la scheda risultava vuota)', () => {
      for (const leggi of ['colori', 'valore'] as const) {
        const r = applicaRegole([hbsa(leggi)], scheda, art('X100 HBSA'), cat, 'X100', gruppi);
        expect(r[0]!.voci[0]!.origine).toBe('scheda+nota');
        expect(statoCommessa(1, r)).toEqual({ stato: 'ok', problemi: 0 });
      }
    });
    it('la scheda ha la sigla e la nota non la nomina: manca in nota (da controllare)', () => {
      const r = applicaRegole([hbsa('colori')], scheda, art('X100 ALTRO'), cat, 'X100', gruppi);
      expect(r[0]!.voci[0]).toMatchObject({ origine: 'manca in nota', scheda: ['SI'] });
    });
    it('valore «EXTRACAMPIONARIO-NOT STANDARD» (es. LI5X = PNT5 WITHOUT NUMBER): la sigla c\'e\', come SI', () => {
      const pnt5 = regola({ id: 1, etichetta: 'PNT5', scheda: { sigle: ['PNT5', 'LI5X'], leggi: 'colori' }, nota: { passi: [{ cerca: ['PNT5'], finestra: null }], tutti: false } });
      const extra = [opz('LI5X', 'EXTRACAMPIONARIO-NOT STANDARD', 'PNT5 WITHOUT NUMBER')];
      expect(applicaRegole([pnt5], extra, art('X100 PNT5'), cat, 'X100', gruppi)[0]!.voci[0]).toMatchObject({ origine: 'scheda+nota', scheda: ['SI'] });
      expect(applicaRegole([pnt5], extra, art('X100 ALTRO'), cat, 'X100', gruppi)[0]!.voci[0]!.origine).toBe('manca in nota');
    });
    it('la sigla non c\'e\' nella scheda ma la nota la nomina: solo nota (resta un problema)', () => {
      const r = applicaRegole([hbsa('colori')], [opz('ALTRA', 'SI')], art('X100 HBSA'), cat, 'X100', gruppi);
      expect(r[0]!.voci[0]!.origine).toBe('solo nota');
    });
    it('la scheda dice SI e la nota un colore: non coincide (non si nasconde)', () => {
      const colore = regola({ id: 2, scheda: { sigle: ['HBSA'], leggi: 'colori' } });   // nota: @COLORI
      const r = applicaRegole([colore], scheda, art('X100 ROSSO'), cat, 'X100', gruppi);
      expect(r[0]!.voci[0]!.origine).toBe('non coincide');
    });
  });

  describe('«colore_da»: la sigla vale SI e il colore sta in un\'altra sigla (es. CECM per i carboni speciali)', () => {
    const g = new Map([['COLORI', new Map([['BLU LUCIDO', 'BLU'], ['BLU', 'BLU'], ['ROSSO', 'ROSSO']])]]);
    const fcwx = (colore_da?: string[]) => regola({ id: 1, etichetta: 'FCWX', scheda: { sigle: ['FCWX'], leggi: 'colori', ...(colore_da ? { colore_da } : {}) },
      nota: { passi: [{ cerca: ['@COLORI'], finestra: null }], tutti: false } });
    const scheda = [opz('FCWX', 'SI', 'FCWS IN CARBONIO SPECIALE'), opz('CECM', 'CARBONIO BLU LUCIDO', 'CARBONIO ESTERNO SPECIALE')];
    it('FCWX = SI prende il colore da CECM e coincide con la nota', () => {
      const r = applicaRegole([fcwx(['CECM'])], scheda, art('X100 FCWS BLU'), cat, 'X100', g);
      expect(r[0]!.voci[0]).toMatchObject({ origine: 'scheda+nota', scheda: ['BLU'], nota: ['BLU'] });
    });
    it('senza colore_da resta SI (come prima)', () => {
      const r = applicaRegole([fcwx()], scheda, art('X100 FCWS BLU'), cat, 'X100', g);
      expect(r[0]!.voci[0]!.scheda).toEqual(['SI']);
    });
    it('la nota dice un altro colore: non coincide', () => {
      const r = applicaRegole([fcwx(['CECM'])], scheda, art('X100 FCWS ROSSO'), cat, 'X100', g);
      expect(r[0]!.voci[0]).toMatchObject({ origine: 'non coincide', scheda: ['BLU'] });
    });
    it('se la sigla ha un colore suo, vale quello e non si guarda CECM', () => {
      const r = applicaRegole([fcwx(['CECM'])], [opz('FCWX', 'ROSSO'), opz('CECM', 'CARBONIO BLU LUCIDO')], art('X100 FCWS ROSSO'), cat, 'X100', g);
      expect(r[0]!.voci[0]).toMatchObject({ origine: 'scheda+nota', scheda: ['ROSSO'] });
    });
    it('piu sigle in colore_da: vale la prima che c\'e\' e ha un colore; se non c\'e\' nessuna resta SI', () => {
      const r = applicaRegole([fcwx(['CECE', 'CECM'])], scheda, art('X100 FCWS BLU'), cat, 'X100', g);
      expect(r[0]!.voci[0]!.scheda).toEqual(['BLU']);
      const senza = applicaRegole([fcwx(['CECE', 'CECM'])], [opz('FCWX', 'SI')], art('X100 FCWS BLU'), cat, 'X100', g);
      expect(senza[0]!.voci[0]!.scheda).toEqual(['SI']);
    });
  });
});
