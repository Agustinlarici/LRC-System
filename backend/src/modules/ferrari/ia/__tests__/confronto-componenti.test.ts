import { describe, expect, it } from 'vitest';
import { confrontaConIa, riepilogoIa } from '../confronto-componenti.js';
import { ComponenteIaSchema, RisultatoSchema } from '../contratto.js';
import { risultato } from './fixtures-ia-v1.js';

const SCHEDA = 'PPE1 | CARROZZERIA | NERO OPACO | SPOILER IN CARBONIO VISIBILE | TLM15 TETTO';
const ia = (componente: string, valore: string, citazione: string) => ({ componente, valore, evidenza: { riga: 3, citazione } });
const esito = (r: ReturnType<typeof confrontaConIa>, comp: string) => r.find(x => x.componente === comp)?.esito;

describe('confronto lettura IA ↔ regole', () => {
  it('stesso valore (anche scritto con piu\' parole o in minuscolo): concorda', () => {
    const r = confrontaConIa({ Paraurti: ['NERO OPACO'] }, [ia('paraurti', 'nero opaco satinato', 'NERO OPACO')], SCHEDA);
    expect(r).toEqual([expect.objectContaining({ componente: 'Paraurti', esito: 'concorda', regole: ['NERO OPACO'], ia: ['nero opaco satinato'] })]);
  });

  it('valori diversi: diverso', () => {
    expect(esito(confrontaConIa({ Paraurti: ['ROSSO'] }, [ia('Paraurti', 'nero opaco', 'NERO OPACO')], SCHEDA), 'Paraurti')).toBe('diverso');
  });

  it('la IA ha capito un componente che nessuna regola legge: solo_ia (è quello da intercettare)', () => {
    expect(esito(confrontaConIa({}, [ia('Spoiler', 'carbonio', 'SPOILER IN CARBONIO')], SCHEDA), 'Spoiler')).toBe('solo_ia');
  });

  it('le regole leggono e la IA non lo nomina: solo_regole', () => {
    expect(esito(confrontaConIa({ Tetto: ['TLM15'] }, [], SCHEDA), 'Tetto')).toBe('solo_regole');
  });

  it('citazione che non e\' nella scheda: il valore si scarta e non conta come «solo_ia»', () => {
    const r = confrontaConIa({}, [ia('Cofano', 'carbonio', 'COFANO IN CARBONIO')], SCHEDA);
    expect(r).toEqual([expect.objectContaining({ componente: 'Cofano', esito: 'senza_evidenza', ia: ['carbonio'] })]);
  });

  it('valori con evidenza e altri senza: conta solo quello con evidenza, e lo dice', () => {
    const r = confrontaConIa({ Paraurti: ['NERO OPACO'] }, [ia('Paraurti', 'nero opaco', 'NERO OPACO'), ia('Paraurti', 'rosso', 'ROSSO CORSA')], SCHEDA);
    expect(r[0]).toMatchObject({ esito: 'concorda', ia: ['nero opaco'] });
    expect(r[0]!.nota).toContain('1 valore scartato');
  });

  it('piu\' valori: tutti devono coincidere da entrambe le parti', () => {
    const regole = { Paraurti: ['NERO OPACO', 'ROSSO'] };
    expect(esito(confrontaConIa(regole, [ia('Paraurti', 'nero opaco', 'NERO OPACO')], SCHEDA), 'Paraurti')).toBe('diverso');
  });

  it('parola intera: «NERO» non coincide con «NERONE»', () => {
    expect(esito(confrontaConIa({ Paraurti: ['NERO'] }, [ia('Paraurti', 'nerone', 'NERO OPACO')], SCHEDA), 'Paraurti')).toBe('diverso');
  });

  it('ordine: prima le differenze, poi cio\' che coincide; il riepilogo conta', () => {
    const r = confrontaConIa({ Paraurti: ['NERO OPACO'], Tetto: ['TLM15'] }, [ia('Paraurti', 'nero opaco', 'NERO OPACO'), ia('Spoiler', 'carbonio', 'SPOILER IN CARBONIO')], SCHEDA);
    expect(r.map(x => x.esito)).toEqual(['solo_ia', 'solo_regole', 'concorda']);
    expect(riepilogoIa(r)).toEqual({ concorda: 1, diverso: 0, solo_ia: 1, solo_regole: 1, senza_evidenza: 0 });
  });
});

describe('contratto: «componenti» e\' facoltativo', () => {
  it('un risultato senza componenti (PC IA non aggiornata) e\' valido e non cambia', () => {
    expect(RisultatoSchema.parse(risultato)).toEqual(risultato);
    expect(RisultatoSchema.parse(risultato).componenti).toBeUndefined();
  });
  it('con componenti: si leggono; senza citazione non e\' valido', () => {
    expect(RisultatoSchema.parse({ ...risultato, componenti: [ia('Paraurti', 'nero', 'NERO')] }).componenti).toHaveLength(1);
    expect(ComponenteIaSchema.safeParse({ componente: 'Paraurti', valore: 'nero', evidenza: { riga: null, citazione: '' } }).success).toBe(false);
  });
});
