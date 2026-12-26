'use client';

// Modello scelto in «Configurazione» di Ordini produzione: vale per tutti i passi e resta dopo aver cambiato pagina.
import { useSyncExternalStore } from 'react';

const CHIAVE = 'ordini.modello';
const EVENTO = 'ordini-modello';

const ascolta = (f: () => void) => {
  window.addEventListener(EVENTO, f);
  return () => window.removeEventListener(EVENTO, f);
};

export function useModelloScelto(): [string, (m: string) => void] {
  const modello = useSyncExternalStore(ascolta, () => sessionStorage.getItem(CHIAVE) ?? '', () => '');
  return [modello, (m: string) => { sessionStorage.setItem(CHIAVE, m); window.dispatchEvent(new Event(EVENTO)); }];
}
