'use client';

// Le pagine delle schede sono le stesse in «Programma produzione (schede)» e in «Ordini produzione»:
// i collegamenti restano dentro la sezione da cui si è entrati.
import { usePathname } from 'next/navigation';

export function usePercorso() {
  const ordini = usePathname().startsWith('/ordini-produzione');
  return {
    ordini,
    /** Nome della pagina principale, per la freccia indietro */
    casa: ordini ? 'Commesse' : 'Programma produzione (schede)',
    a: (href: string) => (ordini ? href.replace(/^\/ferrari\/(\d)/, '/ordini-produzione/scheda/$1').replace(/^\/ferrari/, '/ordini-produzione') : href),
  };
}
