import { describe, it, expect } from 'vitest';
import { idDaEliminare, valutaEliminazione, finestraGiorni } from '../webthron-riconcilia.js';

const at = (s: string) => new Date(`2026-12-07T${s}Z`);
const riga = (id: number, fase: string, seriale: string, ora: string) => ({ id, fase, cod_seriale: seriale, data_inserimento: at(ora) });

describe('idDaEliminare', () => {
  it('elimina solo le righe dello storico che non sono tra quelle lette', () => {
    const storico = [riga(1, 'A', 'S1', '08:00:00'), riga(2, 'A', 'S1', '09:00:00'), riga(3, 'B', 'S2', '10:00:00')];
    const lette   = [riga(0, 'A', 'S1', '08:00:00'), riga(0, 'B', 'S2', '10:00:00')];
    expect(idDaEliminare(storico, lette)).toEqual([2]);
  });

  it('stessa fase e seriale ma altra data = altra riga', () => {
    expect(idDaEliminare([riga(1, 'A', 'S1', '08:00:00')], [riga(0, 'A', 'S1', '08:00:01')])).toEqual([1]);
  });

  it('niente da eliminare se è tutto presente', () => {
    expect(idDaEliminare([riga(1, 'A', 'S1', '08:00:00')], [riga(0, 'A', 'S1', '08:00:00')])).toEqual([]);
  });
});

describe('valutaEliminazione', () => {
  it('nessuna riga da eliminare: nulla da fare', () => {
    expect(valutaEliminazione(0, 1000)).toEqual({ ok: false });
  });
  it('poche righe: si elimina anche se in % sono tante (finestra piccola)', () => {
    expect(valutaEliminazione(5, 8).ok).toBe(true);
  });
  it('quota normale: si elimina', () => {
    expect(valutaEliminazione(30, 1000).ok).toBe(true);
  });
  it('quota sospetta (oltre il 30% e almeno 20 righe): non si elimina e dice perché', () => {
    const v = valutaEliminazione(400, 1000);
    expect(v.ok).toBe(false);
    expect(v.motivo).toContain('400 righe su 1000');
  });
});

describe('finestraGiorni', () => {
  it('un giorno di produzione va dalle 23:00 del giorno prima alle 23:00 (UTC, come le date naive di WebThron)', () => {
    const { da, a } = finestraGiorni('2026-12-07', '2026-12-07');
    expect(da.toISOString()).toBe('2026-12-06T23:00:00.000Z');
    expect(a.toISOString()).toBe('2026-12-07T23:00:00.000Z');
  });
  it('un intervallo copre dal primo all\'ultimo giorno', () => {
    const { da, a } = finestraGiorni('2026-12-01', '2026-12-07');
    expect(da.toISOString()).toBe('2026-11-30T23:00:00.000Z');
    expect(a.toISOString()).toBe('2026-12-07T23:00:00.000Z');
  });
});
