-- Ordini produzione: sigle scritte in modo diverso nei testi delle schede (es. TML5 per TML05), decise da una persona.
-- sigla NULL = «non e' una sigla» (non si richiede piu'). Solo in aggiunta: una tabella nuova, nessun dato esistente toccato.
CREATE TABLE IF NOT EXISTS ordini_sigla_alias (
  scritto    TEXT        PRIMARY KEY,
  sigla      TEXT,
  creata_da  TEXT        NOT NULL,
  creata_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
