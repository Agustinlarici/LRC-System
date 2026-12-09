import { describe, it, expect } from 'vitest';
import { pulisciNuovaCommessa } from '../mysql-client.js';

describe('pulisciNuovaCommessa', () => {
  it("copia 'XXXXXX' com'è: è il valore di iKnow per «nessun cambio» e deve restare visibile nello storico", () => {
    expect(pulisciNuovaCommessa('XXXXXX')).toBe('XXXXXX');
  });

  it('una commessa vera si restituisce senza spazi', () => {
    expect(pulisciNuovaCommessa('462270')).toBe('462270');
    expect(pulisciNuovaCommessa(' 462270 ')).toBe('462270');
  });

  it('vuoto, solo spazi o assente diventano null', () => {
    expect(pulisciNuovaCommessa('')).toBeNull();
    expect(pulisciNuovaCommessa('   ')).toBeNull();
    expect(pulisciNuovaCommessa(null)).toBeNull();
    expect(pulisciNuovaCommessa(undefined)).toBeNull();
  });
});
