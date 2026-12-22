-- Fatturazione: incremento colore di BC (LSA_COLORINCREM + LSA_FAMILYCOLOR) per articolo, descrizione e data di spedizione, letto in sincronizzazione.
-- Solo colonne nuove nullable: il codice precedente regge lo schema. NULL = non letto (righe vecchie o lettura da BC fallita).
-- colore_stato: ok (un colore vince) / assente (articolo non in COLORINCREM) / nessun_colore (articolo in tabella ma nessuna parola chiave valida nella descrizione) / ambiguo (pareggio di priorita' con importi diversi).
ALTER TABLE fatt_riga ADD COLUMN IF NOT EXISTS colore_stato  TEXT;
ALTER TABLE fatt_riga ADD COLUMN IF NOT EXISTS colore_prezzo NUMERIC(18,5);
ALTER TABLE fatt_riga ADD COLUMN IF NOT EXISTS colore_codice TEXT;
