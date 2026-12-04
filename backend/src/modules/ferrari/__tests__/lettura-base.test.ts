import { describe, expect, it } from 'vitest';
import { comeRegoleComp, RegolaLetturaSchema } from '../lettura-base.js';
import { applicaRegole } from '../regole-comp-base.js';
import { fattiDaTesto, regolaConfrontabile } from '../controllo-base.js';

const base = {
  nome: 'Colore', attiva: true, modello: 'f171vs', su_scheda: true, su_ordine: true,
  passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: ['NERO', 'ROSSO'], finestra: 10 }],
  allora: { componenti: ['Paraurti', 'Spoiler'], valore: { tipo: 'letta' as const, passo: 2 } },
  altrimenti: null,
};
const leggi = (regola: unknown, testo: string) =>
  applicaRegole(comeRegoleComp({ ...RegolaLetturaSchema.parse(regola), id: 7 }), fattiDaTesto('F171VS', testo)).celle;

describe('regola di lettura', () => {
  it('formato valido: modello in maiuscolo', () => {
    expect(RegolaLetturaSchema.parse(base).modello).toBe('F171VS');
  });

  it('rifiuta: nessun passo, piu\' di 3 passi, «letta» fuori dai passi, ne scheda ne ordine, nessun componente, testo fisso vuoto', () => {
    const passo = { cerca: ['A'], finestra: null };
    expect(RegolaLetturaSchema.safeParse({ ...base, passi: [] }).success).toBe(false);
    expect(RegolaLetturaSchema.safeParse({ ...base, passi: [passo, passo, passo, passo] }).success).toBe(false);
    expect(RegolaLetturaSchema.safeParse({ ...base, allora: { ...base.allora, valore: { tipo: 'letta', passo: 3 } } }).success).toBe(false);
    expect(RegolaLetturaSchema.safeParse({ ...base, su_scheda: false, su_ordine: false }).success).toBe(false);
    expect(RegolaLetturaSchema.safeParse({ ...base, allora: { ...base.allora, componenti: [] } }).success).toBe(false);
    expect(RegolaLetturaSchema.safeParse({ ...base, allora: { componenti: ['X'], valore: { tipo: 'fisso', testo: ' ' } } }).success).toBe(false);
    expect(RegolaLetturaSchema.safeParse({ ...base, altrimenti: { componenti: ['X'], testo: '' } }).success).toBe(false);
  });

  it('ALLORA: legge la parola scelta e la aggiunge a tutti i componenti', () => {
    const celle = leggi(base, 'vernice PPE1 NERO opaco');
    expect(Object.keys(celle).sort()).toEqual(['Paraurti', 'Spoiler']);
    expect(celle['Paraurti']!.map(v => v.testo)).toEqual(['NERO']);
  });

  it('ALLORA con testo fisso: lo aggiunge quando la sequenza si trova', () => {
    const r = { ...base, allora: { componenti: ['Cofano'], valore: { tipo: 'fisso', testo: 'Carbonio' } } };
    expect(leggi(r, 'PPE1 NERO')['Cofano']!.map(v => v.testo)).toEqual(['Carbonio']);
    expect(leggi(r, 'niente')).toEqual({});
  });

  it('senza «passo» si legge l\'ultima parola', () => {
    const r = comeRegoleComp({ ...RegolaLetturaSchema.parse({ ...base, allora: { componenti: ['Paraurti'], valore: { tipo: 'letta', passo: null } } }), id: 1 });
    expect(r).toHaveLength(1);
    expect(r[0]!.azioni).toEqual([{ componente: 'Paraurti', valore: { tipo: 'cattura' } }]);
  });

  describe('ALTRIMENTI (la prima parola non c\'e\')', () => {
    const conAltrimenti = { ...base, altrimenti: { componenti: ['Paraurti'], testo: 'Standard' } };

    it('diventa una seconda regola con lo stesso id, anch\'essa confrontabile', () => {
      const r = comeRegoleComp({ ...RegolaLetturaSchema.parse(conAltrimenti), id: 7 }, 100);
      expect(r.map(x => x.id)).toEqual([107, 107]);
      expect(r.every(regolaConfrontabile)).toBe(true);
    });

    it('la prima parola manca: si aggiunge il testo fisso; la regola «allora» non fa nulla', () => {
      expect(leggi(conAltrimenti, 'solo vernice')['Paraurti']!.map(v => v.testo)).toEqual(['Standard']);
    });

    it('la prima parola c\'e e il colore si legge: vale il colore, non il testo fisso', () => {
      expect(leggi(conAltrimenti, 'PPE1 NERO')['Paraurti']!.map(v => v.testo)).toEqual(['NERO']);
    });

    it('la prima parola c\'e ma il resto non si legge: NON scatta l\'altrimenti (sconosciuto non e\' vuoto)', () => {
      expect(leggi(conAltrimenti, 'PPE1 VIOLA')).toEqual({});
    });

    it('anche con piu\' alternative nella prima parola', () => {
      const r = { ...conAltrimenti, passi: [{ cerca: ['PPE1', 'PPE2'], finestra: null }, { cerca: ['NERO'], finestra: 10 }] };
      expect(leggi(r, 'PPE2 BIANCO')).toEqual({});
      expect(leggi(r, 'altro')['Paraurti']!.map(v => v.testo)).toEqual(['Standard']);
    });
  });
});
