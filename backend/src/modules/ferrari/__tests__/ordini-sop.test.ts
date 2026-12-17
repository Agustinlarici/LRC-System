// Ordini produzione, controllo SOP: valore di una colonna ricavato dai componenti. Funzioni pure, dati inventati.
import { describe, expect, it } from 'vitest';
import { valoreComponente } from '../ordini-sop.js';
import type { RisultatoComponente } from '../ordini-motore.js';

const comp = (componente: string, voci: { scheda: string[]; nota?: string[]; origine?: RisultatoComponente['voci'][number]['origine'] }[]): RisultatoComponente => ({
  componente, codici: [], voci: voci.map((v, i) => ({ etichetta: `V${i}`, scheda: v.scheda, nota: v.nota ?? [], origine: v.origine ?? 'solo scheda', regola: i })),
});

describe('valoreComponente', () => {
  it('unisce con «/» tutti i valori letti dalla scheda, senza doppioni', () => {
    const c = [comp('LIVREA', [{ scheda: ['AS06'] }, { scheda: ['AS07'] }, { scheda: ['AS06'] }])];
    expect(valoreComponente(c, 'LIVREA', '')).toBe('AS06/AS07');
  });
  it('senza valori: il valore base', () => {
    expect(valoreComponente([comp('CODINI', [{ scheda: [] }])], 'CODINI', 'EXAT')).toBe('EXAT');
    expect(valoreComponente([], 'CODINI', 'EXAT')).toBe('EXAT');
  });
  it('il nome del componente non dipende da maiuscole e spazi', () => {
    expect(valoreComponente([comp('Par  Ant', [{ scheda: ['PUR'] }])], 'PAR ANT', '-')).toBe('PUR');
  });
  it('una regola che non trova niente e ha «se non lo trova» da il suo valore; con un valore letto vale quello', () => {
    const solo = comp('ALI POST', [{ scheda: [], nota: ['PUR'], origine: 'default' }]);
    expect(valoreComponente([solo], 'ALI POST', '')).toBe('PUR');
    const letto = comp('ALI POST', [{ scheda: ['WING'] }, { scheda: [], nota: ['PUR'], origine: 'default' }]);
    expect(valoreComponente([letto], 'ALI POST', '')).toBe('WING/PUR');
  });
  it('un altro componente non conta', () => {
    expect(valoreComponente([comp('ANT', [{ scheda: ['X'] }])], 'POST', '-')).toBe('-');
  });
});
