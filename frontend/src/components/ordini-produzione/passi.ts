import type { Guida } from './Aiuto';

export interface Passo { href: string; nome: string; breve: string; guida: Guida }

// I passi della configurazione, nell'ordine in cui vanno fatti.
export const PASSI: Passo[] = [
  {
    href: '/ordini-produzione/catalogo', nome: 'Componenti', breve: 'I pezzi di ogni modello.',
    guida: {
      cosa: "L'elenco dei componenti di ogni modello: un codice articolo = un componente. Tutti i passi dopo si basano su questo.",
      fare: ['Premi «Cerca negli ordini».', 'Approva o scarta ogni proposta.', 'Per molti codici insieme usa «Carica Excel» con le colonne Codice, Modello, Componente: quello che carichi è già approvato.'],
      esempio: 'F171VS-PARAURTI ANTERIORE  →  modello F171VS, componente «Paraurti anteriore»',
      finito: 'Non resta nessuna proposta da approvare.',
      problema: 'I codici senza il modello nella descrizione vengono ignorati dalla ricerca: aggiungili a mano.',
    },
  },
  {
    href: '/ordini-produzione/colori', nome: 'Colori', breve: 'Come si scrive ogni colore. Vale per tutti i modelli.',
    guida: {
      cosa: 'Lo stesso colore si scrive in modi diversi. Qui dici a quale valore unico corrisponde ogni scrittura. Le regole usano un gruppo con @NOME (es. @COLORI).',
      fare: ['Apri il gruppo (o creane uno nuovo).', 'Scrivi una riga per ogni modo di scrivere: a sinistra come compare, a destra il valore unico.', 'Salva.'],
      esempio: 'ROSSO COR = ROSSO CORSA',
      finito: 'I colori che compaiono nelle schede e nelle note sono scritti.',
      problema: 'Una riga senza «=» vale come il suo stesso valore. Se un colore non viene letto, manca il modo in cui è scritto.',
    },
  },
  {
    href: '/ordini-produzione/regole', nome: 'Regole', breve: 'Cosa leggere nella scheda e nella nota ordine.',
    guida: {
      cosa: 'Una riga = una regola. La parte «Scheda» legge sotto una sigla; la parte «Nota» cerca fino a 3 parole in ordine nel testo dell’ordine. Si può usare una sola delle due.',
      fare: ['Scrivi la sigla e cosa leggere.', 'Nella parte «Nota» scrivi le parole: virgola = alternative, @COLORI = gruppo di colori, PAROL* = inizio di parola.', 'Scrivi il componente, oppure lascialo vuoto: lo prenderà dalle Associazioni (passo 4).', 'Prova la regola con un numero di commessa prima di salvarla.'],
      esempio: 'Sigla DRM1 · Cosa leggo: Colori, altrimenti il testo',
      finito: 'Le regole che ti servono sono scritte e attive.',
      problema: '«Senza componente» non è un errore finché non hai fatto il passo 4. Le parole della nota si cercano intere.',
    },
  },
  {
    href: '/ordini-produzione/associazioni', nome: 'Associazioni', breve: 'A quale componente appartiene ogni sigla.',
    guida: {
      cosa: 'Collega le sigle delle schede ai componenti. Le regole senza componente scritto si applicano dove le loro sigle sono associate.',
      fare: ['Premi «Calcola proposte»: legge le note degli ordini dei componenti.', 'Approva le proposte giuste e scarta le altre.', 'Aggiungi a mano quelle che mancano: valgono subito.'],
      finito: 'Non resta nessuna proposta e nessuna regola è «senza componente».',
      problema: 'Se non escono proposte, controlla che i componenti siano approvati (passo 1) e che gli ordini siano arrivati.',
    },
  },
  {
    href: '/ordini-produzione/sop/regole', nome: 'Regole SOP', breve: 'Da dove viene ogni colonna del SOP.',
    guida: {
      cosa: 'Il SOP è il riepilogo fatto a mano. Qui dici da quale componente si ricava ogni sua colonna, per poterli confrontare.',
      fare: ['Carica l’Excel del SOP (una riga per commessa): le colonne vengono da lì.', 'Premi «Aggiungi le regole suggerite».', 'Completa a mano le colonne che restano e salva.'],
      finito: 'Hanno una regola tutte le colonne che vuoi controllare.',
      problema: 'Le colonne senza regola non si controllano: non compaiono differenze.',
    },
  },
  {
    href: '/ordini-produzione/sop', nome: 'Controllo SOP', breve: 'Verifica che la configurazione legga giusto.',
    guida: {
      cosa: 'Confronta il SOP con quello che le regole leggono dalle schede.',
      fare: ['Apri «Differenze».', 'Per ogni differenza: correggi la regola, oppure segnala come vista con una nota.', 'Con «Scarica differenze» le porti in Excel.'],
      finito: 'Non restano differenze da vedere.',
      problema: 'Le commesse senza scheda caricata non si possono confrontare.',
    },
  },
];
