import { describe, expect, it } from 'vitest';
import { comeRegolaComp, RegolaLetturaSchema } from '../lettura-base.js';
import { applicaRegole } from '../regole-comp-base.js';
import { fattiDaTesto } from '../controllo-base.js';

const base = {
  nome: 'Colore', attiva: true, modello: 'f171vs', legge: 2, componenti: ['Paraurti', 'Spoiler'], su_scheda: true, su_ordine: true,
  passi: [{ cerca: ['PPE1'], finestra: null }, { cerca: ['NERO', 'ROSSO'], finestra: 10 }],
};

describe('regola di lettura', () => {
  it('formato valido: modello in maiuscolo', () => {
    expect(RegolaLetturaSchema.parse(base).modello).toBe('F171VS');
  });

  it('rifiuta: nessun passo, piu\' di 3 passi, «legge» fuori dai passi, ne scheda ne ordine, nessun componente', () => {
    const passo = { cerca: ['A'], finestra: null };
    expect(RegolaLetturaSchema.safeParse({ ...base, passi: [] }).success).toBe(false);
    expect(RegolaLetturaSchema.safeParse({ ...base, passi: [passo, passo, passo, passo] }).success).toBe(false);
    expect(RegolaLetturaSchema.safeParse({ ...base, legge: 3 }).success).toBe(false);
    expect(RegolaLetturaSchema.safeParse({ ...base, su_scheda: false, su_ordine: false }).success).toBe(false);
    expect(RegolaLetturaSchema.safeParse({ ...base, componenti: [] }).success).toBe(false);
  });

  it('diventa una regola del motore: legge la parola scelta e la aggiunge a tutti i componenti', () => {
    const r = comeRegolaComp({ ...RegolaLetturaSchema.parse(base), id: 7 });
    expect(r.id).toBe(7);
    const f = fattiDaTesto('F171VS', 'vernice PPE1 NERO opaco');
    const celle = applicaRegole([r], f).celle;
    expect(Object.keys(celle).sort()).toEqual(['Paraurti', 'Spoiler']);
    expect(celle['Paraurti']!.map(v => v.testo)).toEqual(['NERO']);
  });

  it('senza «legge» si legge l\'ultima parola', () => {
    const r = comeRegolaComp({ ...RegolaLetturaSchema.parse({ ...base, legge: null, componenti: ['Paraurti'] }), id: 1 });
    expect(r.azioni).toEqual([{ componente: 'Paraurti', valore: { tipo: 'cattura' } }]);
  });
});
