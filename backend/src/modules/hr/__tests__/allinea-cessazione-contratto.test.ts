import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../db/client.js', () => ({ db: Object.assign(() => Promise.resolve([]), { begin: vi.fn() }) }));
vi.mock('../../../lib/logger.js', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.hoisted(() => { process.env.JWT_SECRET = 'test'; });   // lib/auth.js lo richiede all'import

import { decidiAllineamento } from '../contracts.js';

const ultimo = (fine: string | null) => ({ data_inizio: '2026-01-01', data_fine: fine });

describe('allineamento fine contratto / cessazione', () => {
  it('senza contratti non si fa nulla', () => {
    expect(decidiAllineamento(undefined, '2026-06-30')).toBe('nessun_contratto');
  });
  it('stessa data (o entrambi senza): già uguale', () => {
    expect(decidiAllineamento(ultimo('2026-06-30'), '2026-06-30')).toBe('gia_uguale');
    expect(decidiAllineamento(ultimo(null), null)).toBe('gia_uguale');
  });
  it('data diversa: il contratto si allinea', () => {
    expect(decidiAllineamento(ultimo('2026-03-31'), '2026-06-30')).toBe('allinea');
  });
  it('scheda senza cessazione e contratto chiuso: il contratto si riapre', () => {
    expect(decidiAllineamento(ultimo('2026-03-31'), null)).toBe('allinea');
  });
  it('contratto aperto e scheda con data: il contratto si chiude', () => {
    expect(decidiAllineamento(ultimo(null), '2026-06-30')).toBe('allinea');
  });
  it('fine prima dell\'inizio del contratto: non si allinea', () => {
    expect(decidiAllineamento(ultimo('2026-03-31'), '2025-12-31')).toBe('incompatibile');
  });
});

import { contrattoGiaFinito } from '../contracts.js';

describe('contratto già finito (la sync Osti non lo riapre)', () => {
  it('fine trascorsa o di oggi: già finito; futura o assente: no', () => {
    expect(contrattoGiaFinito('2026-11-30', '2026-12-11')).toBe(true);
    expect(contrattoGiaFinito('2026-12-11', '2026-12-11')).toBe(true);
    expect(contrattoGiaFinito('2026-12-31', '2026-12-11')).toBe(false);
    expect(contrattoGiaFinito(null, '2026-12-11')).toBe(false);
  });
});
