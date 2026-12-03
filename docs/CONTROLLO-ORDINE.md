# Controllo scheda ↔ ordine (Ferrari)

Stato: **implementato; da provare con schede e ordini reali.** Pagine: `Programma produzione (schede)` → **Controllo ordine**,
**Regole**, **Valori**. Migrazione: `0116` (tabella `ferrari_valore`).

## L'idea in una frase

Le **stesse regole** leggono la scheda Excel e la *descrizione aggiuntiva* degli ordini; il programma confronta cosa ha letto
da una parte e dall'altra e avvisa se non coincide.

## Le tre cose da conoscere

1. **Regola con «si legge (sequenza)»** — es. *«si legge `PPE1`, poi entro 10 caratteri `@COLORI`»*, e *allora aggiungi «la parola letta»
   a Paraurti e Spoiler*. «Entro N caratteri» conta dalla fine della parola precedente, spazio compreso, e la parola deve starci tutta
   (come nelle regole della fatturazione). Una sigla sola, senza altra parola, non e' una sequenza: si usa «ha» come prima.
2. **Valori** — per ogni gruppo (es. `COLORI`) i modi in cui si scrive un valore: `NERO DS 1250`, `BLACK MATT` e `NERO OPACO` sono
   tutti **NERO OPACO**. «@COLORI» in una sequenza cerca tutti quei modi e la regola aggiunge il valore unico. Ogni colore ha il suo valore.
3. **Controllo ordine** — si scrive la commessa; per ogni regola con sequenza e per ogni componente si vede cosa dice la scheda,
   cosa dicono gli ordini e l'esito:

| Esito | Significato |
|---|---|
| **OK** | Scheda e ordine dicono lo stesso valore |
| **Diverso** | Dicono valori diversi |
| **Non letto** | Si nomina la sigla ma il valore non si legge (forse manca un valore in **Valori**): lo guarda una persona |
| **Manca nell'ordine** | La scheda lo dice, l'ordine non nomina nemmeno la sigla |
| **In più nell'ordine** | L'ordine lo dice, la scheda no |

«Non letto» non e' «manca»: un colore sconosciuto non deve sembrare una dimenticanza.

## Come si prova (primo giorno)

1. **Valori**: crea il gruppo `COLORI` e, per ogni colore, scrivi come compare nelle schede e negli ordini.
2. **Regole**: nuova regola → condizione «si legge (sequenza)» → passi: `PPE1` e poi `@COLORI` entro 10 caratteri → azione «la parola letta»
   su un componente. Il pannello «Prova» a destra mostra cosa legge dalla scheda di una commessa.
3. **Controllo ordine**: scrivi la stessa commessa.

## Cosa si confronta e cosa no

- Solo le regole **con una sequenza**: le altre (es. «se la scheda ha AS06») valgono solo per la scheda e su un testo libero darebbero
  sempre «manca». Un'opzione esplicita «vale per scheda / ordine» arrivera' con una migrazione.
- Gli ordini si cercano per commessa, **ignorando gli zeri iniziali**, in `prod_order_unified` (Confermato e Forecast).
- Il controllo non mostra mai il testo grezzo degli ordini, solo i valori letti.
- La rotta usa il permesso `ferrari_schede`: chi lo ha vede, indirettamente, i valori letti dagli ordini di produzione.

## Da verificare con dati reali

- Che la **finestra** (10 caratteri) basti: un «SI» tra la sigla e il testo libero consuma caratteri.
- Che la commessa della scheda coincida con quella degli ordini (a parte gli zeri).
- La descrizione della sigla (colonna B della scheda) **non** fa parte del testo in cui si cerca la sequenza.

## Non ancora

Prezzo in fatturazione, confronto con la foto della QC Station e seconda lettura con la IA sugli ordini: non sono in questa parte.
