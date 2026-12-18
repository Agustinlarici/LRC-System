-- Ordini produzione: siglas per cui NON si segnala «IA ≠ lettura» (la IA e la VM leggono in modo diverso ma non interessa).
-- Solo in aggiunta: una tabella nuova, nessun dato esistente toccato. Vuota = come prima (si segnala tutto).
CREATE TABLE IF NOT EXISTS ordini_ia_sigla_ignorata (
  sigla      TEXT        PRIMARY KEY,
  creata_da  TEXT        NOT NULL,
  creata_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
