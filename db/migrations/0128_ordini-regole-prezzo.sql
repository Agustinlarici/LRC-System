-- «Ordini produzione» → Prezzi (prova): regole di prezzo che leggono i valori dei componenti (non il testo).
-- Servono solo per CONFRONTARE con la fatturazione attuale (che non viene toccata): nessuna riga di fatturazione si modifica.
-- Tabella nuova: il codice precedente continua a funzionare con questo schema.
CREATE TABLE IF NOT EXISTS ferrari_regola_prezzo (
  id             SERIAL        PRIMARY KEY,
  nome           TEXT          NOT NULL,
  attiva         BOOLEAN       NOT NULL DEFAULT TRUE,
  article_code   TEXT          NOT NULL DEFAULT '*',           -- codice di vendita, maiuscolo; '*' = tutti
  componente     TEXT,                                         -- nome del componente (catalogo); NULL = quello dell'articolo
  condizioni     JSONB         NOT NULL DEFAULT '[]'::jsonb,   -- [{ etichetta, valori: [..] }]: tutte devono essere vere (max 3)
  prezzo         NUMERIC(12,2) NOT NULL,
  creato_da      TEXT          NOT NULL,
  creato_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  aggiornato_da  TEXT,
  aggiornato_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);
