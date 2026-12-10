-- ============================================================
-- LRC-System — HR: persone del CSV interinali da non importare più
-- Chi nel dialogo dell'import sceglie «Non importare più» (non è nessuno / non l'abbiamo)
-- finisce qui e non viene più riproposto. Chi resta «in sospeso» non è salvato: riappare.
-- La chiave è la stessa dell'import (parole del nome in ordine alfabetico, senza accenti).
-- Tabella nuova: il codice vecchio la ignora.
-- ============================================================

CREATE TABLE IF NOT EXISTS hr_contract_ignored (
  chiave      TEXT PRIMARY KEY,
  nome        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
