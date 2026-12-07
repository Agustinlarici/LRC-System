-- Catalogo dei componenti per modello (Programma produzione schede): per ogni modello, i componenti (un codice articolo = un componente).
-- Quello che scrive una persona (origine 'manuale') e' sempre approvato e non lo cambia nessun automatismo.
-- Quello che trova il programma nei pedidi (origine 'automatica') nasce come 'proposta' e vale solo dopo l'approvazione.
-- Se il programma legge un nome diverso da quello approvato, non lo cambia: lo mette in nome_proposto, da approvare o scartare.
CREATE TABLE IF NOT EXISTS ferrari_catalogo_componente (
  id              SERIAL      PRIMARY KEY,
  modello         TEXT        NOT NULL,
  codice_articolo TEXT        NOT NULL,
  nome            TEXT        NOT NULL,
  origine         TEXT        NOT NULL CHECK (origine IN ('manuale', 'automatica')),
  stato           TEXT        NOT NULL CHECK (stato IN ('proposta', 'approvata', 'rifiutata')),
  nome_proposto   TEXT,                                   -- lettura automatica diversa dal nome approvato, in attesa di decisione
  nome_scartato   TEXT,                                   -- nome proposto che una persona ha scartato: non si ripropone
  n_commesse      INTEGER     NOT NULL DEFAULT 0,         -- in quante commesse e' stato visto (nell'ultima ricerca)
  esempio         TEXT,                                   -- descrizione di un pedido da cui e' stato letto
  creato_da       TEXT        NOT NULL,
  creato_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  deciso_da       TEXT,
  deciso_at       TIMESTAMPTZ,
  UNIQUE (modello, codice_articolo)
);
CREATE INDEX IF NOT EXISTS idx_ferrari_catalogo_stato ON ferrari_catalogo_componente (stato);
