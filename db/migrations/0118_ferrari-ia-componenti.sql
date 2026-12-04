-- Lettura della IA per componente («cosa ha capito la IA del Paraurti»): la VM la confronta con quella delle regole (Lettura e controllo).
-- Solo in aggiunta e con valore di partenza: il codice precedente ignora la colonna e i risultati gia' salvati restano validi (lista vuota).
ALTER TABLE ferrari_ia_risultato ADD COLUMN IF NOT EXISTS componenti JSONB NOT NULL DEFAULT '[]'::jsonb;
