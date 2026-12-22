import { describe, expect, it } from 'vitest';
import { conSottoSigle } from '../ordini-sottosigle.js';
import type { Opzione } from '../types.js';

const riga = (codice: string, testo: string) =>
  ({ codice, descrizione: '', valore: 'SI', nota: '', blocchi_testo: testo ? [{ n: 0, righe: [], testo }] : [] }) as unknown as Opzione;

const livr = riga('LIVR', 'LIVREA COME DA IMMAGINI TML5 IN GRIGIO. VEDI IMMAGINE');
const sigle = ['LIVR', 'TML05', 'TML15'];

describe('sigle scritte dentro il testo di un\'altra', () => {
  it('TML5 non si assegna da sola: si chiede (e LIVREA non e\' LIVR)', () => {
    const r = conSottoSigle([livr], sigle);
    expect(r.opzioni).toHaveLength(1);
    expect(r.daConfermare).toEqual([expect.objectContaining({ scritto: 'TML5', suggeriti: ['TML05', 'TML15'], dentro: 'LIVR' })]);
  });
  it('dopo la risposta la sigla compare, con la riga da cui viene', () => {
    const r = conSottoSigle([livr], sigle, new Map([['TML5', 'TML05']]));
    expect(r.opzioni.map(o => o.codice)).toEqual(['LIVR', 'TML05']);
    expect(r.dentro.get('TML05')).toBe('LIVR');
    expect(r.daConfermare).toEqual([]);
  });
  it('«non e\' una sigla»: non si chiede piu\'', () => {
    const r = conSottoSigle([livr], sigle, new Map([['TML5', null]]));
    expect(r.opzioni).toHaveLength(1);
    expect(r.daConfermare).toEqual([]);
  });
  it('scritta giusta: compare subito; con una riga propria il testo non conta', () => {
    expect(conSottoSigle([riga('LIVR', 'CON TML05 IN ROSSO')], sigle).dentro.get('TML05')).toBe('LIVR');
    expect(conSottoSigle([riga('LIVR', 'CON TML05'), riga('TML05', '')], sigle).opzioni).toHaveLength(2);
  });
  it('la frase con la sigla se ne va da LIVR, le altre restano', () => {
    const testo = 'LIVREA ISO TML5 DA VERNICIARE IN BIANCO COD.VERN 226027. VEDERE IMMAGINI. LIVREA SU END CUP IN ROSSO. VEDERE IMMAGINI.';
    const r = conSottoSigle([riga('LIVR', testo)], ['LIVR', 'TML05'], new Map([['TML5', 'TML05']]));
    const di = (c: string) => r.opzioni.find(o => o.codice === c)!.blocchi_testo.map(b => b.testo).join(' ');
    expect(di('TML05')).toBe('LIVREA ISO TML5 DA VERNICIARE IN BIANCO COD.VERN 226027. VEDERE IMMAGINI.');
    expect(di('LIVR')).toBe('LIVREA SU END CUP IN ROSSO. VEDERE IMMAGINI.');
  });
});
