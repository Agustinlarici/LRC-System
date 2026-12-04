// Controllo scheda ↔ ordine di una commessa: legge la scheda Ferrari e la descrizione aggiuntiva degli ordini (programma produzione)
// con le STESSE regole e dice dove non coincidono. Sola lettura. La parte pura e' in controllo-base.ts.
// Non si restituisce mai il testo grezzo degli ordini: solo i valori letti dalle regole.

import { HTTPException } from 'hono/http-exception';
import { db } from '../../db/client.js';
import { caricaDettagli } from './service.js';
import { dettagliValidi } from './matrice.js';
import { ancoreTrovate, confronta, fattiDescrizioni, leggiDescrizioni, regolaConfrontabile, riepilogo, type RigaControllo } from './controllo-base.js';
import { contestoSigle } from './regole-comp.js';
import { leggiRegoleLettura } from './lettura.js';
import { comeRegoleComp } from './lettura-base.js';
import { leggiGruppi } from './valori.js';
import { applicaRegole, fattiDaScheda } from './regole-comp-base.js';
import type { Canonico } from './types.js';

const STATI_FUORI = ['SOSTITUITO', 'QUARANTENA', 'RIFIUTATO'];
const MAX_RIGHE_ORDINE = 200;

export interface EsitoCommessa {
  commessa: string;
  modello: string;
  ordini: { righe: number; con_testo: number };
  regole_confrontate: number;
  controllo: RigaControllo[];
  riepilogo: ReturnType<typeof riepilogo>;
  avvisi: string[];
}

export async function controlloCommessa(commessa: string): Promise<EsitoCommessa> {
  const c = commessa.trim();
  if (!c || c.length > 100) throw new HTTPException(400, { message: 'Indicare la commessa' });
  const [file] = await db<{ modello: string; canonico: Canonico }[]>`
    SELECT modello, canonico - 'celle' AS canonico FROM ferrari_file
    WHERE canonico IS NOT NULL AND stato NOT IN ${db(STATI_FUORI)} AND canonico->'header'->>'commessa' = ${c}
    ORDER BY caricato_at DESC, id DESC LIMIT 1`;
  if (!file) throw new HTTPException(404, { message: `Nessuna scheda caricata per la commessa ${c}` });

  // Si confrontano le regole attive di questo modello che valgono per la scheda E per l'ordine.
  const regole = (await leggiRegoleLettura())
    .filter(r => r.attiva && r.su_scheda && r.su_ordine && (r.modello === '*' || r.modello === file.modello.toUpperCase()))
    .flatMap(r => comeRegoleComp(r)).filter(regolaConfrontabile);
  const avvisi: string[] = [];
  // Gli zeri iniziali non contano (come in qcs/spma-lookup): iKnow, SPMA e BC non scrivono sempre la commessa allo stesso modo.
  const ordini = await db<{ descrizione_estesa: string | null }[]>`
    SELECT descrizione_estesa FROM prod_order_unified
    WHERE commessa = ${c} OR (ltrim(${c}, '0') <> '' AND ltrim(commessa, '0') = ltrim(${c}, '0'))
    LIMIT ${MAX_RIGHE_ORDINE}`;
  const testi = ordini.map(o => (o.descrizione_estesa ?? '').trim()).filter(Boolean);

  if (regole.length === 0) avvisi.push('Nessuna regola di lettura attiva vale per la scheda e per l\'ordine di questo modello: non c\'è niente da confrontare.');
  if (ordini.length === 0) avvisi.push('Nessun ordine trovato per questa commessa.');
  else if (testi.length === 0) avvisi.push('Gli ordini di questa commessa non hanno descrizione aggiuntiva.');

  const { ctx, subOk, decise } = await contestoSigle(file.modello);
  const det = dettagliValidi(c, file.canonico.opzioni, await caricaDettagli([c]));
  const gruppi = await leggiGruppi();
  const fattiScheda = fattiDaScheda(file.canonico, { ctx, subOk, dettagli: det.testi, gruppi });
  const attesoCelle = applicaRegole(regole, fattiScheda).celle;
  const dichiarato = leggiDescrizioni(regole, file.modello, testi, decise, gruppi);
  const ancore = { scheda: ancoreTrovate(regole, [fattiScheda]), ordine: ancoreTrovate(regole, fattiDescrizioni(file.modello, testi, decise, gruppi)) };
  const controllo = regole.length === 0 ? [] : confronta(regole, attesoCelle, dichiarato, ancore);
  return {
    commessa: c, modello: file.modello, ordini: { righe: ordini.length, con_testo: testi.length },
    regole_confrontate: regole.length, controllo, riepilogo: riepilogo(controllo), avvisi,
  };
}
