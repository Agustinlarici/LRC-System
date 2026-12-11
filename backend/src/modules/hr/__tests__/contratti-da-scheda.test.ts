import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../db/client.js', () => ({ db: Object.assign(() => Promise.resolve([]), { begin: vi.fn() }) }));
vi.mock('../../../lib/logger.js', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.hoisted(() => { process.env.JWT_SECRET = 'test'; });   // lib/auth.js lo richiede all'import

import { tipoDaScheda, problemaContrattoDaScheda } from '../contracts.js';

const scheda = (o: object) => ({ id: 1, matricola: null, mansione: null, tipo_contratto: null, stato: 'attivo', data_assunzione: '2024-01-01', data_cessazione: null, ...o });

describe('contratto ricavato dalla scheda', () => {
  it('il tipo si ricava da «tipo contratto»: interinale, esterno, altrimenti STR', () => {
    expect(tipoDaScheda('INTERINALE')).toBe('INTERINALE');
    expect(tipoDaScheda('Interinale a tempo')).toBe('INTERINALE');
    expect(tipoDaScheda('ESTERNO')).toBe('ESTERNO');
    expect(tipoDaScheda('Tempo indeterminato')).toBe('STR');
    expect(tipoDaScheda(null)).toBe('STR');
  });
  it('scheda normale (aperta o chiusa): si può creare', () => {
    expect(problemaContrattoDaScheda(scheda({}))).toBeNull();
    expect(problemaContrattoDaScheda(scheda({ stato: 'cessato', data_cessazione: '2025-06-30' }))).toBeNull();
    expect(problemaContrattoDaScheda(scheda({ data_cessazione: '2024-01-01' }))).toBeNull();
  });
  it('senza assunzione, cessazione prima dell\'assunzione o cessato senza data: non si crea', () => {
    expect(problemaContrattoDaScheda(scheda({ data_assunzione: null }))).toMatch(/assunzione/);
    expect(problemaContrattoDaScheda(scheda({ data_cessazione: '2023-12-31' }))).toMatch(/prima/);
    expect(problemaContrattoDaScheda(scheda({ stato: 'cessato' }))).toMatch(/cessato senza data/);
  });
});
