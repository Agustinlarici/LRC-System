-- Fatturazione: prezzo di listino BC (Sales Price) alla data di spedizione, per articolo e cliente, letto in sincronizzazione.
-- Solo colonne nuove nullable: il codice precedente regge lo schema. NULL = non letto (righe vecchie o lettura da BC fallita).
-- listino_stato: ok (c'e' un prezzo valido) / assente (nessun prezzo per quell'articolo e cliente) / scaduto (ci sono prezzi ma nessuno valido a quella data) / ambiguo.
ALTER TABLE fatt_riga ADD COLUMN IF NOT EXISTS listino_stato  TEXT;
ALTER TABLE fatt_riga ADD COLUMN IF NOT EXISTS listino_prezzo NUMERIC(18,5);
