-- «Ordini produzione»: sigle della scheda associate ai componenti del catalogo (una proposta nasce dalle note degli ordini, la approva una persona).
-- Tabella nuova, nessun dato esistente toccato: il codice precedente continua a funzionare con questo schema.
CREATE TABLE IF NOT EXISTS ferrari_sigla_componente (
  id           SERIAL      PRIMARY KEY,
  modello      TEXT        NOT NULL,                       -- modello del catalogo (es. F171VS)
  sigla        TEXT        NOT NULL,                       -- sigla della scheda, maiuscola
  componente   TEXT        NOT NULL,                       -- nome del componente nel catalogo
  stato        TEXT        NOT NULL DEFAULT 'proposta' CHECK (stato IN ('proposta', 'approvata', 'scartata')),
  origine      TEXT        NOT NULL DEFAULT 'automatica' CHECK (origine IN ('automatica', 'manuale')),
  n_note       INTEGER     NOT NULL DEFAULT 0,             -- in quante commesse la sigla compare nelle note del componente
  n_totale     INTEGER     NOT NULL DEFAULT 0,             -- quante commesse ha il componente
  creato_da    TEXT        NOT NULL,
  creato_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  deciso_da    TEXT,
  deciso_at    TIMESTAMPTZ,
  UNIQUE (modello, sigla, componente)
);
CREATE INDEX IF NOT EXISTS idx_ferrari_sigla_comp_stato ON ferrari_sigla_componente (stato);
