import { describe, expect, it } from 'vitest';
import { applicaDecisioni, firmaVoce, statoCommessa, type DecisioneSalvata, type RisultatoComponente, type VoceComponente } from '../ordini-motore.js';
import { collapse } from '../text.js';

const voce = (etichetta: string, origine: VoceComponente['origine'], scheda: string[], nota: string[]): VoceComponente => ({ etichetta, origine, scheda, nota, regola: 1 });
const comp = (componente: string, voci: VoceComponente[]): RisultatoComponente => ({ componente, codici: ['A1'], voci });
const dec = (componente: string, v: VoceComponente, scelta: 'scheda' | 'nota' = 'scheda'): DecisioneSalvata =>
  ({ id: 7, componente: collapse(componente), etichetta: collapse(v.etichetta), firma: firmaVoce(v.scheda, v.nota), scelta, da: 'prova', at: '2026-12-21T10:00:00.000Z' });

describe('decisioni scheda / nota', () => {
  it('la firma non dipende dall\'ordine ne\' da maiuscole, ma cambia se cambia un valore', () => {
    expect(firmaVoce(['ROSSO', 'NERO'], ['BLU'])).toBe(firmaVoce(['nero', 'rosso'], ['blu']));
    expect(firmaVoce(['ROSSO'], ['BLU'])).not.toBe(firmaVoce(['ROSSO'], ['VERDE']));
    expect(firmaVoce(['A'], [])).not.toBe(firmaVoce([], ['A']));   // scheda e nota non si scambiano
  });

  it('segna solo la voce con la stessa differenza; le altre e le voci coincidenti no', () => {
    const v1 = voce('Colore', 'non coincide', ['NERO'], ['ROSSO']);
    const v2 = voce('Colore', 'non coincide', ['GIALLO'], ['ROSSO']);   // stessa etichetta, differenza diversa
    const v3 = voce('Finitura', 'scheda+nota', ['LUCIDO'], ['LUCIDO']);
    const r = applicaDecisioni([comp('Spoiler', [v1, v2, v3])], [dec('Spoiler', v1, 'nota')]);
    expect(r[0]!.voci[0]!.decisione).toMatchObject({ id: 7, scelta: 'nota', da: 'prova' });
    expect(r[0]!.voci[1]!.decisione).toBeUndefined();
    expect(r[0]!.voci[2]!.decisione).toBeUndefined();
    expect(r[0]!.voci[0]).toMatchObject({ origine: 'non coincide', scheda: ['NERO'], nota: ['ROSSO'] });   // il dato non si tocca
  });

  it('una decisione presa su valori che poi sono cambiati non si applica', () => {
    const vecchio = voce('Colore', 'non coincide', ['NERO'], ['ROSSO']);
    const nuovo = voce('Colore', 'non coincide', ['NERO'], ['BLU']);   // la nota e' cambiata
    expect(applicaDecisioni([comp('Spoiler', [nuovo])], [dec('Spoiler', vecchio)])[0]!.voci[0]!.decisione).toBeUndefined();
  });

  it('non si applica a un altro componente, ne\' a una voce non decidibile', () => {
    const v = voce('Colore', 'non coincide', ['NERO'], ['ROSSO']);
    expect(applicaDecisioni([comp('Specchi', [v])], [dec('Spoiler', v)])[0]!.voci[0]!.decisione).toBeUndefined();
    const ok = voce('Colore', 'solo scheda', ['NERO'], []);
    expect(applicaDecisioni([comp('Spoiler', [ok])], [dec('Spoiler', ok)])[0]!.voci[0]!.decisione).toBeUndefined();
  });

  it('stato della commessa: decidere toglie il problema e vale come confermata; senza decisione resta attenzione', () => {
    const v = voce('Colore', 'non coincide', ['NERO'], ['ROSSO']);
    expect(statoCommessa(1, [comp('Spoiler', [v])])).toEqual({ stato: 'attenzione', problemi: 1 });
    expect(statoCommessa(1, applicaDecisioni([comp('Spoiler', [v])], [dec('Spoiler', v)]))).toEqual({ stato: 'ok', problemi: 0 });
    const n = voce('Colore', 'solo nota', [], ['ROSSO']);
    expect(statoCommessa(1, applicaDecisioni([comp('Spoiler', [n])], [dec('Spoiler', n, 'nota')]))).toEqual({ stato: 'ok', problemi: 0 });
  });

  it('una voce decisa e una no nella stessa commessa: resta un problema', () => {
    const a = voce('Colore', 'non coincide', ['NERO'], ['ROSSO']);
    const b = voce('Finitura', 'non coincide', ['OPACO'], ['LUCIDO']);
    expect(statoCommessa(1, applicaDecisioni([comp('Spoiler', [a, b])], [dec('Spoiler', a)]))).toEqual({ stato: 'attenzione', problemi: 1 });
  });
});
