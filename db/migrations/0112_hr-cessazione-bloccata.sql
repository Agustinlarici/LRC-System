-- ============================================================
-- LRC-System — HR: data di cessazione bloccata
-- Flag per scheda: se attivo, la sync con Osti non tocca più data di cessazione e stato
-- (resta la data inserita a mano da HR). Colonna nuova con default false: il codice vecchio
-- la ignora, il rollback non ne risente.
-- ============================================================

ALTER TABLE hr_employee
  ADD COLUMN IF NOT EXISTS data_cessazione_bloccata boolean NOT NULL DEFAULT false;
