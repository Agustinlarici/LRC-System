import { beforeEach, describe, expect, it, vi } from 'vitest';

// Ogni lettura da BC usa un pool PROPRIO: il pool globale di mssql e' condiviso con EDI/webddt/packing e il loro close() lo chiuderebbe sotto la sincronizzazione.
const m = vi.hoisted(() => ({ connectGlobale: vi.fn(), creati: 0, chiusi: 0 }));
vi.mock('mssql', () => {
  class ConnectionPool {
    constructor() { m.creati++; }
    async connect() { return this; }
    request() { const r = { input: () => r, query: async () => ({ recordset: [] }) }; return r; }
    async close() { m.chiusi++; }
  }
  const sql = { ConnectionPool, connect: m.connectGlobale, NVarChar: () => 'nvarchar', Int: 'int' };
  return { default: sql, ...sql };
});
vi.mock('../../edi/dynamics-client.js', () => ({ getDynamicsConfig: () => ({}) }));

import { getColori, getFatturato, getListino } from '../bc.js';

describe('fatturazione/bc: pool proprio', () => {
  beforeEach(() => { m.connectGlobale.mockClear(); m.creati = 0; m.chiusi = 0; });

  it('listino, colore e fatturato non toccano il pool globale e chiudono solo il proprio', async () => {
    await getListino(['A1']);
    await getColori(['A1']);
    await getFatturato([{ order_no: 'OV1', order_line_no: 10000 }]);
    expect(m.connectGlobale).not.toHaveBeenCalled();
    expect(m.creati).toBe(3);
    expect(m.chiusi).toBe(3);
  });
});
