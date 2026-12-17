-- Ordini produzione: indici per cercare le righe d'ordine di una commessa senza scorrere tutta la tabella.
-- La commessa si confronta senza zeri iniziali (la scheda dice 307177, l'ordine puo' dire 0307177): gli indici esistenti sono sulla commessa
-- scritta cosi' com'e' e non servono. Gli indici parziali hanno le stesse condizioni della vista prod_order_unified (vedi 0043).
-- Solo indici nuovi, nessuna modifica ai dati o alle tabelle.
CREATE INDEX IF NOT EXISTS prod_order_commessa_ltrim_idx
  ON prod_order (ltrim(commessa, '0'))
  WHERE present_now = TRUE AND codice_articolo <> '' AND commessa <> '';

CREATE INDEX IF NOT EXISTS edi_ferrari_delins_commessa_ltrim_idx
  ON edi_ferrari_delins (ltrim(commessa, '0'))
  WHERE (tipo_documento = 'Forecast' OR tipo_schedulazione = 'Forecast') AND codice_articolo <> '' AND commessa <> '';

CREATE INDEX IF NOT EXISTS ferrari_file_commessa_ltrim_idx
  ON ferrari_file (ltrim(commessa, '0'), caricato_at DESC)
  WHERE canonico IS NOT NULL;
