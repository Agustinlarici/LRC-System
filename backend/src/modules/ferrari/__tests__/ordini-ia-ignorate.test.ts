import { describe, expect, it } from 'vitest';
import { iaPerSigla } from '../ordini-ia-ignorate.js';

describe('iaPerSigla', () => {
  const d = [
    { codice: 'BIC2', tipo: 'solo_ia', dettaglio: 'NERO DS 1250' },
    { codice: 'LIVR', tipo: 'testo_diverso', dettaglio: 'il testo c\'e\' solo da una parte' },
    { codice: 'LIVR', tipo: 'testo_diverso', dettaglio: 'seconda' },
  ];
  it('senza siglas ignorate segnala tutto, con il nome della sigla nel testo', () => {
    const m = iaPerSigla(d, new Set());
    expect([...m.keys()].sort()).toEqual(['BIC2', 'LIVR']);
    expect(m.get('BIC2')).toEqual(['BIC2: NERO DS 1250']);
    expect(m.get('LIVR')).toHaveLength(2);
  });
  it('una sigla ignorata sparisce, le altre restano', () => {
    const m = iaPerSigla(d, new Set(['LIVR']));
    expect([...m.keys()]).toEqual(['BIC2']);
  });
  it('vuoto o null non rompe', () => {
    expect(iaPerSigla(null, new Set()).size).toBe(0);
    expect(iaPerSigla([], new Set(['X'])).size).toBe(0);
  });
});
