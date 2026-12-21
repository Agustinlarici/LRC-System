-- Ordini produzione: quando scheda e nota ordine non coincidono una persona sceglie quale dei due vale.
-- La decisione riguarda quella differenza precisa: `firma` e' l'impronta dei due valori che si vedevano; se la scheda o la nota
-- cambiano, la firma non corrisponde piu' e la decisione non si applica (la differenza torna a vedersi). Tabella nuova, solo in aggiunta.
CREATE TABLE IF NOT EXISTS ordini_decisione (
  id          BIGSERIAL   PRIMARY KEY,
  commessa    TEXT        NOT NULL,                       -- senza zeri iniziali
  componente  TEXT        NOT NULL,                       -- nome normalizzato
  etichetta   TEXT        NOT NULL,                       -- normalizzata
  firma       TEXT        NOT NULL,
  scelta      TEXT        NOT NULL CHECK (scelta IN ('scheda', 'nota')),
  scheda      TEXT[]      NOT NULL DEFAULT '{}',          -- cosa si vedeva, per lo storico
  nota        TEXT[]      NOT NULL DEFAULT '{}',
  decisa_da   TEXT        NOT NULL,
  decisa_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (commessa, componente, etichetta, firma)
);
CREATE INDEX IF NOT EXISTS idx_ordini_decisione_commessa ON ordini_decisione (commessa);
