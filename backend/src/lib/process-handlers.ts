import { logger } from './logger.js';

// Rete di sicurezza del processo. Il backend ha molti lavori in background (sync, cache, scheduler) lanciati senza
// aspettarne l'esito: se uno di questi fallisce senza `catch`, Node di default termina il processo senza lasciare
// nel log il motivo.
export function installProcessHandlers(exit: (code: number) => void = process.exit): void {
  // Promessa rifiutata e dimenticata: si registra e si va avanti (un lavoro secondario non deve fermare la fabbrica)
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, '[process] promessa rifiutata non gestita');
  });
  // Eccezione non gestita: lo stato del processo non è più affidabile → log e uscita; Docker lo riavvia (restart: unless-stopped)
  process.on('uncaughtException', (err) => {
    logger.error({ err }, '[process] eccezione non gestita: il processo si riavvia');
    exit(1);
  });
}
