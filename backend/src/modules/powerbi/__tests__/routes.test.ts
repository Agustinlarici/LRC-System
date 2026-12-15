import { describe, it, expect, afterEach } from 'vitest';
import { keyMatches, toCsv, BOM_COLUMNS, EVENTI_COLUMNS, powerbiRoutes } from '../routes.js';

describe('keyMatches', () => {
  it('accetta solo la chiave esatta', () => {
    expect(keyMatches('segreto-lungo', 'segreto-lungo')).toBe(true);
    expect(keyMatches('segreto-lungo ', 'segreto-lungo')).toBe(false);
    expect(keyMatches('altro', 'segreto-lungo')).toBe(false);
  });

  it('rifiuta chiave assente o vuota', () => {
    expect(keyMatches(undefined, 'segreto')).toBe(false);
    expect(keyMatches('', 'segreto')).toBe(false);
  });
});

describe('toCsv', () => {
  it('BOM: intestazione con i nomi e l\'ordine della query originale', () => {
    expect(toCsv(BOM_COLUMNS, []).split('\r\n')[0]).toBe('Data_Inserimento,Descrizione,Codice_Vendita,Modello,Codint,Componente,Versione');
    expect(BOM_COLUMNS).toHaveLength(7);
  });

  it('eventi: 15 colonne, con i campi extra (vettore e orario spedizione in coda)', () => {
    expect(EVENTI_COLUMNS).toHaveLength(15);
    expect(toCsv(EVENTI_COLUMNS, []).split('\r\n')[0]).toContain('Versione,Operatore,Colore,Protocollo_Cesta,Vettore,Orario_Spedizione');
  });

  it('formatta la data senza fuso e lascia vuoti i valori nulli', () => {
    const csv = toCsv(BOM_COLUMNS, [{ Data_Inserimento: new Date('2026-10-01T08:30:15Z'), Codice_Vendita: 'CV1', Descrizione: null }]);
    expect(csv.split('\r\n')[1]).toBe('2026-10-01 08:30:15,,CV1,,,,');
  });

  it('mette tra virgolette virgole, virgolette e a capo', () => {
    const csv = toCsv(BOM_COLUMNS, [{ Descrizione: 'Pannello, "DX"\nnuovo' }]);
    expect(csv).toContain('"Pannello, ""DX""\nnuovo"');
  });
});

describe('/ultima-fase.csv: accesso', () => {
  const chiaveOriginale = process.env.POWERBI_API_KEY;
  afterEach(() => {
    if (chiaveOriginale === undefined) delete process.env.POWERBI_API_KEY; else process.env.POWERBI_API_KEY = chiaveOriginale;
  });

  it('spento (503) senza POWERBI_API_KEY', async () => {
    delete process.env.POWERBI_API_KEY;
    expect((await powerbiRoutes.request('/ultima-fase.csv', { headers: { 'x-api-key': 'x' } })).status).toBe(503);
  });

  it('rifiuta chiave assente o sbagliata (401), prima di toccare il DB', async () => {
    process.env.POWERBI_API_KEY = 'segreto-di-prova';
    expect((await powerbiRoutes.request('/ultima-fase.csv')).status).toBe(401);
    expect((await powerbiRoutes.request('/ultima-fase.csv', { headers: { 'x-api-key': 'sbagliata' } })).status).toBe(401);
  });
});
