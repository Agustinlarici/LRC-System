-- ============================================================
-- WebThron: «Nuova commessa» (campo iKnow 174)
-- Colonna nuova, nullable (il codice vecchio regge lo schema nuovo).
-- Contiene la commessa nuova scritta sulla scheda in iKnow; resta vuota quando in iKnow
-- il campo è vuoto o vale 'XXXXXX' (= nessun cambio). Se un seriale ha una nuova commessa,
-- il backend la scrive in `commessa` su tutte le righe di quel seriale.
-- Le righe già presenti restano NULL finché la rilettura / la passata `lastup` non le riempie.
-- ============================================================

ALTER TABLE webthron_events_history ADD COLUMN IF NOT EXISTS nuova_commessa VARCHAR(200);
