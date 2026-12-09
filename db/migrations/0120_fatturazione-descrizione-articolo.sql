-- Fatturazione: descrizione dell'articolo (riga ordine di vendita in BC), mostrata dopo il codice.
-- Colonna con default vuoto: il codice vecchio regge lo schema nuovo; si riempie alla prossima sincronizzazione.
ALTER TABLE fatt_riga ADD COLUMN IF NOT EXISTS descrizione_articolo TEXT NOT NULL DEFAULT '';
