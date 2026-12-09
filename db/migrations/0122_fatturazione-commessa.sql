-- Fatturazione: commessa (LSA Task No_ della riga di spedizione in BC), mostrata dopo LSA Model.
-- Colonna con default vuoto: il codice vecchio regge lo schema nuovo; si riempie alla prossima sincronizzazione.
ALTER TABLE fatt_riga ADD COLUMN IF NOT EXISTS commessa TEXT NOT NULL DEFAULT '';
