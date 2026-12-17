import { describe, expect, it } from 'vitest';
import { componentiAssociati, proponi, SOGLIA_MIN_COMMESSE, stessoModello, TUTTI_MODELLI } from '../associazioni-base.js';
import { collapse } from '../text.js';
import { applicaRegole, RegolaSchema, type Regola } from '../ordini-motore.js';
import type { Opzione } from '../types.js';

const note = (testo: string, n: number, componente = 'Paraurti ant.') => ({ modello: 'X100VS', componente, testo, n });
const sigle = new Map([['X100', new Set(['GPE1', 'PPE1', 'ZZZ9'])]]);

describe('proposte sigla ↔ componente', () => {
  it('propone ogni sigla che compare come parola intera nelle note di almeno due commesse, dalla piu\' frequente', () => {
    const p = proponi([note('PARAURTI ANT GPE1 ROSSO', 8), note('PARAURTI ANT GPE1 NERO', 4), note('PARAURTI ANT PPE1', 2), note('PARAURTI ANT ZZZ9', 1)], sigle);
    expect(p).toEqual([
      { modello: 'X100VS', componente: 'Paraurti ant.', sigla: 'GPE1', n_note: 12, n_totale: 15 },
      { modello: 'X100VS', componente: 'Paraurti ant.', sigla: 'PPE1', n_note: 2, n_totale: 15 },
    ]);
  });
  it('due commesse bastano, anche se sono una piccola parte; una sola no; non propone se la sigla e\' dentro un\'altra parola o non compare', () => {
    expect(proponi([note('GPE1', 2), note('ALTRO', 98)], sigle)).toEqual([{ modello: 'X100VS', componente: 'Paraurti ant.', sigla: 'GPE1', n_note: 2, n_totale: 100 }]);
    expect(proponi([note('GPE1', 1), note('ALTRO', 30)], sigle)).toEqual([]);                // una sola commessa
    expect(proponi([note('GPE10 ROSSO', 20)], sigle)).toEqual([]);                           // GPE10 non e' GPE1
    expect(proponi([note('ROSSO', 20)], sigle)).toEqual([]);                                 // nessuna sigla nelle note
  });
  it('con la chiave «tutti i modelli» propone anche le sigle viste solo nelle schede di altri modelli', () => {
    const tutte = new Map([[TUTTI_MODELLI, new Set(['GPE1', 'ALFA'])]]);
    expect(proponi([{ modello: 'Y200', componente: 'Spoiler', testo: 'SPOILER ALFA', n: 2 }], tutte)).toEqual([{ modello: 'Y200', componente: 'Spoiler', sigla: 'ALFA', n_note: 2, n_totale: 2 }]);
  });
  it('usa solo le sigle delle schede di quel modello (F171 e F171VS sono lo stesso)', () => {
    expect(stessoModello('F171VS', 'F171')).toBe(true);
    expect(stessoModello('F171VS', 'F250')).toBe(false);
    expect(proponi([{ modello: 'Y200', componente: 'Spoiler', testo: 'GPE1', n: 9 }], sigle)).toEqual([]);
  });
});

const opz = (codice: string, valore: string): Opzione => ({ riga: 1, sezione: null, codice, descrizione: '', valore, nota: '', blocchi_testo: [] });
const regola = (componenti: string[]): Regola => ({
  ...RegolaSchema.parse({ nome: 'r', etichetta: 'Colore', componenti, scheda: { sigle: ['GPE1'], leggi: 'valore' } }), id: 1,
});
const cat = [{ modello: 'X100', codice: 'A1', nome: 'Paraurti ant.' }, { modello: 'X100', codice: 'A2', nome: 'Spoiler' }];
const art = [{ codice: 'A1', testo: 'PARAURTI' }, { codice: 'A2', testo: 'SPOILER' }];

describe('regola senza componenti scritti', () => {
  const assoc = [{ modello: 'X100VS', sigla: 'GPE1', componente: 'Paraurti ant.' }];
  it('componentiAssociati: solo le sigle della regola e il modello giusto', () => {
    expect(componentiAssociati(['GPE1'], 'X100', assoc)).toEqual(['Paraurti ant.']);
    expect(componentiAssociati(['PPE1'], 'X100', assoc)).toEqual([]);
    expect(componentiAssociati(['GPE1'], 'Y200', assoc)).toEqual([]);
  });
  it('si applica ai componenti associati; senza associazioni non fa niente; con componenti scritti vale quello che e\' scritto', () => {
    const o = [opz('GPE1', 'ROSSO')];
    expect(applicaRegole([regola([])], o, art, cat, 'X100', new Map(), new Map(), assoc).map(x => x.componente)).toEqual(['Paraurti ant.']);
    expect(applicaRegole([regola([])], o, art, cat, 'X100', new Map())).toEqual([]);
    expect(applicaRegole([regola(['Spoiler'])], o, art, cat, 'X100', new Map(), new Map(), assoc).map(x => x.componente)).toEqual(['Spoiler']);
  });
});

describe('proponi: stesso risultato dell\'algoritmo semplice (sigla cercata in ogni testo)', () => {
  // il calcolo originale: per ogni sigla, in quanti testi compare come sequenza di parole intere
  const parole = (t: string) => ` ${collapse(t).replace(/[^A-Z0-9]+/g, ' ').trim()} `;
  const riferimento = (note: Parameters<typeof proponi>[0], sigle: Map<string, Set<string>>) => {
    const perComp = new Map<string, { modello: string; componente: string; testi: { p: string; n: number }[]; tot: number }>();
    for (const x of note) {
      const k = `${x.modello}|${collapse(x.componente)}`;
      const e = perComp.get(k) ?? { modello: x.modello, componente: x.componente, testi: [], tot: 0 };
      e.testi.push({ p: parole(x.testo), n: x.n }); e.tot += x.n; perComp.set(k, e);
    }
    const out: { modello: string; componente: string; sigla: string; n_note: number; n_totale: number }[] = [];
    for (const e of perComp.values()) {
      const candidate = new Set<string>();
      for (const [m, s] of sigle) if (m === TUTTI_MODELLI || stessoModello(m, e.modello)) for (const x of s) candidate.add(x);
      for (const sigla of candidate) {
        const p = parole(sigla);
        if (p.trim() === '') continue;
        const n = e.testi.reduce((a, t) => a + (t.p.includes(p) ? t.n : 0), 0);
        if (n >= SOGLIA_MIN_COMMESSE) out.push({ modello: e.modello, componente: e.componente, sigla: sigla.toUpperCase(), n_note: n, n_totale: e.tot });
      }
    }
    return out.sort((a, b) => a.modello.localeCompare(b.modello) || a.componente.localeCompare(b.componente) || b.n_note - a.n_note || a.sigla.localeCompare(b.sigla));
  };

  it('su note e sigle casuali (parole singole, sigle di piu\' parole, vuote, ripetute, con accenti)', () => {
    let seme = 12345;
    const rnd = (n: number) => { seme = (seme * 1103515245 + 12345) % 2147483648; return seme % n; };
    const lessico = ['PARAURTI', 'ANT', 'GPE1', 'PPE1', 'ZZZ9', 'AB-C', 'AB', 'C', 'ROSSO', 'nero', 'è', '(CECM)', 'X-1', 'LIVREA', 'AS06', 'AS07', '/', '-'];
    for (let giro = 0; giro < 60; giro++) {
      const note = Array.from({ length: 5 + rnd(25) }, () => ({
        modello: ['X100VS', 'X100', 'Y200'][rnd(3)]!, componente: ['Paraurti ant.', 'LIVREA', 'Livrea'][rnd(3)]!,
        testo: Array.from({ length: rnd(9) }, () => lessico[rnd(lessico.length)]!).join(rnd(2) ? ' ' : '  '), n: 1 + rnd(5),
      }));
      const sig = new Map<string, Set<string>>([
        ['X100', new Set(Array.from({ length: rnd(8) }, () => lessico[rnd(lessico.length)]!.toUpperCase()))],
        [TUTTI_MODELLI, new Set(Array.from({ length: rnd(8) }, () => ['GPE1', 'AB C', 'ab-c', '', '--', 'ZZZ9'][rnd(6)]!))],
      ]);
      expect(proponi(note, sig), `giro ${giro}`).toEqual(riferimento(note, sig));
    }
  });
});
