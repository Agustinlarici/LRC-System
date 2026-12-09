-- Fatturazione: «LSA Model» della riga ordine di vendita (BC), mostrato dopo la descrizione articolo.
-- Colonna con default vuoto: il codice vecchio regge lo schema nuovo; si riempie alla prossima sincronizzazione.
ALTER TABLE fatt_riga ADD COLUMN IF NOT EXISTS lsa_model TEXT NOT NULL DEFAULT '';
