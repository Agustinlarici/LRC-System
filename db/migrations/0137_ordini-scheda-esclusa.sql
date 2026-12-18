-- Ordini produzione: una scheda si puo' escludere (con un motivo) solo dalla sezione nuova, senza cambiarne lo stato: «Programma produzione (schede)»
-- continua a vederla. Si puo' ripristinare. Le schede non si cancellano (ferrari_file e' di sola aggiunta, vedi 0063).
-- Solo colonne nuove e nullable (senza valore predefinito: nessuna riscrittura della tabella); il codice precedente regge lo schema.
ALTER TABLE ferrari_file ADD COLUMN IF NOT EXISTS escluso_ordini_at     TIMESTAMPTZ;
ALTER TABLE ferrari_file ADD COLUMN IF NOT EXISTS escluso_ordini_da     TEXT;
ALTER TABLE ferrari_file ADD COLUMN IF NOT EXISTS escluso_ordini_motivo TEXT;
