import { describe, expect, it } from 'vitest';
import { leggiNota, type Regola } from '../ordini-motore.js';

const gruppi = new Map([['COLORI', new Map([['GIALLO PROVA', 'GIALLO']])]]);
const regola: Pick<Regola, 'scheda' | 'nota'> = {
  scheda: { sigle: ['LI05'], leggi: 'colori' },
  nota: { passi: [{ cerca: ['LI05'], finestra: null }, { cerca: ['@COLORI'], finestra: 20 }], tutti: false },
};

describe('sigla attaccata alla parola nella nota ordine', () => {
  it('«LI05GIALLO» si legge come «LI05 GIALLO»', () => expect(leggiNota(regola, ['FINITURE LI05GIALLO PROVA DS 1'], gruppi)).toEqual(['GIALLO']));
  it('una cifra in piu\' e\' un\'altra sigla', () => expect(leggiNota(regola, ['LI050 GIALLO PROVA'], gruppi)).toEqual([]));
  it('staccata continua a funzionare', () => expect(leggiNota(regola, ['LI05 GIALLO PROVA'], gruppi)).toEqual(['GIALLO']));
});
