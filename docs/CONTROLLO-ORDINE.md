# Lettura e controllo (Ferrari)

Stato: **implementato; da provare con schede e ordini reali.** Pagina: `Programma produzione (schede)` → **Lettura e controllo**,
con tre solapas: **Regole**, **Valori**, **Controllo ordine**. Migrazioni: `0116` (tabella `ferrari_valore`) e `0117`
(tabella `ferrari_lettura_regola`). Le «Regole dei componenti» (editor se… allora…) restano com'erano e non c'entrano con questa pagina.

## L'idea in una frase

Le **stesse regole** leggono la scheda Excel e la *descrizione aggiuntiva* degli ordini; il programma confronta cosa ha letto
da una parte e dall'altra e avvisa se non coincide.

## Le tre cose da conoscere

1. **Regole** — una riga = una regola (mix tra fatturazione e le regole «se… allora…»):
   - **Cerca**: fino a 3 parole una dopo l'altra, ognuna con la sua **distanza**. Parole separate da virgola = alternative; `@GRUPPO` = tutti i modi di scrivere di quel gruppo (solapa Valori).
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

- **Seconda lettura con la IA** sulla descrizione degli ordini (in parallelo alle regole, per scoprire errori di scrittura come
  TLM15 / TML15): manca da definire cosa risponde la IA; andrà in una colonna «IA» del Controllo. La IA propone, il codice verifica.
- Prezzo in fatturazione e confronto con la foto della QC Station.
- Importare/esportare queste regole da Excel.
