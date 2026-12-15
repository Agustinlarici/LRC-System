-- ============================================================
-- Vista per Power BI: una riga per seriale, la fase più recente degli ultimi 6 mesi
-- Per ogni cod_seriale si tiene l'evento con data_inserimento più recente (a parità, l'id più alto).
-- Stesse colonne e stesso ordine di v_iknow_ultimi_3_mesi (nome storico: oggi mostra 6 mesi).
-- Sola lettura: nessuna tabella cambia, il rollback del codice non è toccato.
-- Il filtro è su data_cache (ha già un indice); il DISTINCT ON usa l'indice (cod_seriale, fase).
-- ============================================================

CREATE OR REPLACE VIEW v_iknow_ultima_fase_6_mesi AS
SELECT DISTINCT ON (cod_seriale)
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
WHERE data_cache >= (CURRENT_DATE - INTERVAL '6 months')::date
ORDER BY cod_seriale, data_inserimento DESC, id DESC;
