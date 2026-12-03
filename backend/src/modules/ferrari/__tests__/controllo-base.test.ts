import { describe, expect, it } from 'vitest';
import { applicaRegole, fattiDaScheda, type RegolaComp } from '../regole-comp-base.js';
import { ancoreTrovate, confronta, fattiDaTesto, fattiDescrizioni, leggiDescrizioni, regolaConfrontabile, riepilogo } from '../controllo-base.js';
import type { Gruppi } from '../sequenza.js';
import type { Canonico, Opzione } from '../types.js';

// Dati inventati: nessuna scheda o ordine reale.
const opz = (codice: string, valore = 'SI', testi: string[] = []): Opzione => ({
  riga: 1, sezione: null, codice, descrizione: `DESCRIZIONE ${codice}`, valore, nota: '', blocchi_testo: testi.map((testo, n) => ({ n, righe: [n], testo })),
});
const scheda = (opzioni: Opzione[]): Canonico => ({
  schema_version: 1, source: { filename: 'x', sha256: 'x', format: 'xlsx', sheet: 'x' },
  header: { commessa: '300001', variante: { codice: null, revisione: null, data: null },
    tipo_matricola: { raw: null, modello: 'F171VS', versione: null, mercato_codice: null, mercato_sigla: null, matricola: null, progressivo: null },
    destinazione: { paese: 'CINA', codice_mercato: null, raw_mrkt: null }, telaio: null },
  opzioni, anomalie: [], celle: [],
});
let n = 0;
const colori = ['NERO', 'ROSSO', 'BIANCO'];
const colore = (componenti: string[] = ['Paraurti']): RegolaComp => ({
  id: ++n, nome: `Colore ${n}`, attiva: true, modello: '*', logica: 'tutte', eccezioni: [], ferma: false,
  condizioni: [{ tipo: 'sequenza', passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: colori, finestra: 10 }] }],
  azioni: componenti.map(componente => ({ componente, valore: { tipo: 'cattura' as const } })),
});
const soloSigla: RegolaComp = { id: ++n, nome: 'solo scheda', attiva: true, modello: '*', logica: 'tutte', eccezioni: [], ferma: false,
  condizioni: [{ tipo: 'presente', sigla: 'AS06' }], azioni: [{ componente: 'Paraurti', valore: { tipo: 'sigla', sigla: 'AS06' } }] };

const atteso = (regole: RegolaComp[], opzioni: Opzione[]) => applicaRegole(regole.filter(regolaConfrontabile), fattiDaScheda(scheda(opzioni))).celle;

describe('fatti di una descrizione libera', () => {
  it('le sigle trovate nel testo sono solo quelle note del modello', () => {
    const f = fattiDaTesto('f171vs', 'VERNICIATO PPE1 NERO, ANNO 2026 E CODICE AS06', new Set(['PPE1', 'AS06']));
    expect([...f.sigle].sort()).toEqual(['AS06', 'PPE1']);
    expect(f.modello).toBe('F171VS');
  });
  it('senza elenco di sigle note: 4 caratteri con almeno una lettera (un anno non e\' una sigla)', () => {
    expect([...fattiDaTesto('F171VS', 'PPE1 2026 ABCDE AS06').sigle].sort()).toEqual(['AS06', 'PPE1']);
  });
});

describe('controllo scheda ↔ ordine: le stesse regole leggono le due parti', () => {
  const r = colore();

  it('stesso colore: OK', () => {
    const dich = leggiDescrizioni([r], 'F171VS', ['VERNICIATURA PPE1 NERO LUCIDO']);
    const righe = confronta([r], atteso([r], [opz('PPE1', 'NERO')]), dich);
    expect(righe).toEqual([{ regola: { id: r.id, nome: r.nome }, componente: 'Paraurti', atteso: ['NERO'], dichiarato: ['NERO'], esito: 'ok' }]);
  });

  it('colore diverso: DIVERSO, con le due letture affiancate', () => {
    const dich = leggiDescrizioni([r], 'F171VS', ['PPE1 ROSSO']);
    const [x] = confronta([r], atteso([r], [opz('PPE1', 'NERO')]), dich);
    expect(x).toMatchObject({ esito: 'diverso', atteso: ['NERO'], dichiarato: ['ROSSO'] });
  });

  it('la scheda lo dice e l\'ordine no: MANCA. L\'ordine lo dice e la scheda no: IN PIU', () => {
    expect(confronta([r], atteso([r], [opz('PPE1', 'NERO')]), leggiDescrizioni([r], 'F171VS', ['NESSUN COLORE QUI']))[0]).toMatchObject({ esito: 'manca', dichiarato: [] });
    expect(confronta([r], atteso([r], [opz('PPE1', 'SI')]), leggiDescrizioni([r], 'F171VS', ['PPE1 BIANCO']))[0]).toMatchObject({ esito: 'in_piu', atteso: [] });
  });

  it('nessuna delle due parti legge qualcosa: nessuna riga (non c\'e\' niente da confrontare)', () => {
    expect(confronta([r], atteso([r], [opz('XXXX')]), leggiDescrizioni([r], 'F171VS', ['TESTO QUALSIASI']))).toEqual([]);
  });

  it('piu\' righe d\'ordine: i valori si uniscono, il doppione conta una volta', () => {
    const dich = leggiDescrizioni([r], 'F171VS', ['PPE1 NERO', 'ALTRO', 'PPE1 NERO']);
    expect(dich['Paraurti']!.map(v => v.testo)).toEqual(['NERO']);
    expect(confronta([r], atteso([r], [opz('PPE1', 'NERO')]), dich)[0]!.esito).toBe('ok');
  });

  it('una regola che impatta su piu\' componenti dice la sua per ognuno', () => {
    const due = colore(['Paraurti', 'Spoiler']);
    const righe = confronta([due], atteso([due], [opz('PPE1', 'NERO')]), leggiDescrizioni([due], 'F171VS', ['PPE1 NERO']));
    expect(righe.map(x => [x.componente, x.esito])).toEqual([['Paraurti', 'ok'], ['Spoiler', 'ok']]);
  });

  it('le regole che non leggono testo non entrano nel controllo (darebbero sempre «manca»)', () => {
    expect(regolaConfrontabile(soloSigla)).toBe(false);
    const dich = leggiDescrizioni([r, soloSigla], 'F171VS', ['PPE1 NERO AS06']);
    expect(confronta([r, soloSigla], atteso([r, soloSigla], [opz('PPE1', 'NERO'), opz('AS06')]), dich).map(x => x.regola.id)).toEqual([r.id]);
  });

  it('ordina dal piu\' grave: diverso, manca, in piu\', ok; e il riepilogo conta', () => {
    const a = colore(['A']), b = colore(['B']), c = colore(['C']);
    const regole = [a, b, c];
    const righe = confronta(regole, { A: atteso([a], [opz('PPE1', 'NERO')])['A']!, B: atteso([b], [opz('PPE1', 'NERO')])['B']!, C: atteso([c], [opz('PPE1', 'NERO')])['C']! },
      { A: leggiDescrizioni([a], 'F171VS', ['PPE1 NERO'])['A']!, B: leggiDescrizioni([b], 'F171VS', ['PPE1 ROSSO'])['B']! });
    expect(righe.map(x => x.esito)).toEqual(['diverso', 'manca', 'ok']);
    expect(riepilogo(righe)).toEqual({ ok: 1, diverso: 1, non_letto: 0, manca: 1, in_piu: 0 });
  });
});

describe('con i valori: scritto in modo diverso nella scheda e nell\'ordine, stesso risultato', () => {
  const gruppi: Gruppi = new Map([['COLORI', new Map([['NERO OPACO', 'NERO OPACO'], ['NERO DS 1250', 'NERO OPACO'], ['ROSSO', 'ROSSO']])]]);
  const rg: RegolaComp = { ...colore(), id: ++n, nome: 'Colore con valori',
    condizioni: [{ tipo: 'sequenza', passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: ['@COLORI'], finestra: 14 }] }] };
  const attesoG = (opzioni: Opzione[]) => applicaRegole([rg], fattiDaScheda(scheda(opzioni), { gruppi })).celle;

  it('«NERO DS 1250» nella scheda e «nero opaco» nell\'ordine: OK', () => {
    const righe = confronta([rg], attesoG([opz('PPE1', 'NERO DS 1250')]), leggiDescrizioni([rg], 'F171VS', ['VERNICIATURA PPE1 nero opaco'], undefined, gruppi));
    expect(righe).toEqual([expect.objectContaining({ atteso: ['NERO OPACO'], dichiarato: ['NERO OPACO'], esito: 'ok' })]);
  });

  it('un colore diverso resta DIVERSO', () => {
    const righe = confronta([rg], attesoG([opz('PPE1', 'NERO DS 1250')]), leggiDescrizioni([rg], 'F171VS', ['PPE1 ROSSO'], undefined, gruppi));
    expect(righe[0]).toMatchObject({ esito: 'diverso', atteso: ['NERO OPACO'], dichiarato: ['ROSSO'] });
  });
});

describe('«non letto»: si nomina la sigla ma il valore non si legge', () => {
  const r = colore();
  const ancore = (opzioni: Opzione[], testi: string[]) => ({
    scheda: ancoreTrovate([r], [fattiDaScheda(scheda(opzioni))]),
    ordine: ancoreTrovate([r], fattiDescrizioni('F171VS', testi)),
  });
  const celleOrdine = (testi: string[]) => leggiDescrizioni([r], 'F171VS', testi);

  it('l\'ordine nomina PPE1 con un colore che non si legge: NON LETTO, non «manca»', () => {
    const testi = ['VERNICIATURA PPE1 VIOLA METALLIZZATO'];
    const righe = confronta([r], atteso([r], [opz('PPE1', 'NERO')]), celleOrdine(testi), ancore([opz('PPE1', 'NERO')], testi));
    expect(righe[0]).toMatchObject({ esito: 'non_letto', atteso: ['NERO'], dichiarato: [] });
    expect(righe[0]!.nota).toContain('L\'ordine');
  });

  it('se l\'ordine non nomina nemmeno la sigla resta «manca»', () => {
    const testi = ['VERNICIATURA NORMALE'];
    const righe = confronta([r], atteso([r], [opz('PPE1', 'NERO')]), celleOrdine(testi), ancore([opz('PPE1', 'NERO')], testi));
    expect(righe[0]!.esito).toBe('manca');
  });

  it('la scheda nomina PPE1 senza un colore leggibile e l\'ordine lo dice: NON LETTO, non «in più»', () => {
    const testi = ['PPE1 BIANCO'];
    const righe = confronta([r], atteso([r], [opz('PPE1', 'SI')]), celleOrdine(testi), ancore([opz('PPE1', 'SI')], testi));
    expect(righe[0]).toMatchObject({ esito: 'non_letto', atteso: [], dichiarato: ['BIANCO'] });
    expect(righe[0]!.nota).toContain('La scheda');
  });

  it('nessuna delle due parti legge un valore ma una nomina la sigla: una riga NON LETTO per ogni componente impattato', () => {
    const due = colore(['Paraurti', 'Spoiler']);
    const testi = ['PPE1 VIOLA'];
    const righe = confronta([due], {}, {}, { scheda: new Set(), ordine: ancoreTrovate([due], fattiDescrizioni('F171VS', testi)) });
    expect(righe.map(x => [x.componente, x.esito])).toEqual([['Paraurti', 'non_letto'], ['Spoiler', 'non_letto']]);
  });

  it('se nessuno nomina la sigla non c\'e\' niente da dire', () => {
    expect(confronta([r], {}, {}, { scheda: new Set(), ordine: new Set() })).toEqual([]);
  });

  it('«non letto» viene subito dopo «diverso» e il riepilogo lo conta', () => {
    const a = colore(['A']), b = colore(['B']);
    const nl = confronta([a, b], { A: atteso([a], [opz('PPE1', 'NERO')])['A']!, B: atteso([b], [opz('PPE1', 'NERO')])['B']! },
      { B: leggiDescrizioni([b], 'F171VS', ['PPE1 ROSSO'])['B']! }, { scheda: new Set(), ordine: new Set([a.id]) });
    expect(nl.map(x => x.esito)).toEqual(['diverso', 'non_letto']);
    expect(riepilogo(nl)).toEqual({ ok: 0, diverso: 1, non_letto: 1, manca: 0, in_piu: 0 });
  });
});

