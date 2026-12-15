-- ============================================================
-- Due campi in più da iKnow nello storico WebThron:
--   vettore            campo iKnow 558 (lista: testo da ikExtraTab)
--   orario_spedizione  campo iKnow 559 (lista, spesso vuoto)
-- Colonne nullable: il codice vecchio regge lo schema nuovo (rollback sicuro).
-- Le righe già presenti si riempiono con la rilettura notturna (180 giorni).
--
-- La vista di Power BI: le colonne nuove vanno IN CODA, così la query di Power BI
-- e /api/powerbi/eventi.csv esistenti non cambiano. Filtro invariato (6 mesi).
-- ============================================================

ALTER TABLE webthron_events_history ADD COLUMN IF NOT EXISTS vettore           VARCHAR(200);
ALTER TABLE webthron_events_history ADD COLUMN IF NOT EXISTS orario_spedizione VARCHAR(200);

CREATE OR REPLACE VIEW v_iknow_ultimi_3_mesi AS
SELECT
  data_cache                                              AS giorno,
  data_inserimento,
  (data_inserimento AT TIME ZONE 'Europe/Rome')           AS data_inserimento_roma,
  fase,
  modello,
  componente,
  cod_seriale,
  commessa,
  esito_delibera,
  versione,
  operatore,
  colore,
  protocollo_cesta,
  vettore,
  orario_spedizione
FROM webthron_events_history
WHERE data_cache >= (CURRENT_DATE - INTERVAL '6 months')::date;
