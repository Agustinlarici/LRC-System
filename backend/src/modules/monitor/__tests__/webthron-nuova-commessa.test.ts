import { describe, it, expect } from 'vitest';
import { normalizzaNuovaCommessa } from '../mysql-client.js';

describe('normalizzaNuovaCommessa', () => {
  it('«XXXXXX» (anche minuscolo o con spazi) vuol dire nessun cambio', () => {
    expect(normalizzaNuovaCommessa('XXXXXX')).toBeNull();
    expect(normalizzaNuovaCommessa('xxxxxx')).toBeNull();
    expect(normalizzaNuovaCommessa('  XXXXXX ')).toBeNull();
  });

  it('vuoto, solo spazi o assente = nessun cambio', () => {
    expect(normalizzaNuovaCommessa('')).toBeNull();
    expect(normalizzaNuovaCommessa('   ')).toBeNull();
    expect(normalizzaNuovaCommessa(null)).toBeNull();
    expect(normalizzaNuovaCommessa(undefined)).toBeNull();
  });

  it('una commessa vera si restituisce senza spazi', () => {
    expect(normalizzaNuovaCommessa('462270')).toBe('462270');
    expect(normalizzaNuovaCommessa(' 462270 ')).toBe('462270');
  });

  it('non scambia per «nessun cambio» una commessa che contiene altre lettere', () => {
    expect(normalizzaNuovaCommessa('XXXXXX1')).toBe('XXXXXX1');
    expect(normalizzaNuovaCommessa('A462270')).toBe('A462270');
  });
});
