-- Regole di lettura di Ferrari («Lettura e controllo»): una riga = una regola semplice, come in fatturazione.
-- Fino a 3 parole da cercare in ordine (ognuna con la sua distanza), la parola da leggere e i componenti a cui si aggiunge.
-- Ogni regola dice se vale per la scheda e/o per la descrizione degli ordini: le stesse regole leggono i due testi.
-- Tabella nuova (nessun dato esistente toccato): il codice precedente continua a funzionare con questo schema.
CREATE TABLE IF NOT EXISTS ferrari_lettura_regola (
  id             BIGSERIAL PRIMARY KEY,
  ordine         INTEGER     NOT NULL,
  nome           TEXT        NOT NULL,
  attiva         BOOLEAN     NOT NULL DEFAULT true,
  modello        TEXT        NOT NULL DEFAULT '*',          -- '*' = tutti i modelli
  passi          JSONB       NOT NULL,                      -- [{ cerca: [parole], finestra: n | null }], da 1 a 3
  legge          INTEGER,                                   -- quale passo si legge (1-3); NULL = l'ultimo
  componenti     JSONB       NOT NULL,                      -- [nomi dei componenti]
  su_scheda      BOOLEAN     NOT NULL DEFAULT true,
  su_ordine      BOOLEAN     NOT NULL DEFAULT true,
  creato_da      TEXT,
  aggiornato_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
