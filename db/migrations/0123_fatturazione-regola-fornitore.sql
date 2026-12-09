-- Fatturazione: regole «per fornitore». Una marca tra parentesi quadre nella descrizione (es. [CPC], [ZANASI])
-- fa cercare in BC da quale fornitore e' arrivato un componente della distinta base; il prezzo dipende dal fornitore.
-- Solo tabella e colonna nuove (con default): il codice precedente regge lo schema nuovo.
CREATE TABLE IF NOT EXISTS fatt_regola_forn (
  id            BIGSERIAL     PRIMARY KEY,
  nome          TEXT          NOT NULL DEFAULT '',
  attiva        BOOLEAN       NOT NULL DEFAULT true,
  marca         TEXT          NOT NULL,                 -- senza parentesi, maiuscola (CPC)
  article_code  TEXT          NOT NULL DEFAULT '*',     -- codice di vendita, maiuscolo; '*' = tutti
  fornitore     TEXT          NOT NULL,                 -- Buy-from Vendor No_ (es. F3454)
  prezzo        NUMERIC(12,2) NOT NULL,
  creato_da     TEXT,
  aggiornato_at TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (marca, article_code, fornitore)
);

-- Fornitori trovati in BC per la riga (codici separati da virgola); si riempie in sincronizzazione solo per le righe con una marca.
ALTER TABLE fatt_riga ADD COLUMN IF NOT EXISTS fornitori TEXT NOT NULL DEFAULT '';
