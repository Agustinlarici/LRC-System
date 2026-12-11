import { describe, expect, it } from 'vitest';
import { calcolaPrezzoNuovo, confrontaPrezzi, RegolaPrezzoSchema, type RegolaPrezzo, type RegolaPrezzoInput } from '../prezzi-base.js';
import type { RisultatoComponente } from '../ordini-motore.js';

const regola = (id: number, x: Partial<RegolaPrezzoInput>): RegolaPrezzo => ({ ...RegolaPrezzoSchema.parse({ nome: `r${id}`, prezzo: 10, ...x }), id });
const comp = (origine: 'scheda+nota' | 'solo scheda' | 'solo nota' | 'non coincide', scheda: string[], nota: string[]): RisultatoComponente[] => [
  { componente: 'Spoiler', codici: ['ART-1'], voci: [{ etichetta: 'Colore', scheda, nota, origine, regola: 1 }] }];

describe('prezzo nuovo da valori dei componenti', () => {
  it('prezzo base (senza condizioni) + prezzo per colore: si sommano come nella fatturazione di oggi', () => {
    const r = [regola(1, { article_code: 'ART-1', prezzo: 100 }), regola(2, { article_code: 'ART-1', condizioni: [{ etichetta: 'colore', valori: ['rosso', 'nero'] }], prezzo: 25.5 })];
    const p = calcolaPrezzoNuovo('art-1', comp('scheda+nota', ['ROSSO'], ['ROSSO']), r);
    expect(p).toMatchObject({ totale: 125.5, senza_componente: false, da_controllare: false });
    expect(p.applicate.map(a => a.nome)).toEqual(['r1', 'r2']);
  });
  it('colore diverso: la regola per colore non vale; regola spenta o di un altro articolo non vale', () => {
    const r = [regola(1, { condizioni: [{ etichetta: 'Colore', valori: ['BLU'] }] }), regola(2, { attiva: false }), regola(3, { article_code: 'ALTRO' })];
    expect(calcolaPrezzoNuovo('ART-1', comp('scheda+nota', ['ROSSO'], ['ROSSO']), r).totale).toBe(0);
  });
  it('vale quello che dice la nota; se scheda e nota non coincidono va controllato', () => {
    const r = [regola(1, { condizioni: [{ etichetta: 'Colore', valori: ['NERO'] }], prezzo: 7 })];
    const p = calcolaPrezzoNuovo('ART-1', comp('non coincide', ['ROSSO'], ['NERO']), r);
    expect(p).toMatchObject({ totale: 7, da_controllare: true });
    expect(calcolaPrezzoNuovo('ART-1', comp('solo scheda', ['NERO'], []), r).totale).toBe(7);        // senza nota vale la scheda
  });
  it('condizioni tutte vere (AND) e componente indicato', () => {
    const cs: RisultatoComponente[] = [{ componente: 'Spoiler', codici: ['ART-1'], voci: [
      { etichetta: 'Tipo', scheda: ['GPE1'], nota: ['GPE1'], origine: 'scheda+nota', regola: 1 }, { etichetta: 'Colore', scheda: ['ROSSO'], nota: ['ROSSO'], origine: 'scheda+nota', regola: 2 }] }];
    const gpe1Rosso = regola(1, { componente: 'spoiler', condizioni: [{ etichetta: 'Tipo', valori: ['GPE1'] }, { etichetta: 'Colore', valori: ['ROSSO'] }], prezzo: 50 });
    expect(calcolaPrezzoNuovo('ART-1', cs, [gpe1Rosso]).totale).toBe(50);
    expect(calcolaPrezzoNuovo('ART-1', cs, [{ ...gpe1Rosso, componente: 'Paraurti' }]).totale).toBe(0);
    expect(calcolaPrezzoNuovo('ART-1', cs, [{ ...gpe1Rosso, condizioni: [...gpe1Rosso.condizioni, { etichetta: 'Colore', valori: ['BLU'] }] }]).totale).toBe(0);
  });
  it('articolo senza componente: valgono solo le regole senza condizioni, e si segnala', () => {
    const r = [regola(1, { prezzo: 40 }), regola(2, { condizioni: [{ etichetta: 'Colore', valori: ['ROSSO'] }] }), regola(3, { componente: 'Spoiler', prezzo: 9 })];
    expect(calcolaPrezzoNuovo('ART-9', comp('scheda+nota', ['ROSSO'], ['ROSSO']), r)).toMatchObject({ totale: 40, senza_componente: true });
  });
  it('confronto: uguale entro mezzo centesimo; diverso; senza dati se manca il componente', () => {
    const base = { totale: 10, applicate: [], senza_componente: false, da_controllare: false };
    expect(confrontaPrezzi(10.004, base)).toBe('uguale');
    expect(confrontaPrezzi(12, base)).toBe('diverso');
    expect(confrontaPrezzi(12, { ...base, senza_componente: true })).toBe('senza_dati');
    expect(confrontaPrezzi(10, { ...base, senza_componente: true })).toBe('uguale');
  });
  it('lo schema rifiuta piu\' di 3 condizioni e prezzi fuori scala', () => {
    const c = { etichetta: 'a', valori: ['b'] };
    expect(RegolaPrezzoSchema.safeParse({ nome: 'x', prezzo: 1, condizioni: [c, c, c, c] }).success).toBe(false);
    expect(RegolaPrezzoSchema.safeParse({ nome: 'x', prezzo: 5_000_000 }).success).toBe(false);
  });
});
