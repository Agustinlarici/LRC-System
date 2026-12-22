import { describe, expect, it } from 'vitest';
import { chiaveFamiglia, eRegolaColore, prezzoColore, type FamigliaColore, type FamiglieColore, type IncrementoColore } from '../colore.js';

const fam = (x: Partial<FamigliaColore> & Pick<FamigliaColore, 'famiglia' | 'colore' | 'parolaChiave'>): FamigliaColore => ({ inizio: '', fine: '', priorita: 1, ...x });
const mappa = (righe: FamigliaColore[]): FamiglieColore => {
  const m: FamiglieColore = new Map();
  for (const r of righe) { const k = chiaveFamiglia(r.famiglia, r.colore); m.set(k, [...(m.get(k) ?? []), r]); }
  return m;
};
const inc = (famiglia: string, colore: string, importo: number): IncrementoColore => ({ famiglia, colore, importo });
const c = (i: IncrementoColore[], f: FamigliaColore[], desc: string, data = '2026-11-17') => prezzoColore(i, mappa(f), desc, data);

describe('incremento colore da BC', () => {
  it('la parola chiave nella descrizione decide il colore e il suo importo', () => {
    const r = c([inc('RAL', '9005', 120)], [fam({ famiglia: 'RAL', colore: '9005', parolaChiave: 'NERO' })], 'KIT VERNICE NERO OPACO');
    expect(r).toEqual({ stato: 'ok', prezzo: 120, codice: 'RAL/9005' });
  });
  it('maiuscole e spazi doppi non contano', () => {
    expect(c([inc('RAL', '9005', 120)], [fam({ famiglia: 'ral', colore: '9005', parolaChiave: 'nero  opaco' })], 'Kit  NERO OPACO').stato).toBe('ok');
  });
  it('assente: articolo senza righe in COLORINCREM (valgono le regole)', () => {
    expect(c([], [], 'KIT NERO')).toEqual({ stato: 'assente', prezzo: null, codice: null });
  });
  it('nessun_colore: articolo in tabella ma nessuna parola chiave nella descrizione', () => {
    expect(c([inc('RAL', '9005', 120)], [fam({ famiglia: 'RAL', colore: '9005', parolaChiave: 'NERO' })], 'KIT BIANCO').stato).toBe('nessun_colore');
  });
  it('una parola chiave vuota non coincide mai (altrimenti coinciderebbe con tutto)', () => {
    expect(c([inc('RAL', '9005', 120)], [fam({ famiglia: 'RAL', colore: '9005', parolaChiave: '  ' })], 'KIT NERO').stato).toBe('nessun_colore');
  });
  it('le date: estremi inclusi, vuote = senza limite, fuori periodo non vale', () => {
    const f = (x: Partial<FamigliaColore>) => [fam({ famiglia: 'RAL', colore: '9005', parolaChiave: 'NERO', ...x })];
    const i = [inc('RAL', '9005', 120)];
    expect(c(i, f({ inizio: '2026-11-17' }), 'NERO').stato).toBe('ok');
    expect(c(i, f({ fine: '2026-11-17' }), 'NERO').stato).toBe('ok');
    expect(c(i, f({ inizio: '2026-11-18' }), 'NERO').stato).toBe('nessun_colore');
    expect(c(i, f({ fine: '2026-11-16' }), 'NERO').stato).toBe('nessun_colore');
  });
  it('tra piu colori vince la priorita piu BASSA', () => {
    const i = [inc('RAL', '9005', 120), inc('RAL', '9010', 80)];
    const f = [fam({ famiglia: 'RAL', colore: '9005', parolaChiave: 'NERO', priorita: 2 }), fam({ famiglia: 'RAL', colore: '9010', parolaChiave: 'OPACO', priorita: 1 })];
    expect(c(i, f, 'KIT NERO OPACO')).toEqual({ stato: 'ok', prezzo: 80, codice: 'RAL/9010' });
  });
  it('un colore con piu parole chiave valide conta con la sua priorita migliore', () => {
    const i = [inc('RAL', '9005', 120), inc('RAL', '9010', 80)];
    const f = [fam({ famiglia: 'RAL', colore: '9005', parolaChiave: 'NERO', priorita: 5 }), fam({ famiglia: 'RAL', colore: '9005', parolaChiave: 'BLACK', priorita: 1 }),
               fam({ famiglia: 'RAL', colore: '9010', parolaChiave: 'OPACO', priorita: 2 })];
    expect(c(i, f, 'KIT NERO BLACK OPACO').prezzo).toBe(120);
  });
  it('pareggio di priorita: stesso importo = ok; importi diversi = ambiguo (si avvisa, valgono le regole)', () => {
    const f = [fam({ famiglia: 'A', colore: '1', parolaChiave: 'NERO' }), fam({ famiglia: 'B', colore: '2', parolaChiave: 'OPACO' })];
    expect(c([inc('A', '1', 100), inc('B', '2', 100)], f, 'NERO OPACO')).toMatchObject({ stato: 'ok', prezzo: 100 });
    expect(c([inc('A', '1', 100), inc('B', '2', 90)], f, 'NERO OPACO')).toEqual({ stato: 'ambiguo', prezzo: null, codice: 'A/1 | B/2' });
  });
  it('un colore in COLORINCREM senza regola in FAMILYCOLOR non puo vincere', () => {
    expect(c([inc('RAL', '9005', 120)], [], 'KIT NERO').stato).toBe('nessun_colore');
  });
  it('un importo a 0 e un prezzo valido e toglie il rumore in virgola mobile', () => {
    const f = [fam({ famiglia: 'RAL', colore: '9005', parolaChiave: 'NERO' })];
    expect(c([inc('RAL', '9005', 0)], f, 'NERO').prezzo).toBe(0);
    expect(c([inc('RAL', '9005', 4162.1900000000005)], f, 'NERO').prezzo).toBe(4162.19);
  });
});

describe('quali regole sono di colore', () => {
  it('«Colore» e «Colore RAL» si; «Colorazione» o «Componente» no', () => {
    expect(eRegolaColore('Colore')).toBe(true);
    expect(eRegolaColore('  colore   RAL ')).toBe(true);
    expect(eRegolaColore('Colorazione')).toBe(false);
    expect(eRegolaColore('Componente')).toBe(false);
  });
});
