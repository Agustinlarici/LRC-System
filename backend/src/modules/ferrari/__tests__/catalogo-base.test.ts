import { describe, it, expect } from 'vitest';
import { leggiDescrizione, leggiPedidi, riconcilia, type VoceCatalogo } from '../catalogo-base.js';

describe('leggiDescrizione', () => {
  it('separa modello e nome', () => {
    expect(leggiDescrizione('F171VS-PARAURTI ANTERIORE CARB. OPACO')).toEqual({ modello: 'F171VS', nome: 'PARAURTI ANTERIORE CARB. OPACO' });
    expect(leggiDescrizione('  f171 - SPOILER   TERZO STOP ')).toEqual({ modello: 'F171', nome: 'SPOILER TERZO STOP' });
  });
  it('scarta quello che non sembra un modello o non ha nome', () => {
    expect(leggiDescrizione('SPOILER TERZO STOP CS')).toBeNull();
    expect(leggiDescrizione('CS-SPOILER')).toBeNull();       // senza cifre: non e' un modello
    expect(leggiDescrizione('F171VS-')).toBeNull();
    expect(leggiDescrizione('')).toBeNull();
  });
});

describe('leggiPedidi', () => {
  it('per ogni codice sceglie la lettura piu\' frequente e conta i codici illeggibili', () => {
    const r = leggiPedidi([
      { codice: 'a1', descrizione: 'F171VS-SPOILER', n: 2 },
      { codice: 'a1', descrizione: 'F171VS-SPOILER NUOVO', n: 5 },
      { codice: 'b2', descrizione: 'senza trattino', n: 3 },
      { codice: 'c3', descrizione: 'F171-SPECCHIO', n: 1 },
    ]);
    expect(r.letti.map(l => [l.codice, l.modello, l.nome, l.n])).toEqual([['C3', 'F171', 'SPECCHIO', 1], ['A1', 'F171VS', 'SPOILER NUOVO', 5]]);
    expect(r.scartati).toBe(1);
  });
});

const voce = (o: Partial<VoceCatalogo>): VoceCatalogo => ({
  id: 1, modello: 'F171VS', codice_articolo: 'A1', nome: 'Spoiler', origine: 'manuale', stato: 'approvata', nome_proposto: null, nome_scartato: null, ...o,
});
const letto = (nome: string) => ({ modello: 'F171VS', codice: 'A1', nome, n: 4, esempio: `F171VS-${nome}` });

describe('riconcilia', () => {
  it('un codice nuovo diventa una proposta', () => {
    expect(riconcilia([], [letto('SPOILER')])).toEqual([{ tipo: 'nuova', letto: letto('SPOILER') }]);
  });
  it('quello approvato da una persona non cambia mai: un nome diverso diventa solo una proposta di nome', () => {
    const [op] = riconcilia([voce({ nome: 'Spoiler' })], [letto('SPOILER TERZO STOP')]);
    expect(op).toMatchObject({ tipo: 'aggiorna', id: 1, nome_proposto: 'SPOILER TERZO STOP' });
    expect(op).not.toHaveProperty('nome');
  });
  it('lo stesso nome (senza badare a maiuscole e spazi) non e\' una differenza', () => {
    const [op] = riconcilia([voce({ nome: 'spoiler  terzo stop' })], [letto('SPOILER TERZO STOP')]);
    expect(op).toMatchObject({ nome_proposto: null });
  });
  it('un nome proposto e scartato non si ripropone', () => {
    const [op] = riconcilia([voce({ nome: 'Spoiler', nome_scartato: 'SPOILER TERZO STOP' })], [letto('SPOILER TERZO STOP')]);
    expect(op).toMatchObject({ nome_proposto: null });
  });
  it('una proposta ancora aperta segue il nome letto; una rifiutata resta rifiutata e senza proposte', () => {
    expect(riconcilia([voce({ stato: 'proposta', origine: 'automatica', nome: 'VECCHIO' })], [letto('NUOVO')])[0]).toMatchObject({ nome: 'NUOVO', nome_proposto: null });
    const [op] = riconcilia([voce({ stato: 'rifiutata', origine: 'automatica' })], [letto('QUALCOSA')]);
    expect(op).toMatchObject({ nome_proposto: null });
    expect(op).not.toHaveProperty('nome');
  });
});
