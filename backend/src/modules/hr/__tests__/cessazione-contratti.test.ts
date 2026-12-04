import { describe, it, expect, beforeEach, vi } from 'vitest';

// db simulato: registra le query (testo + valori) e risponde con quanto impostato in `stato`.
const h = vi.hoisted(() => {
  process.env.JWT_SECRET = 'test';   // lib/auth.js (importato da osti.js e contracts.js) lo richiede all'import
  return { calls: [] as { text: string; values: unknown[] }[], rows: [] as unknown[] };
});
vi.mock('../../../db/client.js', () => {
  // db({...}) (helper di postgres.js) → oggetto riconoscibile; db`...` → registra la query
  const db: any = (a: any, ...v: unknown[]) => {
    if (!Array.isArray(a)) return { __set: a };
    const text = a.join('?');
    h.calls.push({ text, values: v });
    return Promise.resolve(text.trim().startsWith('SELECT') ? h.rows : []);
  };
  return { db };
});
vi.mock('../../../lib/logger.js', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import { applyEmployeeUpdate, cessaScaduti } from '../employee-update.js';
import { buildPlan, contrattiOf } from '../osti-sync.js';
import { registraContratto } from '../contracts.js';

const PASSATA = '2000-01-31';
const FUTURA = '2999-01-31';
const actor = { id: null, display_name: 'test' };

const updateSet = () => (h.calls.find(c => c.text.includes('UPDATE hr_employee SET'))!.values[0] as { __set: Record<string, unknown> }).__set;
const eventi = () => h.calls.filter(c => c.text.includes('INSERT INTO hr_employee_event')).map(c => (c.values[0] as { __set: Record<string, unknown> }).__set);

beforeEach(() => { h.calls.length = 0; h.rows = []; });

describe('data di cessazione trascorsa → cessato', () => {
  it('modifica della scheda con data passata: stato cessato e evento alla data di cessazione', async () => {
    await applyEmployeeUpdate(1, { stato: 'attivo' }, { stato: 'attivo', data_cessazione: PASSATA }, { silent: false, actor });
    expect(updateSet()).toMatchObject({ stato: 'cessato', data_cessazione: PASSATA });
    expect(eventi()).toEqual([expect.objectContaining({ event_type: 'cessazione', event_date: PASSATA, from_value: 'attivo', to_value: 'cessato' })]);
  });

  it('data futura (scadenza del contratto): resta attivo, un evento di cambio data', async () => {
    await applyEmployeeUpdate(1, { stato: 'attivo' }, { data_cessazione: FUTURA }, { silent: false, actor });
    expect(updateSet().stato).toBeUndefined();
    expect(eventi()).toEqual([expect.objectContaining({ event_type: 'altro', from_value: null, to_value: '31/01/2999', note: 'Modifica: Data di cessazione' })]);
  });

  it('scadenza spostata (data del DB come Date): evento con vecchia e nuova data', async () => {
    await applyEmployeeUpdate(1, { stato: 'attivo', data_cessazione: new Date('2998-12-31') }, { data_cessazione: FUTURA }, { silent: false, actor });
    expect(eventi()).toEqual([expect.objectContaining({ event_type: 'altro', from_value: '31/12/2998', to_value: '31/01/2999' })]);
  });

  it('stessa data salvata di nuovo: nessun evento', async () => {
    await applyEmployeeUpdate(1, { stato: 'attivo', data_cessazione: FUTURA }, { data_cessazione: FUTURA }, { silent: false, actor });
    expect(eventi()).toEqual([]);
  });

  it('data tolta: evento con la data precedente', async () => {
    await applyEmployeeUpdate(1, { stato: 'attivo', data_cessazione: FUTURA }, { data_cessazione: null }, { silent: false, actor });
    expect(eventi()).toEqual([expect.objectContaining({ event_type: 'altro', from_value: '31/01/2999', to_value: null })]);
  });

  it('modifica silenziosa (import «sostituisci tutto»): nessun evento', async () => {
    await applyEmployeeUpdate(1, { stato: 'attivo' }, { data_cessazione: FUTURA }, { silent: true, actor });
    expect(eventi()).toEqual([]);
  });

  it('già cessato che riceve una data passata: nessun secondo evento di cessazione', async () => {
    await applyEmployeeUpdate(1, { stato: 'cessato', data_cessazione: PASSATA }, { data_cessazione: PASSATA }, { silent: false, actor });
    expect(eventi()).toEqual([]);
  });

  it('stato cessato scelto a mano con data passata: un solo evento', async () => {
    await applyEmployeeUpdate(1, { stato: 'attivo' }, { stato: 'cessato', data_cessazione: PASSATA }, { silent: false, actor });
    expect(eventi()).toHaveLength(1);
  });

  it('riattivazione (cessato → attivo) con la vecchia data passata: la data si toglie, resta attivo', async () => {
    await applyEmployeeUpdate(1, { stato: 'cessato' }, { stato: 'attivo', data_cessazione: PASSATA }, { silent: false, actor });
    expect(updateSet()).toMatchObject({ stato: 'attivo', data_cessazione: null });
  });

  it('cessaScaduti chiude chi ha la data passata, con la data originale (non oggi)', async () => {
    h.rows = [{ id: 7, stato: 'attivo', data_cessazione: PASSATA }];
    expect(await cessaScaduti()).toBe(1);
    expect(updateSet()).toMatchObject({ stato: 'cessato', data_cessazione: PASSATA });
    expect(eventi()).toEqual([expect.objectContaining({ employee_id: 7, event_type: 'cessazione', event_date: PASSATA })]);
  });
});

describe('storico: ogni modifica della scheda lascia un evento', () => {
  const edit = (existing: Record<string, unknown>, updates: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    applyEmployeeUpdate(1, { stato: 'attivo', ...existing }, updates, { silent: false, actor, ...extra });

  it('campo di testo: un evento «altro» con vecchio e nuovo valore', async () => {
    await edit({ telefono: '111' }, { telefono: '222' });
    expect(eventi()).toEqual([expect.objectContaining({ event_type: 'altro', from_value: '111', to_value: '222', note: 'Modifica: Telefono' })]);
  });

  it('più campi cambiati: un evento per campo; i campi uguali non ne lasciano', async () => {
    await edit({ citta: 'A', cap: '1', email: 'x@y.it' }, { citta: 'B', cap: '2', email: 'x@y.it' });
    expect(eventi().map(e => e.note)).toEqual(['Modifica: Città', 'Modifica: CAP']);
  });

  it('vuoto e null sono la stessa cosa: nessun evento', async () => {
    await edit({ telefono: null }, { telefono: '' });
    expect(eventi()).toEqual([]);
  });

  it('booleani (In prova) e date (Date del DB) in forma leggibile', async () => {
    await edit({ in_prova: true, data_assunzione: new Date('2020-03-05') }, { in_prova: false, data_assunzione: '2020-03-06' });
    expect(eventi()).toEqual([
      expect.objectContaining({ note: 'Modifica: In prova', from_value: 'Sì', to_value: 'No' }),
      expect.objectContaining({ note: "Modifica: Data di assunzione", from_value: '05/03/2020', to_value: '06/03/2020' }),
    ]);
  });

  it('plant: nomi al posto degli id', async () => {
    h.rows = [{ id: 1, nome: 'Plant uno' }, { id: 2, nome: 'Plant due' }];
    await edit({ plant_ids: [1] }, { plant_ids: [2, 1] });
    expect(eventi()).toEqual([expect.objectContaining({ note: 'Modifica: Plant', from_value: 'Plant uno', to_value: 'Plant uno, Plant due' })]);
  });

  it('campi riservati a HR (CF, nazionalità, note HR, L68, avvisi): nessun evento', async () => {
    await edit({}, { codice_fiscale: 'X', nazionalita: 'Y', tipo_nazionalita: 'UE', note_hr: 'Z', l68: true, import_warning: 'W' });
    expect(eventi()).toEqual([]);
  });

  it('riattivazione: evento «rientro» e nessun evento per la data tolta', async () => {
    await edit({ stato: 'cessato', data_cessazione: PASSATA }, { stato: 'attivo' });
    expect(eventi()).toEqual([expect.objectContaining({ event_type: 'rientro', from_value: 'cessato', to_value: 'attivo' })]);
  });

  it('altro cambio di stato (attivo → aspettativa)', async () => {
    await edit({}, { stato: 'aspettativa' });
    expect(eventi()).toEqual([expect.objectContaining({ event_type: 'altro', from_value: 'attivo', to_value: 'aspettativa', note: 'Modifica: Stato' })]);
  });

  it('modifica silenziosa: nessun evento', async () => {
    await applyEmployeeUpdate(1, { stato: 'attivo', telefono: '1' }, { telefono: '2' }, { silent: true, actor });
    expect(eventi()).toEqual([]);
  });

  it('sync Osti (soloEventiBase): niente evento per campo, restano quelli dedicati', async () => {
    await edit({ telefono: '1', mansione: 'A' }, { telefono: '2', mansione: 'B' }, { soloEventiBase: true });
    expect(eventi()).toEqual([expect.objectContaining({ event_type: 'cambio_mansione' })]);
  });
});

describe('sync Osti: piano di una scheda', () => {
  const ctx = {
    today: '2026-11-27',
    deptByName: new Map(), deptName: new Map(), plantByName: new Map(), plantName: new Map(),
    companyByName: new Map(), companyName: new Map(),
    matricolaOwner: new Map(), matricolaOf: new Map(), claimed: new Set<string>(),
  };
  const emp = (o: Record<string, unknown>) => ({ id: 1, nome: 'Mario', cognome: 'Rossi', stato: 'attivo', matricola: null, nome_osti: 'Rossi Mario', reparto_id: null, contract_company_id: null, plant_ids: null, ...o });
  const riga = (o: Record<string, string>) => ({ dip_nome: 'Rossi Mario', dip_assunto: '01/01/2025', dip_licenziato: '', ...o });

  it('riga in corso e data di cessazione vecchia nella scheda: la data si toglie (altrimenti il job lo rimetterebbe cessato)', () => {
    const { plan } = buildPlan(emp({ data_cessazione: '2025-12-31' }) as never, riga({}) as never, { ...ctx, claimed: new Set() });
    expect(plan?.change.data_cessazione).toBeNull();
  });

  it('riga in corso e data di cessazione futura: non si tocca', () => {
    const { plan } = buildPlan(emp({ data_cessazione: '2999-01-01' }) as never, riga({}) as never, { ...ctx, claimed: new Set() });
    expect(plan?.change.data_cessazione).toBeUndefined();
  });

  it('riga chiusa nel passato: la scheda diventa cessata', () => {
    const { plan } = buildPlan(emp({}) as never, riga({ dip_licenziato: '31/12/2025' }) as never, { ...ctx, claimed: new Set() });
    expect(plan).toMatchObject({ cessa: true, change: { stato: 'cessato', data_cessazione: '2025-12-31' } });
  });

  it('data di cessazione bloccata: Osti non la cambia né cessa la persona', () => {
    const { plan } = buildPlan(emp({ data_cessazione: '2026-06-30', data_cessazione_bloccata: true }) as never, riga({ dip_licenziato: '31/12/2025' }) as never, { ...ctx, claimed: new Set() });
    expect(plan?.cessa).toBe(false);
    expect(plan?.change.stato).toBeUndefined();
    expect(plan?.change.data_cessazione).toBeUndefined();
    expect(plan?.fill.data_cessazione).toBeUndefined();
  });

  it('data di cessazione bloccata e persona cessata: Osti in corso non la riattiva', () => {
    const { plan } = buildPlan(emp({ stato: 'cessato', data_cessazione: '2026-06-30', data_cessazione_bloccata: true }) as never, riga({}) as never, { ...ctx, claimed: new Set() });
    expect(plan?.change.stato).toBeUndefined();
    expect(plan?.riassunta).toBeNull();
    expect(plan?.change.data_cessazione).toBeUndefined();
  });

  it('data di cessazione bloccata: gli altri campi si sincronizzano ancora', () => {
    const { plan } = buildPlan(emp({ data_cessazione_bloccata: true }) as never, riga({ dip_mansione: 'Operaio', dip_licenziato: '31/12/2025' }) as never, { ...ctx, claimed: new Set() });
    expect(plan?.fill.mansione).toBe('Operaio');
    expect(plan?.change.data_cessazione).toBeUndefined();
    expect(plan?.cessa).toBe(false);
  });
});

describe('sync Osti: contratti', () => {
  it('una sola riga in Osti = un contratto (prima serviva più di una riga)', () => {
    const c = contrattiOf([{ dip_nome: 'Rossi Mario', dip_assunto: '01/01/2025', dip_licenziato: '', ditta: 'STR', dip_matricola: '0012' }] as never);
    expect(c).toEqual([expect.objectContaining({ inizio: '2025-01-01', fine: null, tipo: 'STR', matricola: '0012' })]);
  });

  it('più righe = più contratti, in ordine di inizio; la stessa coppia di date non si ripete', () => {
    const c = contrattiOf([
      { dip_assunto: '01/06/2025', dip_licenziato: '', ditta: 'STR' },
      { dip_assunto: '01/01/2024', dip_licenziato: '31/12/2024', ditta: 'ADECCO' },
      { dip_assunto: '01/01/2024', dip_licenziato: '31/12/2024', ditta: 'ADECCO' },
    ] as never);
    expect(c.map(x => [x.inizio, x.fine, x.tipo])).toEqual([['2024-01-01', '2024-12-31', 'INTERINALE'], ['2025-06-01', null, 'STR']]);
  });
});

describe('registraContratto', () => {
  // tx simulato: risponde per tipo di query
  const mkTx = (r: { update?: unknown[]; insert?: unknown[]; corretto?: unknown[] }) => {
    const log: string[] = [];
    const tx: any = (a: any) => {
      const text = a.join('?');
      log.push(text);
      if (text.includes('UPDATE hr_employee_contract SET data_fine')) return Promise.resolve(r.update ?? []);
      if (text.includes('WITH vecchio')) return Promise.resolve(r.corretto ?? []);
      if (text.includes('INSERT INTO hr_employee_contract')) return Promise.resolve(r.insert ?? []);
      return Promise.resolve([]);
    };
    return { tx, log };
  };
  const has = (log: string[], frag: string) => log.some(t => t.includes(frag));
  const user = { id: null, display_name: 'test' };
  const oggi = '2026-11-27';

  it('contratto nuovo e già finito: assunzione e cessazione (senza doppioni)', async () => {
    const { tx, log } = mkTx({ insert: [{ id: 1 }] });
    const r = await registraContratto(tx, 1, { matricola: null, qualifica: null, tipo: 'STR', inizio: '2024-01-01', fine: '2024-12-31' }, user, oggi, 'Contratto Osti');
    expect(r).toBe(true);
    expect(log.filter(t => t.includes('INSERT INTO hr_employee_event') && t.includes('NOT EXISTS'))).toHaveLength(2);
  });

  it('contratto aperto che Osti ora chiude: si aggiorna la riga (nessun secondo contratto) e si completa l\'evento', async () => {
    const { tx, log } = mkTx({ update: [{ id: 5 }], insert: [] });   // l'INSERT va in conflitto con la riga appena chiusa
    const r = await registraContratto(tx, 1, { matricola: null, qualifica: null, tipo: 'STR', inizio: '2024-01-01', fine: '2024-12-31' }, user, oggi, 'Contratto Osti');
    expect(r).toBe(true);
    expect(has(log, 'UPDATE hr_employee_event SET end_date')).toBe(true);
    expect(has(log, 'DELETE FROM hr_employee_contract')).toBe(true);   // tolto l'eventuale doppione aperto
  });

  it('stesso inizio, fine corretta in Osti (A→B diventa A→C): si aggiorna la riga, la cessazione vecchia si sposta', async () => {
    const { tx, log } = mkTx({ corretto: [{ prima: '2024-06-30' }], insert: [] });   // l'INSERT va in conflitto con la riga appena aggiornata
    const r = await registraContratto(tx, 1, { matricola: null, qualifica: null, tipo: 'STR', inizio: '2024-01-01', fine: '2024-12-31' }, user, oggi, 'Contratto Osti');
    expect(r).toBe(true);
    expect(has(log, 'WITH vecchio')).toBe(true);
    expect(has(log, 'UPDATE hr_employee_event SET end_date')).toBe(true);                // assunzione: fine aggiornata
    expect(has(log, "DELETE FROM hr_employee_event")).toBe(true);                        // cessazione alla vecchia fine tolta
    expect(log.filter(t => t.includes('INSERT INTO hr_employee_event') && t.includes('NOT EXISTS'))).toHaveLength(2);   // assunzione (già c'è) e cessazione alla nuova fine
  });

  it('nessun contratto con lo stesso inizio e fine diversa: nessuna correzione, nessun DELETE di eventi', async () => {
    const { tx, log } = mkTx({ insert: [{ id: 1 }] });
    await registraContratto(tx, 1, { matricola: null, qualifica: null, tipo: 'STR', inizio: '2024-01-01', fine: '2024-12-31' }, user, oggi, 'Contratto Osti');
    expect(has(log, 'DELETE FROM hr_employee_event')).toBe(false);
  });

  it('contratto già presente e invariato: false, nessun evento', async () => {
    const { tx, log } = mkTx({});
    const r = await registraContratto(tx, 1, { matricola: null, qualifica: null, tipo: null, inizio: '2024-01-01', fine: '2024-12-31' }, user, oggi, 'Contratto Osti');
    expect(r).toBe(false);
    expect(has(log, 'INSERT INTO hr_employee_event')).toBe(false);
  });

  it('contratto aperto invariato: non cerca di chiuderlo e non crea eventi', async () => {
    const { tx, log } = mkTx({});
    const r = await registraContratto(tx, 1, { matricola: null, qualifica: null, tipo: null, inizio: '2025-01-01', fine: null }, user, oggi, 'Contratto Osti');
    expect(r).toBe(false);
    expect(has(log, 'SET data_fine')).toBe(false);
    expect(has(log, 'INSERT INTO hr_employee_event')).toBe(false);
  });
});
