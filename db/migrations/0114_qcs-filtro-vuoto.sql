-- Filtri delle stazioni QC: nuovo operatore «empty» (campo vuoto). Serve a dire «la commessa NON deve essere vuota»
-- (negate = true) o «solo ordini senza commessa» (negate = false). Per `empty` il valore resta stringa vuota.
-- Si sostituiscono solo i due CHECK della tabella (nata nella 0113): nessun dato da cambiare.
ALTER TABLE photo_station_rules DROP CONSTRAINT IF EXISTS photo_station_rules_op_check;
ALTER TABLE photo_station_rules DROP CONSTRAINT IF EXISTS photo_station_rules_value_check;
ALTER TABLE photo_station_rules ADD CONSTRAINT photo_station_rules_op_check CHECK (op IN ('equals', 'starts_with', 'empty'));
ALTER TABLE photo_station_rules ADD CONSTRAINT photo_station_rules_value_check
  CHECK ((op = 'empty' AND value = '') OR (op <> 'empty' AND length(value) BETWEEN 1 AND 64));
