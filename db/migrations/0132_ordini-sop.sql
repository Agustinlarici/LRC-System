-- Ordini produzione: controllo con il SOP (riepilogo fatto a mano, una riga per commessa). Come quello di «Programma produzione (schede)»,
-- ma con tabelle proprie: il valore di ogni colonna si ricava dai componenti delle regole nuove. Solo tabelle nuove.
CREATE TABLE IF NOT EXISTS ordini_sop_import (
  id          BIGSERIAL   PRIMARY KEY,
  filename    TEXT        NOT NULL,
  colonne     JSONB       NOT NULL,
  righe       INTEGER     NOT NULL,
  con_dati    INTEGER     NOT NULL,
  caricato_da TEXT,
  caricato_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ordini_sop_riga (
  import_id BIGINT NOT NULL REFERENCES ordini_sop_import(id) ON DELETE CASCADE,
  commessa  TEXT   NOT NULL,
  valori    JSONB  NOT NULL,
  PRIMARY KEY (import_id, commessa)
);

-- Come ricavare una colonna del SOP: dal componente di Ordini produzione (con il valore base se non c'e' niente) oppure dal mercato (MRKT).
CREATE TABLE IF NOT EXISTS ordini_sop_colonna (
  colonna       TEXT        PRIMARY KEY,
  ordine        INTEGER     NOT NULL DEFAULT 0,
  tipo          TEXT        NOT NULL CHECK (tipo IN ('componente', 'mercato')),
  parametri     JSONB       NOT NULL DEFAULT '{}'::jsonb,
  aggiornato_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Le differenze gia' viste: identificate da commessa, colonna, valore del SOP e valore della VM (se uno cambia torna «da vedere»).
CREATE TABLE IF NOT EXISTS ordini_sop_visto (
  commessa TEXT        NOT NULL,
  colonna  TEXT        NOT NULL,
  sop      TEXT        NOT NULL,
  vm       TEXT        NOT NULL,
  visto_da TEXT,
  visto_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (commessa, colonna, sop, vm)
);
