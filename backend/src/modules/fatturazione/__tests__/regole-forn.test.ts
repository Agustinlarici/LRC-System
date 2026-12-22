import { describe, expect, it } from 'vitest';
import { calcolaForn, calcolaRiga, contestoMarche, haMarca, normalizzaMarca, richiedeFornitori, unisci, RegolaFornInputSchema, type RegolaForn } from '../regole-forn.js';
import type { Regola } from '../regole-base.js';

let n = 0;
const r = (x: Partial<RegolaForn>): RegolaForn =>
  ({ id: ++n, nome: '', attiva: true, marca: 'CPC', article_code: '*', fornitore: 'F3454', prezzo: 10, ...x });

describe('regole per fornitore', () => {
  it('normalizza la marca (parentesi e maiuscole) e la cerca tra parentesi quadre nella descrizione', () => {
    expect(normalizzaMarca(' [cpc] ')).toBe('CPC');
    expect(haMarca('PARAURTI [cpc] ROSSO', 'CPC')).toBe(true);
    expect(haMarca('PARAURTI CPC ROSSO', 'CPC')).toBe(false);           // senza parentesi non e' una marca
  });

  it('il prezzo dipende dal fornitore trovato', () => {
    const regole = [r({ fornitore: 'F3454', prezzo: 10 }), r({ fornitore: 'F1701', prezzo: 25 })];
    expect(calcolaForn('X [CPC]', 'A1', ['F3454'], regole).map(a => a.prezzo)).toEqual([10]);
    expect(calcolaForn('X [CPC]', 'A1', ['F1701'], regole).map(a => a.prezzo)).toEqual([25]);
  });

  it('senza marca, senza fornitori trovati o con regola disattiva non applica nulla', () => {
    const regole = [r({})];
    expect(calcolaForn('X', 'A1', ['F3454'], regole)).toEqual([]);
    expect(calcolaForn('X [CPC]', 'A1', [], regole)).toEqual([]);
    expect(calcolaForn('X [CPC]', 'A1', ['F9999'], regole)).toEqual([]);
    expect(calcolaForn('X [CPC]', 'A1', ['F3454'], [r({ attiva: false })])).toEqual([]);
  });

  it('due fornitori trovati con prezzo: caso ambiguo, nessun prezzo', () => {
    const regole = [r({ fornitore: 'F3454' }), r({ fornitore: 'F1701', prezzo: 25 })];
    expect(calcolaForn('X [CPC]', 'A1', ['F3454', 'F1701'], regole)).toEqual([]);
  });

  it("l'articolo specifico batte '*' e le regole di un altro articolo non contano", () => {
    const regole = [r({ prezzo: 10 }), r({ article_code: 'A1', prezzo: 12 }), r({ article_code: 'B2', prezzo: 99 })];
    expect(calcolaForn('X [CPC]', 'a1', ['F3454'], regole).map(a => a.prezzo)).toEqual([12]);
    expect(calcolaForn('X [CPC]', 'C3', ['F3454'], regole).map(a => a.prezzo)).toEqual([10]);
  });

  it('unisce al calcolo base sommando i prezzi', () => {
    const base = { totale: 40, applicate: [{ id: 1, nome: 'base', prezzo: 40 }] };
    const u = unisci(base, calcolaForn('X [CPC]', 'A1', ['F3454'], [r({ nome: 'Cpc', prezzo: 10.5 })]));
    expect(u.totale).toBe(50.5);
    expect(u.applicate.map(a => a.nome)).toEqual(['base', 'Cpc F3454']);
    expect(u.applicate[1]!.id).toBeLessThan(0);                          // id negativo: non si confonde con le regole normali
    expect(unisci(base, [])).toBe(base);
  });

  it('valida l\'input: marca senza parentesi, fornitore e articolo maiuscoli', () => {
    const ok = RegolaFornInputSchema.parse({ nome: '', attiva: true, marca: '[zanasi]', article_code: 'a1', fornitore: 'f1701', prezzo: 3 });
    expect(ok).toMatchObject({ marca: 'ZANASI', article_code: 'A1', fornitore: 'F1701' });
    expect(RegolaFornInputSchema.safeParse({ nome: '', attiva: true, marca: '[]', article_code: '*', fornitore: 'F1', prezzo: 1 }).success).toBe(false);
    expect(RegolaFornInputSchema.safeParse({ nome: '', attiva: true, marca: 'A[B', article_code: '*', fornitore: 'F1', prezzo: 1 }).success).toBe(false);
    expect(RegolaFornInputSchema.safeParse({ nome: '', attiva: true, marca: 'CPC', article_code: '*', fornitore: "F1'; --", prezzo: 1 }).success).toBe(false);
  });

  describe('marca come condizione di una regola normale', () => {
    const normale = (x: Partial<Regola> = {}): Regola => ({ id: 1, nome: 'PNMT CPC', attiva: true, article_code: 'A1', prezzo: 921.46, passi: [{ cerca: ['PNMT'], finestra: null }, { cerca: ['[CPC]'], finestra: null }], ...x });
    const forn = [r({ marca: 'CPC', fornitore: 'F3454', prezzo: 0 }), r({ marca: 'ZANASI', fornitore: 'F1701', prezzo: 0 })];
    const g = new Map<string, string[]>();

    it('contestoMarche: fornitore -> marca; due marche diverse = nessuna condizione soddisfatta; regole disattive non contano', () => {
      expect([...contestoMarche(['F3454'], 'A1', forn).soddisfatte]).toEqual(['CPC']);
      expect([...contestoMarche(['F3454', 'F1701'], 'A1', forn).soddisfatte]).toEqual([]);
      expect([...contestoMarche([], 'A1', forn).soddisfatte]).toEqual([]);
      expect([...contestoMarche(['F3454'], 'A1', [r({ attiva: false })]).conosciute]).toEqual([]);
      expect([...contestoMarche(['F3454'], 'A1', [r({ article_code: 'B2' })]).soddisfatte]).toEqual([]);   // regola di un altro articolo
    });
    it('caso reale: PNMT nella descrizione + fornitore CPC trovato = prezzo della regola normale', () => {
      expect(calcolaRiga('PARAURTI PNMT', 'A1', 'F3454', [normale()], g, forn).totale).toBe(921.46);
    });
    it('senza fornitore trovato o con quello di un\'altra marca la regola non si applica', () => {
      expect(calcolaRiga('PARAURTI PNMT', 'A1', '', [normale()], g, forn).totale).toBe(0);
      expect(calcolaRiga('PARAURTI PNMT', 'A1', 'F1701', [normale()], g, forn).totale).toBe(0);
      expect(calcolaRiga('PARAURTI PNMT', 'A1', 'F3454,F1701', [normale()], g, forn).totale).toBe(0);   // due marche: a mano
    });
    it('niente doppia somma: [CPC] in descrizione + regola per fornitore con prezzo + regola normale con passo-marca', () => {
      const conPrezzo = [r({ marca: 'CPC', fornitore: 'F3454', prezzo: 50 })];
      const c = calcolaRiga('PARAURTI PNMT [CPC]', 'A1', 'F3454', [normale()], g, conPrezzo);
      expect(c.totale).toBe(921.46);
      expect(c.applicate).toHaveLength(1);
      // se la regola normale non si applica (manca PNMT) vale come prima il prezzo della regola per fornitore
      expect(calcolaRiga('PARAURTI [CPC]', 'A1', 'F3454', [normale()], g, conPrezzo).totale).toBe(50);
    });
    it('senza regole per fornitore attive [CPC] resta testo: stesso risultato di prima', () => {
      expect(calcolaRiga('PARAURTI PNMT [CPC]', 'A1', '', [normale()], g, []).totale).toBe(921.46);
      expect(calcolaRiga('PARAURTI PNMT', 'A1', '', [normale()], g, []).totale).toBe(0);
    });
    it('richiedeFornitori: solo se una regola con passo-marca si applicherebbe (valutazione ottimistica)', () => {
      expect(richiedeFornitori('PARAURTI PNMT', 'A1', [normale()], g, forn)).toBe(true);
      expect(richiedeFornitori('PARAURTI ROSSO', 'A1', [normale()], g, forn)).toBe(false);            // manca PNMT: BC non serve
      expect(richiedeFornitori('PARAURTI PNMT', 'A1', [normale({ passi: [{ cerca: ['PNMT'], finestra: null }] })], g, forn)).toBe(false);   // nessun passo-marca
      expect(richiedeFornitori('PARAURTI PNMT', 'A1', [normale()], g, [])).toBe(false);                // nessuna regola per fornitore
    });
  });

  describe('prezzo di listino BC al posto della regola «Componente»', () => {
    const regola = (x: Partial<Regola>): Regola => ({ id: 1, nome: 'Componente', attiva: true, article_code: 'A1', prezzo: 2172.7, passi: [], ...x });
    const colore = regola({ id: 2, nome: 'Colore', prezzo: 50, passi: [{ cerca: ['ROSSO'], finestra: null }] });
    const g = new Map<string, string[]>();
    const calc = (regole: Regola[], listino?: { stato: 'ok' | 'assente' | 'scaduto' | 'ambiguo' | null; prezzo: number | null }) =>
      calcolaRiga('PARAURTI ROSSO', 'A1', '', regole, g, [], listino);

    it('con il listino il prezzo viene da BC e la regola Componente non si applica; il colore resta', () => {
      const c = calc([regola({}), colore], { stato: 'ok', prezzo: 2170.46 });
      expect(c.totale).toBe(2220.46);
      expect(c.applicate.map(a => [a.nome, a.prezzo])).toEqual([['Componente', 2170.46], ['Colore', 50]]);   // la colonna Componente resta quella
      expect(c.applicate[0]!.id).toBe(0);                                                                     // id 0 = regola applicata dal listino
    });
    it('anche senza nessuna regola Componente il listino da il prezzo (nessuna regola da caricare)', () => {
      expect(calc([], { stato: 'ok', prezzo: 100 })).toMatchObject({ totale: 100, applicate: [{ nome: 'Componente', prezzo: 100 }] });
    });
    it('le regole per tutti gli articoli (\'*\') senza passi non si toccano', () => {
      const c = calc([regola({ id: 3, nome: 'Spese', article_code: '*', prezzo: 5 })], { stato: 'ok', prezzo: 100 });
      expect(c.totale).toBe(105);
    });
    it('senza prezzo di listino (assente, scaduto, ambiguo, non letto o nessun dato) valgono le regole come prima', () => {
      for (const l of [{ stato: 'assente', prezzo: null }, { stato: 'scaduto', prezzo: null }, { stato: 'ambiguo', prezzo: null }, { stato: null, prezzo: null }, undefined] as const) {
        expect(calc([regola({}), colore], l as never).totale).toBe(2222.7);
      }
    });
    it('un listino a 0 e\' un prezzo valido: lo dice BC, non si ricade sulla regola', () => {
      expect(calc([regola({})], { stato: 'ok', prezzo: 0 }).totale).toBe(0);
    });
  });

  describe('colore da BC al posto della regola «Colore»', () => {
    const regola = (x: Partial<Regola>): Regola => ({ id: 1, nome: 'Componente', attiva: true, article_code: 'A1', prezzo: 1000, passi: [], ...x });
    const coloreRegola = regola({ id: 2, nome: 'Colore', prezzo: 50, passi: [{ cerca: ['ROSSO'], finestra: null }] });
    const altra = regola({ id: 3, nome: 'Verniciatura', prezzo: 7, passi: [{ cerca: ['ROSSO'], finestra: null }] });
    const g = new Map<string, string[]>();
    const calc = (regole: Regola[], listino: { stato: 'ok' | null; prezzo: number | null } | undefined, colore: { stato: 'ok' | 'ambiguo' | 'assente' | 'nessun_colore' | null; prezzo: number | null; codice: string | null } | undefined) =>
      calcolaRiga('PARAURTI ROSSO', 'A1', '', regole, g, [], listino, colore);

    it('con il colore di BC la regola Colore non si applica; il Componente (regola) e le altre regole con passi restano', () => {
      const c = calc([regola({}), coloreRegola, altra], undefined, { stato: 'ok', prezzo: 120, codice: 'RAL/3020' });
      expect(c.applicate.map(a => [a.nome, a.prezzo])).toEqual([['Colore', 120], ['Componente', 1000], ['Verniciatura', 7]]);
      expect(c.totale).toBe(1127);
    });
    it('listino e colore da BC insieme: Componente e Colore vengono entrambi da BC, una sola volta', () => {
      const c = calc([regola({}), coloreRegola], { stato: 'ok', prezzo: 900 }, { stato: 'ok', prezzo: 120, codice: 'RAL/3020' });
      expect(c.applicate.map(a => [a.nome, a.prezzo])).toEqual([['Componente', 900], ['Colore', 120]]);
      expect(c.totale).toBe(1020);
    });
    it('il colore da BC vale anche senza nessuna regola Colore caricata', () => {
      expect(calc([], undefined, { stato: 'ok', prezzo: 120, codice: 'RAL/3020' }).totale).toBe(120);
    });
    it('senza colore da BC (ambiguo, assente, nessun colore, non letto, nessun dato) valgono le regole come prima', () => {
      for (const col of [{ stato: 'ambiguo', prezzo: null, codice: 'A/1 | B/2' }, { stato: 'assente', prezzo: null, codice: null }, { stato: 'nessun_colore', prezzo: null, codice: null },
                         { stato: null, prezzo: null, codice: null }, undefined] as const) {
        expect(calc([regola({}), coloreRegola], undefined, col as never).totale).toBe(1050);
      }
    });
    it('un importo di colore a 0 e valido: toglie la regola Colore, non ricade su di essa', () => {
      expect(calc([coloreRegola], undefined, { stato: 'ok', prezzo: 0, codice: 'RAL/3020' }).totale).toBe(0);
    });
  });
});
