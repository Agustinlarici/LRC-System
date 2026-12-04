# Lettura e controllo (Ferrari)

Stato: **implementato; da provare con schede e ordini reali.** Pagine: `Programma produzione (schede)` con **un'unica fila di pastiglie**:
*Per sigle · Per componente | Regole · Valori · Controllo ordine* (a sinistra come si guardano le schede, a destra come si leggono e si controllano).
Sono pagine diverse (`/ferrari/lettura`, `/ferrari/lettura/valori`, `/ferrari/lettura/controllo`), non un secondo menu dentro la pagina.
Le «Regole avanzate» (se… allora…, con eccezioni) sono un link in fondo alla pagina Regole. Migrazioni: `0116` (tabella `ferrari_valore`), `0117`
(tabella `ferrari_lettura_regola`) e `0118` (colonna `componenti` nel risultato della IA). Le «Regole dei componenti» (editor se… allora…) restano com'erano e non c'entrano con questa pagina.

## L'idea in una frase

Le **stesse regole** leggono la scheda Excel e la *descrizione aggiuntiva* degli ordini; il programma confronta cosa ha letto
da una parte e dall'altra e avvisa se non coincide.

## Le tre cose da conoscere

1. **Regole** — una riga = una regola (mix tra fatturazione e le regole «se… allora…»):
   - **Cerca**: fino a 3 parole una dopo l'altra, ognuna con la sua **distanza**. Parole separate da virgola = alternative; `@GRUPPO` = tutti i modi di scrivere di quel gruppo (pagina Valori).
   - **Allora** (se la sequenza si trova): aggiungi ai **componenti** la parola letta (di quale «Cerca»; default l'ultima) oppure un **testo fisso**.
   - **Altrimenti** (se la **prima** parola non c'è): aggiungi ai componenti un testo fisso (es. «Standard»). Se la prima parola c'è ma il resto
     non si legge, **non scatta**: non si sa cosa c'è scritto, lo guarda una persona (esito «non letto» nel Controllo).
   - **Vale per**: *Scheda*, *Ordine* o tutti e due.
   - Esempio: `PPE1` → `@COLORI` (≤10) · Allora: Paraurti ← parola di Cerca 2 · Altrimenti: Paraurti ← «Standard».
   - **Nella scheda**: se la prima parola è la sigla di una riga, il resto si cerca nelle **celle di quella riga** (valore, nota,
     descrizione), una per una, **senza distanza**. È il caso normale: `PPE1 | descrizione | NERO`.
   - **Nel testo libero della scheda e nella descrizione degli ordini**: la distanza conta. «Entro N caratteri» si conta dalla fine
     della parola precedente, spazio compreso, e la parola deve starci tutta (come nelle regole della fatturazione). Vuota = ovunque.
   - Solo parole intere, senza maiuscole/accenti; a parità di posizione vince la parola più lunga.
   - **Le stesse regole alimentano «Per componente»** (le regole che valgono per la scheda), insieme alle «Regole dei componenti».
2. **Valori** — per ogni gruppo (es. `COLORI`) i modi in cui si scrive un valore: `NERO DS 1250`, `BLACK MATT` e `NERO OPACO` sono
   tutti **NERO OPACO**. La regola aggiunge il valore unico: scheda e ordine, scritti in modo diverso, danno lo stesso risultato.
3. **Controllo ordine** — si scrive la commessa; per ogni regola e per ogni componente si vede cosa dice la scheda,
   cosa dicono gli ordini e l'esito:

| Esito | Significato |
|---|---|
| **OK** | Scheda e ordine dicono lo stesso valore |
| **Diverso** | Dicono valori diversi |
| **Non letto** | Si nomina la sigla ma il valore non si legge (forse manca un valore in **Valori**): lo guarda una persona |
| **Manca nell'ordine** | La scheda lo dice, l'ordine non nomina nemmeno la sigla |
| **In più nell'ordine** | L'ordine lo dice, la scheda no |

«Non letto» non è «manca»: un colore sconosciuto non deve sembrare una dimenticanza.

## Come si prova (primo giorno)

1. **Valori**: crea il gruppo `COLORI` e, per ogni colore, scrivi come compare nelle schede e negli ordini.
2. **Regole**: scrivi la prima parola (la sigla), poi `@COLORI`; in *Allora* il componente e la parola da leggere; se serve, in *Altrimenti* il testo di riserva. Nome, «Aggiungi regola» e **Salva**.
3. **Controllo ordine**: scrivi una commessa che ha già la scheda e gli ordini.

## La IA come seconda lettura (per intercettare le schede scritte male)

La IA **non riceve le regole**: legge la scheda «sciolta» e dice, per ogni componente, cosa ha capito. Le regole leggono in modo rigido.
Dove le due letture non coincidono c'è una scheda scritta in modo strano o una regola che manca: è quello che si vuole intercettare.
Nella pagina Controllo ordine, sotto la tabella, c'è «Lettura della IA contro le regole»:

| Esito | Significato |
|---|---|
| **Coincide** | La IA e le regole dicono la stessa cosa (anche con parole in più: «NERO OPACO» e «nero opaco satinato») |
| **Diverso** | Dicono cose diverse (es. `TLM15` contro `TML15`, o un valore che manca nei Valori) |
| **Solo la IA** | La IA ha capito qualcosa che nessuna regola legge: manca una regola o la scheda è scritta in modo strano |
| **Solo le regole** | Le regole leggono un valore che la IA non nomina |
| **Senza evidenza** | La citazione della IA non è nella scheda: valore scartato (la IA propone, il codice verifica) |

Si confrontano le regole attive che valgono per la **Scheda** (anche quelle che non valgono per l'Ordine).

**Cosa deve mandare la PC IA** (campo *facoltativo* `componenti` nel risultato, compatibile con la v1: senza, il Controllo scrive
«la PC IA va aggiornata»): una lista `{ componente, valore, evidenza: { riga, citazione } }`. `valore` con parole sue; `citazione` testo
copiato dalla scheda (anche dalla descrizione della riga). I nomi dei componenti sono quelli dello snapshot delle sigle. **Questa parte
va fatta nel repository della PC IA: qui c'è solo il lato VM (contratto, salvataggio — migrazione 0118 — e confronto).**

## Cosa si confronta e cosa no

- Si confrontano le regole **attive**, del modello della scheda, che valgono per **Scheda e Ordine**. Una regola che vale solo per
  una delle due non si confronta (per ora serve solo a leggere: il prezzo e la IA la useranno).
- Gli ordini si cercano per commessa, **ignorando gli zeri iniziali**, in `prod_order_unified` (Confermato e Forecast).
- Il controllo non mostra mai il testo grezzo degli ordini, solo i valori letti.
- La rotta usa il permesso `ferrari_schede`: chi lo ha vede, indirettamente, i valori letti dagli ordini di produzione.
- Salvare le regole (o i valori) sostituisce l'elenco intero: se due persone salvano insieme, vince l'ultima.

## Da verificare con dati reali

- Che la **distanza** (es. 10 caratteri) basti per il testo libero e per gli ordini: un «SI» tra la sigla e il testo consuma caratteri.
- Che la commessa della scheda coincida con quella degli ordini (a parte gli zeri).
- Che le celle della riga (valore, nota, descrizione) siano il posto giusto dove cercare nella scheda.

## Non ancora

- **La PC IA che manda `componenti`** (vedi sopra) e la lettura della IA sulla **descrizione degli ordini** (oggi la IA legge solo la scheda).
- Prezzo in fatturazione e confronto con la foto della QC Station.
- Importare/esportare queste regole da Excel.
