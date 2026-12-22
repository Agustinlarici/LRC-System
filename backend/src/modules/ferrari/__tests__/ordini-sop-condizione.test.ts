import { describe, expect, it } from 'vitest';
import { ricava } from '../sop-base.js';

const scheda = (...codici: string[]) => codici.map(codice => ({ codice, valore: 'SI' }));
const post = { tipo: 'sigle' as const, sigle: ['SPCF', 'CEMP se SPCF'], base: 'PUR', unisci: '/' };

describe('SOP: sigla che conta solo se ce n\'e\' un\'altra', () => {
  it('senza SPCF il CEMP non interessa: valore base', () => expect(ricava(scheda('CEMP'), post).valore).toBe('PUR'));
  it('con SPCF si vedono tutte e due', () => expect(ricava(scheda('CEMP', 'SPCF'), post).valore).toBe('SPCF/CEMP'));
  it('con etichetta', () => expect(ricava(scheda('CEMP', 'SPCF'), { ...post, sigle: ['CEMP=OPACO se SPCF'] }).valore).toBe('OPACO'));
});
