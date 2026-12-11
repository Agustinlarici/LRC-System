import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../db/client.js', () => ({ db: Object.assign(() => Promise.resolve([]), { begin: vi.fn() }) }));
vi.mock('../../../lib/logger.js', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.hoisted(() => { process.env.JWT_SECRET = 'test'; });   // lib/auth.js lo richiede all'import

import { decidiRiallineo } from '../contracts.js';

const OGGI = '2026-12-11';
const riga = (o: object) => ({ stato: 'attivo', data_cessazione: '2026-06-30', data_cessazione_bloccata: false, contratto_inizio: '2026-01-01', contratto_fine: '2026-03-31', ...o });

describe('«Aggiorna» in Verifica date contratti: si tiene la data più avanti', () => {
  it('scheda più avanti del contratto: il contratto prende la data della scheda', () => {
    expect(decidiRiallineo(riga({}), OGGI)).toEqual({ azione: 'contratto', dopo: '2026-06-30', motivo: null });
  });
  it('contratto più avanti della scheda: la scheda prende la fine del contratto', () => {
    expect(decidiRiallineo(riga({ data_cessazione: '2026-02-28' }), OGGI)).toEqual({ azione: 'scheda', dopo: '2026-03-31', motivo: null });
  });
  it('se manca una delle due date non si decide: scheda senza cessazione o contratto aperto', () => {
    expect(decidiRiallineo(riga({ data_cessazione: null }), OGGI).azione).toBeNull();
    expect(decidiRiallineo(riga({ contratto_fine: null }), OGGI).azione).toBeNull();
  });
  it('data bloccata da HR: non si tocca', () => {
    expect(decidiRiallineo(riga({ data_cessazione_bloccata: true }), OGGI).azione).toBeNull();
  });
  it('scheda cessata e contratto che finisce in futuro: da controllare (non si lascia cessato con data futura)', () => {
    expect(decidiRiallineo(riga({ stato: 'cessato', data_cessazione: '2026-02-28', contratto_fine: '2027-01-31' }), OGGI).azione).toBeNull();
  });
  it('cessazione prima dell\'inizio del contratto: non si allinea il contratto', () => {
    expect(decidiRiallineo(riga({ data_cessazione: '2025-12-31', contratto_fine: '2025-11-30' }), OGGI).azione).toBeNull();
  });
  it('date uguali: niente da fare', () => {
    expect(decidiRiallineo(riga({ data_cessazione: '2026-03-31' }), OGGI).azione).toBeNull();
  });
});
