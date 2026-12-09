-- ============================================================
-- LRC-System — HR: nome Team System + contratti modificabili a mano
-- · hr_employee.nome_teamsystem: come compare la persona nel CSV dei contratti interinali
--   (Team System), come nome_osti per Osti. Più nomi separati da " | ". Serve ad abbinare
--   le persone nei prossimi import senza chiedere di nuovo.
-- · hr_employee_contract.modificato: il contratto è stato corretto a mano; né l'import
--   interinali né la sync Osti lo toccano più.
-- · orig_inizio / orig_fine: date com'erano alla fonte quando è stato modificato; servono
--   a riconoscere la stessa riga alla sync successiva e a non ricrearla.
-- Solo colonne nuove nullable/con default: il codice vecchio regge lo schema nuovo.
-- ============================================================

ALTER TABLE hr_employee ADD COLUMN IF NOT EXISTS nome_teamsystem VARCHAR(200);

ALTER TABLE hr_employee_contract ADD COLUMN IF NOT EXISTS modificato  BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE hr_employee_contract ADD COLUMN IF NOT EXISTS orig_inizio DATE;
ALTER TABLE hr_employee_contract ADD COLUMN IF NOT EXISTS orig_fine   DATE;
