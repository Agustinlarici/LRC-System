-- Fatturazione: valore fatturato di ogni riga di spedizione (letto da BC in sincronizzazione, tabella Sales Invoice Line,
-- incrocio per Order No_ / Order Line No_). Solo colonne nuove nullable: il codice precedente regge lo schema.
-- NULL = non letto da BC (righe vecchie, riga senza ordine o lettura fallita); 0 in fatt_qta = non fatturata.
ALTER TABLE fatt_riga ADD COLUMN IF NOT EXISTS fatt_importo NUMERIC(18,2);   -- somma di Amount delle righe fattura
ALTER TABLE fatt_riga ADD COLUMN IF NOT EXISTS fatt_qta     NUMERIC(18,4);   -- somma di Quantity delle righe fattura
ALTER TABLE fatt_riga ADD COLUMN IF NOT EXISTS fatt_n_sped  INTEGER;         -- righe di spedizione (con qta > 0) della stessa riga d'ordine, in tutto BC
