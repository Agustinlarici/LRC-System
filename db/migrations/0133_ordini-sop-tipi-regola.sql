-- Ordini produzione, controllo SOP: le regole delle colonne tornano ad avere anche i tipi del vecchio SOP (sigle, colore), oltre a componente e mercato.
-- Si allarga solo il controllo sul tipo: il codice vecchio (che scrive solo «componente» e «mercato») regge lo schema nuovo.
ALTER TABLE ordini_sop_colonna DROP CONSTRAINT IF EXISTS ordini_sop_colonna_tipo_check;
ALTER TABLE ordini_sop_colonna ADD CONSTRAINT ordini_sop_colonna_tipo_check CHECK (tipo IN ('sigle', 'colore', 'componente', 'mercato'));
