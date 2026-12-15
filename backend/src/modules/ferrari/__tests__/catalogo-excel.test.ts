import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { leggiCatalogoExcel } from '../catalogo-excel.js';

const xlsx = (righe: unknown[][]) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(righe), 'Catalogo');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
};

describe('catalogo componenti in Excel', () => {
  it('legge codice, modello e componente (maiuscole e spazi si sistemano)', () => {
    const r = leggiCatalogoExcel(xlsx([['Codice', 'Modello', 'Componente'], [' art-1 ', 'f171 vs', ' Paraurti   ant. '], ['ART-2', 'F171VS', 'Spoiler']]));
    expect(r.voci).toEqual([{ modello: 'F171VS', codice: 'ART-1', nome: 'Paraurti ant.' }, { modello: 'F171VS', codice: 'ART-2', nome: 'Spoiler' }]);
    expect(r.skipped).toBe(0);
  });
  it('accetta altri nomi di colonna e un ordine diverso', () => {
    const r = leggiCatalogoExcel(xlsx([['Componente', 'Modello', 'Codice articolo'], ['Spoiler', 'X100', 'A1']]));
    expect(r.voci).toEqual([{ modello: 'X100', codice: 'A1', nome: 'Spoiler' }]);
  });
  it('salta le righe non valide con il numero di riga, e le righe vuote senza avviso', () => {
    const r = leggiCatalogoExcel(xlsx([['Codice', 'Modello', 'Componente'], ['A1', 'X100', ''], ['', '', ''], ['A2', 'X100', 'Spoiler']]));
    expect(r.voci).toHaveLength(1);
    expect(r.skipped).toBe(2);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/Riga 2/);
  });
  it('codice ripetuto nello stesso modello: vale l\'ultima riga, con avviso', () => {
    const r = leggiCatalogoExcel(xlsx([['Codice', 'Modello', 'Componente'], ['A1', 'X100', 'Vecchio'], ['A1', 'X100', 'Nuovo']]));
    expect(r.voci).toEqual([{ modello: 'X100', codice: 'A1', nome: 'Nuovo' }]);
    expect(r.warnings[0]).toMatch(/ripetuto/);
  });
  it('lo stesso codice in due modelli sono due voci', () => {
    expect(leggiCatalogoExcel(xlsx([['Codice', 'Modello', 'Componente'], ['A1', 'X100', 'S'], ['A1', 'Y200', 'S']])).voci).toHaveLength(2);
  });
  it('senza una colonna dice quale manca', () => {
    expect(leggiCatalogoExcel(xlsx([['Codice', 'Modello'], ['A1', 'X100']])).warnings[0]).toMatch(/Componente/);
  });
});
