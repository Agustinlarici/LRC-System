-- Regole di lettura di Ferrari («Lettura e controllo»): una riga = una regola semplice, come in fatturazione.
-- Fino a 3 parole da cercare in ordine (ognuna con la sua distanza); ALLORA (se si trova): a quali componenti aggiungere la parola letta
-- o un testo fisso; ALTRIMENTI (se non si trova la prima parola): a quali componenti aggiungere un testo fisso.
-- Ogni regola dice se vale per la scheda e/o per la descrizione degli ordini: le stesse regole leggono i due testi.
-- Tabella nuova (nessun dato esistente toccato): il codice precedente continua a funzionare con questo schema.
CREATE TABLE IF NOT EXISTS ferrari_lettura_regola (
  id             BIGSERIAL PRIMARY KEY,
  ordine         INTEGER     NOT NULL,
  nome           TEXT        NOT NULL,
  attiva         BOOLEAN     NOT NULL DEFAULT true,
  modello        TEXT        NOT NULL DEFAULT '*',          -- '*' = tutti i modelli
  passi          JSONB       NOT NULL,                      -- [{ cerca: [parole], finestra: n | null }], da 1 a 3
  allora         JSONB       NOT NULL,                      -- { componenti: [..], valore: { tipo: 'letta', passo: 1-3 | null } | { tipo: 'fisso', testo } }
  altrimenti     JSONB,                                     -- { componenti: [..], testo } oppure NULL (non fa nulla)
  su_scheda      BOOLEAN     NOT NULL DEFAULT true,
  su_ordine      BOOLEAN     NOT NULL DEFAULT true,
  creato_da      TEXT,
  aggiornato_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
