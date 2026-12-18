-- Eliminazione definitiva di una scheda (Ordini produzione). Le tabelle restano di sola aggiunta
-- per tutto il resto: il DELETE passa solo dentro la transazione che imposta ferrari.elimina_scheda = 'on'
-- (set_config locale alla transazione, lo fa solo eliminaScheda) ed e' ammesso solo su file, analisi e decisioni.
-- ferrari_audit resta intoccabile: la cancellazione si registra li' (catena di hash).
CREATE OR REPLACE FUNCTION ferrari_solo_append() RETURNS trigger AS $fn$
BEGIN
  IF TG_OP = 'DELETE'
     AND TG_TABLE_NAME IN ('ferrari_file', 'ferrari_analisi', 'ferrari_decisione')
     AND current_setting('ferrari.elimina_scheda', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% e'' di sola aggiunta: % non consentito', TG_TABLE_NAME, TG_OP;
END;
$fn$ LANGUAGE plpgsql;
