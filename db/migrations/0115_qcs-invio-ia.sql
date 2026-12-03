-- Quality Control Station → PC IA: invio delle foto all'IA e risultato.
--  1. Filtri «verso l'IA» per stazione: tra gli ordini che il tavolo prende, quali vanno anche all'IA.
--     Tabella separata da photo_station_rules (stessa forma): il codice vecchio non la conosce e quindi non
--     la scambia per un filtro del tavolo (il rollback regge). Senza filtri qui = NIENTE va all'IA in automatico.
--  2. Su photo_jobs: stato dell'invio (colonna a parte, `status` della cattura non cambia) e risultato.
--  3. Interruttore generale (spento di default): finché qualcuno non lo accende, nessuna foto esce dalla VM.
-- Solo aggiunte con valori di default: il codice vecchio regge lo schema nuovo.

CREATE TABLE IF NOT EXISTS photo_station_ia_rules (
  id         SERIAL   PRIMARY KEY,
  station_id INTEGER  NOT NULL REFERENCES photo_stations(id) ON DELETE CASCADE,
  field      TEXT     NOT NULL CHECK (field IN ('modello', 'componente', 'commessa', 'seriale')),
  op         TEXT     NOT NULL CHECK (op IN ('equals', 'starts_with', 'empty')),
  negate     BOOLEAN  NOT NULL DEFAULT FALSE,
  value      TEXT     NOT NULL DEFAULT '',
  CHECK ((op = 'empty' AND value = '') OR (op <> 'empty' AND length(value) BETWEEN 1 AND 64))
);
CREATE INDEX IF NOT EXISTS photo_station_ia_rules_station_idx ON photo_station_ia_rules (station_id);

ALTER TABLE photo_jobs
  ADD COLUMN IF NOT EXISTS ia_status    TEXT CHECK (ia_status IN ('pending', 'analyzing', 'done', 'error')),  -- NULL = mai mandato
  ADD COLUMN IF NOT EXISTS ia_origin    TEXT CHECK (ia_origin IN ('auto', 'manual')),
  ADD COLUMN IF NOT EXISTS ia_send_n    INTEGER     NOT NULL DEFAULT 0,   -- quante volte è stato (ri)mandato: entra nella chiave di idempotenza
  ADD COLUMN IF NOT EXISTS ia_attempts  INTEGER     NOT NULL DEFAULT 0,   -- tentativi falliti dell'invio corrente (rete/5xx)
  ADD COLUMN IF NOT EXISTS ia_remote_id TEXT,
  ADD COLUMN IF NOT EXISTS ia_next_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ia_result    JSONB,
  ADD COLUMN IF NOT EXISTS ia_error     TEXT,
  ADD COLUMN IF NOT EXISTS ia_sent_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ia_done_at   TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS photo_jobs_ia_attivi ON photo_jobs (ia_next_at, id) WHERE ia_status IN ('pending', 'analyzing');

CREATE TABLE IF NOT EXISTS photo_ia_config (
  id         SMALLINT    PRIMARY KEY CHECK (id = 1),
  enabled    BOOLEAN     NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO photo_ia_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
