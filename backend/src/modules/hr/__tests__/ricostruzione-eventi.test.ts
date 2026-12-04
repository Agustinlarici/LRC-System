import { describe, it, expect, beforeEach, vi } from 'vitest';

// db simulato: SELECT → righe impostate in `h.rows`; gli INSERT si registrano; db.begin esegue la funzione con lo stesso db
const h = vi.hoisted(() => ({ rows: [] as unknown[], inserts: [] as Record<string, unknown>[], selects: [] as string[] }));
vi.mock('../../../db/client.js', () => {
  const db: any = (a: any, ...v: unknown[]) => {
    if (!Array.isArray(a)) return { __set: a };
    const text = a.join('?');
    if (text.trim().startsWith('SELECT')) { h.selects.push(text); return Promise.resolve(h.rows); }
    if (text.includes('INSERT INTO hr_employee_event')) h.inserts.push((v[0] as { __set: Record<string, unknown> }).__set);
    return Promise.resolve([]);
  };
  db.begin = (fn: (tx: unknown) => Promise<unknown>) => fn(db);
  return { db };
});

import { eventiMancanti, ricostruisciEventi } from '../ricostruzione-eventi.js';

const ev = (over: Record<string, unknown> = {}) => ({
  employee_id: 1, persona: 'Rossi Mario', event_type: 'assunzione', event_date: '2024-01-10', end_date: null,
  from_value: null, to_value: null, note: 'x (ricostruito)', ...over,
});

beforeEach(() => { h.rows = []; h.inserts.length = 0; h.selects.length = 0; });

describe('ricostruzione eventi mancanti', () => {
  it('simulazione: conta per tipo e non scrive nulla', async () => {
    h.rows = [ev(), ev({ employee_id: 2, event_type: 'cessazione' }), ev({ employee_id: 3 })];
    const r = await ricostruisciEventi(false);
    expect(r).toMatchObject({ eseguito: false, totale: 3, per_tipo: { assunzione: 2, cessazione: 1 } });
    expect(h.inserts).toEqual([]);
  });

  it('esecuzione: un INSERT per evento, firmato «Ricostruzione storico», senza utente', async () => {
    h.rows = [ev(), ev({ employee_id: 2, event_type: 'malattia', end_date: '2024-02-01' })];
    await ricostruisciEventi(true);
    expect(h.inserts).toHaveLength(2);
    expect(h.inserts[1]).toMatchObject({ employee_id: 2, event_type: 'malattia', end_date: '2024-02-01', created_by_user_id: null, created_by_name: 'Ricostruzione storico' });
  });

  it('stessa persona, tipo e data da due fonti (fine contratto + scheda): un solo evento', async () => {
    h.rows = [ev({ event_type: 'cessazione', note: 'a' }), ev({ event_type: 'cessazione', note: 'b' }), ev({ event_type: 'cessazione', event_date: '2024-05-05' })];
    expect(await eventiMancanti()).toHaveLength(2);
  });

  it('niente da fare: nessuna scrittura anche con esegui', async () => {
    const r = await ricostruisciEventi(true);
    expect(r.totale).toBe(0);
    expect(h.inserts).toEqual([]);
  });

  it('la query esclude gli eventi già presenti (stesso tipo e stessa data) e non cancella nulla', async () => {
    await eventiMancanti();
    expect(h.selects[0]).toMatch(/NOT EXISTS[\s\S]*hr_employee_event[\s\S]*event_date = c\.event_date/);
    expect(h.selects[0]).not.toMatch(/DELETE|UPDATE/i);
  });
});
