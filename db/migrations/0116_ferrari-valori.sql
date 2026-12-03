-- Valori di Ferrari: «come si scrive» → «valore unico», per gruppo (es. COLORI: «NERO DS 1250», «NERO OPACO» → NERO OPACO).
-- Una sequenza delle regole puo' cercare «@COLORI» (tutti i modi di scrivere un colore) e la regola aggiunge il valore unico:
-- cosi' la scheda e l'ordine, scritti in modo diverso, danno lo stesso risultato.
-- Tabella nuova (nessun dato esistente toccato): il codice precedente continua a funzionare con questo schema.
CREATE TABLE IF NOT EXISTS ferrari_valore (
  id             BIGSERIAL PRIMARY KEY,
  gruppo         TEXT        NOT NULL,                       -- es. COLORI (maiuscolo, spazi compressi)
  alias          TEXT        NOT NULL,                       -- come si scrive (maiuscolo, senza accenti, spazi compressi)
  valore         TEXT        NOT NULL,                       -- il valore unico
  creato_da      TEXT,
  aggiornato_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (gruppo, alias)
);
