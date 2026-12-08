-- «Ordini produzione»: valori (come si scrive → valore unico, per gruppo) e regole assegnate ai componenti del catalogo.
-- Tabelle nuove, nessun dato esistente toccato: il codice precedente continua a funzionare con questo schema.
CREATE TABLE IF NOT EXISTS ferrari_valore (
  id             BIGSERIAL PRIMARY KEY,
  gruppo         TEXT        NOT NULL,                       -- es. COLORI (maiuscolo, spazi compressi)
  alias          TEXT        NOT NULL,                       -- come si scrive (maiuscolo, senza accenti, spazi compressi)
  valore         TEXT        NOT NULL,                       -- il valore unico
  creato_da      TEXT,
  aggiornato_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (gruppo, alias)
);

-- Una regola si scrive una volta e va in uno o piu' componenti (nomi del catalogo). Parte «scheda» e parte «nota» sono facoltative (JSON validato dal backend).
CREATE TABLE IF NOT EXISTS ferrari_regola_ordine (
  id             SERIAL      PRIMARY KEY,
  nome           TEXT        NOT NULL,
  attiva         BOOLEAN     NOT NULL DEFAULT TRUE,
  modello        TEXT        NOT NULL DEFAULT '*',           -- '*' = tutti i modelli
  etichetta      TEXT        NOT NULL,                       -- come si chiama nel componente (es. Colore)
  componenti     TEXT[]      NOT NULL DEFAULT '{}',          -- nomi dei componenti del catalogo
  scheda         JSONB,                                      -- { sigle: [..], leggi: 'valore'|'descrizione'|'presenza' }
  nota           JSONB,                                      -- { passi: [{ cerca: [..], finestra: n|null }], tutti: bool }
  se_no          TEXT,                                       -- valore se non trova niente
  creato_da      TEXT        NOT NULL,
  creato_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  aggiornato_da  TEXT,
  aggiornato_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
