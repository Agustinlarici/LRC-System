import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('../logger.js', () => ({ logger: { error: h.error, info: vi.fn(), warn: vi.fn() } }));

import { installProcessHandlers } from '../process-handlers.js';

describe('installProcessHandlers', () => {
  const exit = vi.fn();
  let prima: { r: NodeJS.UnhandledRejectionListener[]; u: NodeJS.UncaughtExceptionListener[] };

  beforeEach(() => {
    h.error.mockClear(); exit.mockClear();
    prima = { r: process.listeners('unhandledRejection'), u: process.listeners('uncaughtException') };
    installProcessHandlers(exit);
  });
  afterEach(() => {
    // Toglie solo i listener aggiunti dal test (vitest ha i suoi)
    for (const l of process.listeners('unhandledRejection')) if (!prima.r.includes(l)) process.off('unhandledRejection', l);
    for (const l of process.listeners('uncaughtException')) if (!prima.u.includes(l)) process.off('uncaughtException', l);
  });

  it('promessa rifiutata: si registra e il processo non esce', () => {
    const [l] = process.listeners('unhandledRejection').filter(x => !prima.r.includes(x));
    l(new Error('sync fallita'), Promise.resolve());
    expect(h.error).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();
  });

  it('eccezione non gestita: si registra e il processo esce con 1', () => {
    const [l] = process.listeners('uncaughtException').filter(x => !prima.u.includes(x));
    l(new Error('stato corrotto'), 'uncaughtException');
    expect(h.error).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });
});
