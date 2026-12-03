-- Quality Control Station: più stazioni («tavoli») sulla stessa fase.
--  1. La chiamata di iKnow può arrivare SENZA commessa: allora l'ordine si identifica col seriale.
--  2. La chiamata porterà il modello (campo `modello`): colonna nuova, può restare vuota.
--  3. Filtri per stazione: una stazione senza filtri prende tutto delle sue fasi (come prima);
--     con filtri, solo gli ordini che li soddisfano.
-- Solo aggiunte e un NOT NULL tolto: il codice vecchio regge lo schema nuovo (a parte gli ordini senza commessa).

ALTER TABLE photo_jobs ALTER COLUMN commessa DROP NOT NULL;
ALTER TABLE photo_jobs ADD COLUMN IF NOT EXISTS modello TEXT;

-- Senza commessa serve almeno il seriale, altrimenti l'ordine non è identificabile
ALTER TABLE photo_jobs DROP CONSTRAINT IF EXISTS photo_jobs_identificabile;
ALTER TABLE photo_jobs ADD CONSTRAINT photo_jobs_identificabile CHECK (commessa IS NOT NULL OR seriale IS NOT NULL);

-- L'indice «un solo ordine aperto» (commessa, fase, seriale, componente) non vede i NULL come uguali:
-- per gli ordini senza commessa vale la chiave (fase, seriale, componente).
CREATE UNIQUE INDEX IF NOT EXISTS photo_jobs_uno_aperto_senza_commessa
  ON photo_jobs (phase, seriale, COALESCE(componente, ''))
  WHERE commessa IS NULL AND status IN ('pending', 'claimed');

-- Filtri per stazione. Stesso campo: basta che UNA regola «positiva» coincida (O). Campi diversi: tutti (E).
-- Una regola con negate = true esclude (es. modello NON comincia con F). Campo vuoto nell'ordine: le regole
-- positive non coincidono, quelle negative sì.
CREATE TABLE IF NOT EXISTS photo_station_rules (
  id         SERIAL   PRIMARY KEY,
  station_id INTEGER  NOT NULL REFERENCES photo_stations(id) ON DELETE CASCADE,
  field      TEXT     NOT NULL CHECK (field IN ('modello', 'componente', 'commessa', 'seriale')),
  op         TEXT     NOT NULL CHECK (op IN ('equals', 'starts_with')),
  negate     BOOLEAN  NOT NULL DEFAULT FALSE,
  value      TEXT     NOT NULL CHECK (length(value) BETWEEN 1 AND 64)
);
CREATE INDEX IF NOT EXISTS photo_station_rules_station_idx ON photo_station_rules (station_id);
