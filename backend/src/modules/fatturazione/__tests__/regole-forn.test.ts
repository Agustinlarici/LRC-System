import { describe, expect, it } from 'vitest';
import { calcolaForn, haMarca, normalizzaMarca, unisci, RegolaFornInputSchema, type RegolaForn } from '../regole-forn.js';

let n = 0;
const r = (x: Partial<RegolaForn>): RegolaForn =>
  ({ id: ++n, nome: '', attiva: true, marca: 'CPC', article_code: '*', fornitore: 'F3454', prezzo: 10, ...x });

describe('regole per fornitore', () => {
  it('normalizza la marca (parentesi e maiuscole) e la cerca tra parentesi quadre nella descrizione', () => {
    expect(normalizzaMarca(' [cpc] ')).toBe('CPC');
    expect(haMarca('PARAURTI [cpc] ROSSO', 'CPC')).toBe(true);
    expect(haMarca('PARAURTI CPC ROSSO', 'CPC')).toBe(false);           // senza parentesi non e' una marca
  });

  it('il prezzo dipende dal fornitore trovato', () => {
    const regole = [r({ fornitore: 'F3454', prezzo: 10 }), r({ fornitore: 'F1701', prezzo: 25 })];
    expect(calcolaForn('X [CPC]', 'A1', ['F3454'], regole).map(a => a.prezzo)).toEqual([10]);
    expect(calcolaForn('X [CPC]', 'A1', ['F1701'], regole).map(a => a.prezzo)).toEqual([25]);
  });

  it('senza marca, senza fornitori trovati o con regola disattiva non applica nulla', () => {
    const regole = [r({})];
    expect(calcolaForn('X', 'A1', ['F3454'], regole)).toEqual([]);
    expect(calcolaForn('X [CPC]', 'A1', [], regole)).toEqual([]);
    expect(calcolaForn('X [CPC]', 'A1', ['F9999'], regole)).toEqual([]);
    expect(calcolaForn('X [CPC]', 'A1', ['F3454'], [r({ attiva: false })])).toEqual([]);
  });

  it('due fornitori trovati con prezzo: caso ambiguo, nessun prezzo', () => {
    const regole = [r({ fornitore: 'F3454' }), r({ fornitore: 'F1701', prezzo: 25 })];
    expect(calcolaForn('X [CPC]', 'A1', ['F3454', 'F1701'], regole)).toEqual([]);
  });

  it("l'articolo specifico batte '*' e le regole di un altro articolo non contano", () => {
    const regole = [r({ prezzo: 10 }), r({ article_code: 'A1', prezzo: 12 }), r({ article_code: 'B2', prezzo: 99 })];
    expect(calcolaForn('X [CPC]', 'a1', ['F3454'], regole).map(a => a.prezzo)).toEqual([12]);
    expect(calcolaForn('X [CPC]', 'C3', ['F3454'], regole).map(a => a.prezzo)).toEqual([10]);
  });

  it('unisce al calcolo base sommando i prezzi', () => {
    const base = { totale: 40, applicate: [{ id: 1, nome: 'base', prezzo: 40 }] };
    const u = unisci(base, calcolaForn('X [CPC]', 'A1', ['F3454'], [r({ nome: 'Cpc', prezzo: 10.5 })]));
    expect(u.totale).toBe(50.5);
    expect(u.applicate.map(a => a.nome)).toEqual(['base', 'Cpc F3454']);
    expect(u.applicate[1]!.id).toBeLessThan(0);                          // id negativo: non si confonde con le regole normali
    expect(unisci(base, [])).toBe(base);
  });

  it('valida l\'input: marca senza parentesi, fornitore e articolo maiuscoli', () => {
    const ok = RegolaFornInputSchema.parse({ nome: '', attiva: true, marca: '[zanasi]', article_code: 'a1', fornitore: 'f1701', prezzo: 3 });
    expect(ok).toMatchObject({ marca: 'ZANASI', article_code: 'A1', fornitore: 'F1701' });
    expect(RegolaFornInputSchema.safeParse({ nome: '', attiva: true, marca: '[]', article_code: '*', fornitore: 'F1', prezzo: 1 }).success).toBe(false);
    expect(RegolaFornInputSchema.safeParse({ nome: '', attiva: true, marca: 'A[B', article_code: '*', fornitore: 'F1', prezzo: 1 }).success).toBe(false);
    expect(RegolaFornInputSchema.safeParse({ nome: '', attiva: true, marca: 'CPC', article_code: '*', fornitore: "F1'; --", prezzo: 1 }).success).toBe(false);
  });
});
