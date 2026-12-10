-- ============================================================
-- LRC-System — HR: contratti eliminati a mano
-- Quando si elimina un contratto dalla scheda, si ricordano inizio e fine (attuali e d'origine,
-- se era stato corretto a mano): né l'import CSV interinali né la sync Osti lo ricreano.
-- Stessa logica di hr_employee_contract.modificato/orig_inizio.
-- Tabella nuova: il codice vecchio la ignora.
-- ============================================================

CREATE TABLE IF NOT EXISTS hr_contract_eliminato (
  id           SERIAL PRIMARY KEY,
  employee_id  INTEGER NOT NULL REFERENCES hr_employee(id) ON DELETE CASCADE,
  data_inizio  DATE NOT NULL,
  data_fine    DATE,
  orig_inizio  DATE NOT NULL,
  orig_fine    DATE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hr_contract_eliminato_employee ON hr_contract_eliminato(employee_id);
