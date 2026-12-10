-- ============================================================
-- LRC-System — HR: vestiario, dipendenti a cui NON si consegna
-- ============================================================
-- true = non si consegna il vestiario a questa persona (non conta nel riepilogo da ordinare).
-- Colonna nuova con default: il codice precedente continua a funzionare (rollback sicuro).

ALTER TABLE hr_employee ADD COLUMN IF NOT EXISTS vestiario_escluso BOOLEAN NOT NULL DEFAULT FALSE;
