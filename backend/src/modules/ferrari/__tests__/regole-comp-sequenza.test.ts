import { describe, expect, it } from 'vitest';
import { applicaRegole, fattiDaScheda, RegolaCompSchema, sigleCitate, type RegolaComp } from '../regole-comp-base.js';
import type { Gruppi } from '../sequenza.js';
import type { Canonico, Opzione } from '../types.js';

// Dati inventati: nessuna scheda o commessa reale.
const opz = (codice: string, valore = 'SI', testi: string[] = [], nota = '', descrizione = `DESCRIZIONE ${codice}`): Opzione => ({
  riga: 1, sezione: null, codice, descrizione, valore, nota, blocchi_testo: testi.map((testo, n) => ({ n, righe: [n], testo })),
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
const regolaColore = (extra: Partial<RegolaComp> = {}): RegolaComp => ({
  id: ++n, nome: 'Colore paraurti', attiva: true, modello: '*', logica: 'tutte', eccezioni: [], ferma: false,
  condizioni: [{ tipo: 'sequenza', passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: colori, finestra: 10 }] }],
  azioni: [{ componente: 'Paraurti', valore: { tipo: 'cattura' } }, { componente: 'Spoiler', valore: { tipo: 'cattura' } }],
  ...extra,
});
const celle = (opzioni: Opzione[], regole: RegolaComp[] = [regolaColore()]) =>
  Object.fromEntries(Object.entries(applicaRegole(regole, fattiDaScheda(scheda(opzioni))).celle).map(([k, v]) => [k, v.map(x => x.testo)]));

describe('regola con sequenza: «se leggo PPE1 e poi un colore, aggiungi il colore a paraurti e spoiler»', () => {
  it('il valore e\' quello scritto nella scheda: ogni colore il suo', () => {
    expect(celle([opz('PPE1', 'NERO')])).toEqual({ Paraurti: ['NERO'], Spoiler: ['NERO'] });
    expect(celle([opz('PPE1', 'ROSSO')])).toEqual({ Paraurti: ['ROSSO'], Spoiler: ['ROSSO'] });
  });

  it('il colore puo\' stare nel testo libero della voce', () => {
    expect(celle([opz('PPE1', 'SI', ['BIANCO CON FILETTO'])])).toEqual({ Paraurti: ['BIANCO'], Spoiler: ['BIANCO'] });
    expect(celle([opz('PPE1', 'SI', ['COLORE BIANCO CON FILETTO'])])).toEqual({});      // « SI COLORE BIANCO» supera la finestra di 10: servirebbe una finestra piu' larga
  });

  it('un colore non letto non si inventa: nessun valore', () => {
    expect(celle([opz('PPE1', 'VIOLA')])).toEqual({});
    expect(celle([opz('PPE1', 'SI')])).toEqual({});
  });

  it('non mescola due voci diverse: il colore di un\'altra voce non vale per PPE1', () => {
    expect(celle([opz('PPE1', 'SI'), opz('XXXX', 'ROSSO')])).toEqual({});
  });

  it('con «sigla» legge solo quella voce', () => {
    const r = regolaColore({ condizioni: [{ tipo: 'sequenza', sigla: 'PPE2', passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: colori, finestra: 10 }] }] });
    expect(celle([opz('PPE1', 'NERO')], [r])).toEqual({});
  });

  it('«passo» sceglie quale parola prendere', () => {
    const r = regolaColore({
      condizioni: [{ tipo: 'sequenza', passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: colori, finestra: 10 }, { cerca: ['OPACO', 'LUCIDO'], finestra: 10 }] }],
      azioni: [{ componente: 'Paraurti', valore: { tipo: 'cattura', passo: 2 } }, { componente: 'Spoiler', valore: { tipo: 'cattura', passo: 3 } }],
    });
    expect(celle([opz('PPE1', 'NERO OPACO')], [r])).toEqual({ Paraurti: ['NERO'], Spoiler: ['OPACO'] });
  });

  it('una «cattura» senza nessuna sequenza nella regola non aggiunge niente', () => {
    const r = regolaColore({ condizioni: [{ tipo: 'presente', sigla: 'PPE1' }] });
    expect(celle([opz('PPE1', 'NERO')], [r])).toEqual({});
  });

  it('la sequenza funziona anche come eccezione («salvo se»)', () => {
    const r = regolaColore({
      condizioni: [{ tipo: 'presente', sigla: 'PPE1' }],
      eccezioni: [{ tipo: 'sequenza', passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: ['NERO'], finestra: 10 }] }],
      azioni: [{ componente: 'Paraurti', valore: { tipo: 'fisso', testo: 'DA CONTROLLARE' } }],
    });
    expect(celle([opz('PPE1', 'NERO')], [r])).toEqual({});
    expect(celle([opz('PPE1', 'ROSSO')], [r])).toEqual({ Paraurti: ['DA CONTROLLARE'] });
  });

  it('la prima parola della sequenza conta come sigla citata dalla regola', () => {
    expect([...sigleCitate([regolaColore()])]).toEqual(['PPE1']);
  });
});

describe('nella scheda il valore e\' la cella accanto: si legge intera, senza distanza', () => {
  const gruppi: Gruppi = new Map([['COLORI', new Map([['NERO DS 1250', 'NERO OPACO'], ['NERO OPACO', 'NERO OPACO'], ['ROSSO', 'ROSSO']])]]);
  const r = regolaColore({ condizioni: [{ tipo: 'sequenza', passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: ['@COLORI'], finestra: 10 }] }] });
  const leggi = (opzioni: Opzione[]) =>
    Object.fromEntries(Object.entries(applicaRegole([r], fattiDaScheda(scheda(opzioni), { gruppi })).celle).map(([k, v]) => [k, v.map(x => x.testo)]));

  it('un valore lungo, oltre la distanza di 10 caratteri, si legge lo stesso', () => {
    expect(leggi([opz('PPE1', 'NERO DS 1250 LUCIDO ESTERNO')])).toEqual({ Paraurti: ['NERO OPACO'], Spoiler: ['NERO OPACO'] });
  });

  it('il colore puo\' stare nella nota o nella descrizione della riga; il valore ha la precedenza', () => {
    expect(leggi([opz('PPE1', 'SI', [], 'ROSSO')])).toEqual({ Paraurti: ['ROSSO'], Spoiler: ['ROSSO'] });
    expect(leggi([opz('PPE1', 'SI', [], '', 'PARAURTI NERO OPACO')])).toEqual({ Paraurti: ['NERO OPACO'], Spoiler: ['NERO OPACO'] });
    expect(leggi([opz('PPE1', 'ROSSO', [], 'NERO OPACO', 'NERO OPACO')])).toEqual({ Paraurti: ['ROSSO'], Spoiler: ['ROSSO'] });
  });

  it('la cella e\' quella della STESSA riga: il colore di un\'altra riga non vale', () => {
    expect(leggi([opz('PPE1', 'SI'), opz('XXXX', 'ROSSO')])).toEqual({});
  });

  it('se la sigla e\' scritta dentro un testo (non e\' la sigla di una riga) vale la distanza in caratteri', () => {
    expect(leggi([opz('XXXX', 'SI', ['VERNICIATURA PPE1 ROSSO'])])).toEqual({ Paraurti: ['ROSSO'], Spoiler: ['ROSSO'] });
    expect(leggi([opz('XXXX', 'SI', ['VERNICIATURA PPE1 CON FINITURA SPECIALE ROSSO'])])).toEqual({});
  });

  it('i passi dopo il secondo mantengono la loro distanza dentro la cella', () => {
    const r3 = regolaColore({
      condizioni: [{ tipo: 'sequenza', passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: ['NERO'], finestra: null }, { cerca: ['OPACO'], finestra: 7 }] }],
      azioni: [{ componente: 'Paraurti', valore: { tipo: 'cattura', passo: 3 } }],
    });
    const leggi3 = (v: string) => applicaRegole([r3], fattiDaScheda(scheda([opz('PPE1', v)]))).celle['Paraurti']?.map(x => x.testo);
    expect(leggi3('NERO OPACO')).toEqual(['OPACO']);
    expect(leggi3('NERO VERNICIATO MOLTO OPACO')).toBeUndefined();
  });

  it('«la parola letta» dal passo 1 e\' la sigla, dal passo 2 il valore', () => {
    const r2 = regolaColore({ azioni: [{ componente: 'A', valore: { tipo: 'cattura', passo: 1 } }, { componente: 'B', valore: { tipo: 'cattura', passo: 2 } }] });
    const celle = applicaRegole([r2], fattiDaScheda(scheda([opz('PPE1', 'NERO')]))).celle;
    expect([celle['A']![0]!.testo, celle['B']![0]!.testo]).toEqual(['PPE1', 'NERO']);
  });
});

describe('schema della regola con sequenza', () => {
  const base = { nome: 'x', attiva: true, modello: 'f171vs', logica: 'tutte', eccezioni: [], ferma: false, azioni: [{ componente: 'Paraurti', valore: { tipo: 'cattura' } }] };
  it('accetta una sequenza valida', () => {
    expect(RegolaCompSchema.safeParse({ ...base, condizioni: [{ tipo: 'sequenza', passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: ['NERO'], finestra: 10 }] }] }).success).toBe(true);
  });
  it('«la parola letta» senza una sequenza che la alimenti si rifiuta (non aggiungerebbe mai niente)', () => {
    const cattura = (passo?: number) => ({ componente: 'Paraurti', valore: { tipo: 'cattura', ...(passo ? { passo } : {}) } });
    const seq = { tipo: 'sequenza', passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: ['NERO'], finestra: 10 }] };
    const ok = (r: object) => RegolaCompSchema.safeParse({ ...base, ...r }).success;
    expect(ok({ condizioni: [{ tipo: 'presente', sigla: 'PPE1' }], azioni: [cattura()] })).toBe(false);                    // nessuna sequenza
    expect(ok({ condizioni: [], eccezioni: [seq], azioni: [cattura()] })).toBe(false);                                      // la sequenza e' un'eccezione
    expect(ok({ condizioni: [seq], azioni: [cattura(3)] })).toBe(false);                                                    // passo 3 di 2
    expect(ok({ condizioni: [seq], azioni: [cattura(2)] })).toBe(true);
    expect(ok({ condizioni: [seq], azioni: [cattura()] })).toBe(true);
  });
  it('rifiuta una sequenza senza passi, con troppi passi o con finestra 0', () => {
    const sc = (passi: unknown) => RegolaCompSchema.safeParse({ ...base, condizioni: [{ tipo: 'sequenza', passi }] }).success;
    expect(sc([])).toBe(false);
    expect(sc(Array.from({ length: 6 }, () => ({ cerca: ['A'], finestra: null })))).toBe(false);
    expect(sc([{ cerca: ['PPE1'], finestra: 0 }])).toBe(false);
    expect(sc([{ cerca: [], finestra: null }])).toBe(false);
  });
});
