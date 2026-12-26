# Schede commesse (rotta `/ordini-produzione`, prima «Ordini produzione»)

Sezione nuova che legge le **schede Excel** e la **nota ordine** (descrizioni degli ordini, già in `prod_order_unified`), le confronta e
avvisa quando non coincidono. Convive con «Programma produzione (schede)» (`/ferrari`) finché questo non si spegne.
Sta nel menu **Logistica**; è pensata per passare ad **Amministrazione**.

## Pagine (`/ordini-produzione`)

In vista ci sono solo **Commesse** e **Componenti**. «Configurazione» (solo con gestione di `ferrari_schede`) guida in sei passi,
con il modello scelto in alto, lo stato calcolato dai dati e un aiuto «i» per ogni passo:

| Passo | Pagina | Cosa fa |
|---|---|---|
| 1 Componenti | `catalogo` | Componenti per modello (proposti dagli ordini, approvati da una persona) |
| 2 Colori | `colori` | Come si scrive ogni colore (`@COLORI` e altri gruppi) |
| 3 Regole | `regole` | Cosa leggere nella scheda e nella nota; una regola può valere per più componenti |
| 4 Associazioni | `associazioni` | A quale componente appartiene ogni sigla |
| 5 Regole SOP | `sop/regole` | Da dove viene ogni colonna del SOP |
| 6 Controllo SOP | `sop` | Differenze fra il SOP e quello che leggono le regole |

Le voci di «Altro» sono Categorie, Prezzi (prova, permesso **`fatturazione`**), Impostazioni schede ed Elaborazione IA.
Scheda, elaborazione, impostazioni, revisione, scambio, consulta e conoscenza sono le stesse pagine di `/ferrari`, aperte sotto
`/ordini-produzione` (`lib/ordini-percorso.ts` tiene i collegamenti nella sezione).

I prezzi non si vedono con il solo permesso delle schede: le rotte `/api/ferrari/prezzi/*` usano `requireModule/requireManage('fatturazione')`.

## Come passare ad Amministrazione

1. `frontend/src/lib/modules.ts`: cambiare `group: 'Logistica'` in `group: 'Amministrazione'` nella voce `/ordini-produzione`. Nient'altro: le rotte, i permessi e
   la mappa del menu (`Sidebar.tsx`) non dipendono dal gruppo.
2. Permessi (decisione di chi amministra): oggi chi ha `ferrari_schede` vede Commesse/Regole/Catalogo e chi ha `fatturazione` vede anche Prezzi.
   Se si vuole un permesso proprio per la sezione: nuovo `ModuleKey` in `backend/src/lib/auth.ts` + migrazione dei permessi + cambio delle rotte
   `/api/ferrari/{ordini-*,regole-ordini,catalogo,valori}` (oggi `VISTA = ferrari_schede`) e di `Sidebar.tsx`. Da fare in una PR a parte.
3. Quando «Prezzi (prova)» coincide con la fatturazione e si decide di adottarlo, la fatturazione si cambia in una PR a parte (non in questa sezione).

## Prezzi (prova): come funziona

- Regola di prezzo = articolo (o `*`) + fino a 3 condizioni sui valori di un componente (es. `Colore` = `ROSSO`) + prezzo. I prezzi di **tutte** le regole
  che coincidono si **sommano** (come la fatturazione di oggi, così il confronto è alla pari).
- Per ogni riga di `fatt_riga`: prezzo attuale (stesse funzioni e stesse query della pagina Fatturazione, in sola lettura) e prezzo nuovo
  (valori dei componenti della commessa: vale la nota, altrimenti la scheda; se scheda e nota non coincidono la riga si segnala).
- Esito: `uguale`, `diverso`, `senza dati` (la riga non ha un componente: ordini non arrivati o codice articolo fuori catalogo).
- Non scrive niente in `fatt_*`. Nessun dato di fatturazione cambia.

## Ipotesi da verificare con dati reali

- Il codice di vendita del despacho (`fatt_riga.article_code`) coincide con il `codice_articolo` degli ordini/catalogo.
- Il modello nei pedidi (`F171`) e nella scheda (`F171VS`) si confrontano per prefisso.
- Le commesse si confrontano senza zeri iniziali.

## Prima di spegnere i sistemi vecchi

- Prezzi (prova) senza «diverso» né «senza dati» su un periodo significativo, o con differenze spiegate una per una.
- Le schede caricate dalla pagina nuova passano dalla stessa analisi IA e dallo stesso controllo della vecchia.
- Revisione, sigle da decidere e modifiche dalla PC IA vivono ancora in `/ferrari/*`: vanno portate prima di spegnere `/ferrari`.

## Regole in tabella (una riga = una regola)

- **Pagina Regole:** una tabella come quella della fatturazione. Una riga ha la parte **scheda** (sigle + «cosa leggo») e/o la parte **nota** (fino a 3 parole in ordine, ognuna con la sua distanza in caratteri). Si aggiunge dalla riga in alto, si modifica sulla riga, si filtra.
- **Excel:** «Scarica Excel» / «Carica Excel». Una regola uguale (modello + etichetta + sigle + parole) si aggiorna, altrimenti si aggiunge. Colonne: Attiva, Modello, Componenti, Etichetta, Sigle scheda, Cosa leggo, Gruppo colori, Distanza scheda, Cerca 1-3 con Distanza 1-3, Tutti i valori, Se non lo trova, Nome. Massimo 5000 regole.
- **Scheda «Colori, altrimenti il testo»:** cerca i colori di «Colori e varianti» in tutta la riga della sigla (descrizione, valore, nota, testo libero; con «Distanza scheda» solo nei primi N caratteri). Se non trova nessun colore, mette quello che c'è.
- **Differenza dalla fatturazione:** la nota cerca **parole intere**, senza distinguere maiuscole e accenti (la fatturazione cerca per pezzo di testo: «GPE1» trova anche «GPE10»). Inoltre restituisce quello che ha trovato (il colore), non solo «trovato / non trovato».
- **Marca «IA ≠ lettura» (pagina Componenti):** usa le discrepanze che la IA di `/ferrari` ha già salvato per le sigle della regola. Non chiede niente in più alla IA, non cambia l'esito del sistema vecchio e non decide nulla.
- **La IA resta libera:** la scheda va alla PC IA intera, indipendentemente dalle regole. Le regole non limitano cosa legge.

## Associazioni sigle ↔ componenti

- **Pagina Associazioni:** «Calcola proposte» legge le note degli articoli di ogni componente aprobado del catalogo e propone le sigle delle schede (del modello) che compaiono come **parola intera** in almeno 3 commesse e nel 60 % di quelle del componente (soglie scelte a mano, in `associazioni-base.ts`: da verificare con dati reali).
- **Decide una persona:** le proposte si approvano o si scartano; quello che si scrive a mano è approvato subito e il calcolo non lo cambia più. Un nuovo calcolo toglie solo le proposte automatiche non più confermate dai dati.
- **Effetto:** una regola con «Componenti» vuoto si applica ai componenti a cui le sue sigle sono associate (approvate) per il modello della scheda. Con i componenti scritti vale quello che è scritto.
- **Segnali:** una sigla associata a più di 2 componenti dello stesso modello è marcata «in molti componenti».
- **Privacy:** la risposta non contiene mai il testo degli ordini, solo i conteggi.
- **Migrazione:** `0129_ordini-associazioni.sql` (tabella nuova `ferrari_sigla_componente`, additiva).
