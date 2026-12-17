-- Ordini produzione, controllo SOP: una nota (facoltativa) quando si segna una differenza come vista, per sapere cosa e' successo.
-- Solo una colonna nuova nullable: il codice precedente regge lo schema.
ALTER TABLE ordini_sop_visto ADD COLUMN IF NOT EXISTS nota TEXT;
