import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { chiaveRegolaOrdine, esportaRegoleOrdini, leggiRegoleOrdiniExcel } from '../ordini-regole-excel.js';
import { RegolaSchema, type Regola } from '../ordini-motore.js';

const xlsx = (righe: unknown[][]) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(righe), 'Regole');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
};
const testa = ['Attiva', 'Modello', 'Componenti', 'Etichetta', 'Sigle scheda', 'Cosa leggo', 'Cerca 1', 'Distanza 1', 'Cerca 2', 'Distanza 2', 'Se non lo trova'];

describe('regole ordini in Excel', () => {
  it('«Cosa leggo» vuoto = colori (altrimenti il testo), come la schermata; «Valore» resta valore', () => {
    const r = leggiRegoleOrdiniExcel(xlsx([testa, ['Sì', '*', 'Spoiler', 'Colore', 'AAA1', '', '', '', '', '', ''], ['Sì', '*', 'Spoiler', 'Tipo', 'BBB2', 'Valore', '', '', '', '', '']]));
    expect(r.regole.map(x => x.scheda?.leggi)).toEqual(['colori', 'valore']);
  });

  it('legge una riga con scheda e nota; componenti e sigle separati da virgola', () => {
    const r = leggiRegoleOrdiniExcel(xlsx([testa, ['Sì', 'X100', 'Spoiler, Paraurti ant.', 'Colore', 'AAA1, BBB2', 'Colori, altrimenti il testo', 'GPE1', '', '@COLORI', 10, 'Standard']]));
    expect(r.skipped).toBe(0);
    expect(r.regole[0]).toMatchObject({
      modello: 'X100', componenti: ['Spoiler', 'Paraurti ant.'], etichetta: 'Colore', se_no: 'Standard',
      scheda: { sigle: ['AAA1', 'BBB2'], leggi: 'colori' },
      nota: { passi: [{ cerca: ['GPE1'], finestra: null }, { cerca: ['@COLORI'], finestra: 10 }] },
    });
  });
  it('una riga senza scheda ne nota o senza etichetta si salta con avviso', () => {
    const r = leggiRegoleOrdiniExcel(xlsx([testa, ['Sì', '*', 'Spoiler', 'Colore', '', '', '', '', '', '', ''], ['Sì', '*', 'Spoiler', '', 'AAA1', 'Valore', '', '', '', '', '']]));
    expect(r.regole).toHaveLength(0);
    expect(r.skipped).toBe(2);
    expect(r.warnings).toHaveLength(2);
  });
  it('scarica e ricarica: stessa regola', () => {
    const reg: Regola = { ...RegolaSchema.parse({ nome: 'n', etichetta: 'Colore', modello: 'X100', componenti: ['Spoiler'], scheda: { sigle: ['AAA1'], leggi: 'descrizione' },
      nota: { passi: [{ cerca: ['GPE1', 'GPE2'], finestra: 5 }], tutti: true }, se_no: 'Std' }), id: 7 };
    const letto = leggiRegoleOrdiniExcel(esportaRegoleOrdini([reg])).regole[0]!;
    expect(chiaveRegolaOrdine(letto)).toBe(chiaveRegolaOrdine(reg));
    expect(letto).toMatchObject({ scheda: { leggi: 'descrizione' }, nota: { tutti: true }, componenti: ['Spoiler'], se_no: 'Std' });
  });
  it('senza la colonna Etichetta non carica nulla', () => {
    expect(leggiRegoleOrdiniExcel(xlsx([['Modello'], ['X']])).warnings[0]).toMatch(/Etichetta/);
  });

  it('«Colore da» (sigle da cui prendere il colore quando la sigla vale SI) fa il giro esporta → importa e si legge dal file', () => {
    const reg = { ...RegolaSchema.parse({ nome: 'FCWX', etichetta: 'FCWX', componenti: ['Spoiler'],
      scheda: { sigle: ['FCWX'], leggi: 'colori', colore_da: ['CECM', 'CECE'] }, nota: { passi: [{ cerca: ['@COLORI'], finestra: null }], tutti: false } }), id: 1 } as Regola;
    expect(leggiRegoleOrdiniExcel(esportaRegoleOrdini([reg])).regole[0]!.scheda?.colore_da).toEqual(['CECM', 'CECE']);
    const a = leggiRegoleOrdiniExcel(xlsx([[...testa, 'Colore da'], ['Sì', '*', 'Spoiler', 'FCWX', 'FCWX', '', '@COLORI', '', '', '', '', 'cecm, cece']])).regole[0]!;
    expect(a.scheda?.colore_da).toEqual(['CECM', 'CECE']);
    expect(leggiRegoleOrdiniExcel(xlsx([testa, ['Sì', '*', 'Spoiler', 'FCWX', 'FCWX', '', '@COLORI', '', '', '', '']])).regole[0]!.scheda?.colore_da).toBeUndefined();
  });
});
