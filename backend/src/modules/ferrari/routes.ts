import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { parseBody } from '../../lib/validate.js';
import { requireManage, requireModule, type Env } from '../../lib/auth.js';
import {
  aggiornaConfig, caricaScheda, cerca, configCorrente, creaPacchettoConoscenza, creaPacchettoToAi, decidiConoscenza,
  dettaglioFile, importaRisultatoIa, decidiSigla, esportaSigle, importaSigle, listaAudit, listaBundle, matrice, risolviProposte, togliDecisione, tutteNo, listaConoscenza, listaFile, mostraSegreto,
  proponiConoscenzaDiretta, registraDecisione, revisioneSenzaIa, rianalizza, reinviaAllaIa, rifiutaScheda, riepilogo,
  scaricaBundle, scaricaOriginale, validaScheda, verificaCatenaAudit, TIPI_DIZIONARIO,
  type Utente,
} from './service.js';

import { applicaComponente, configurazioneSigle, decidiTutteDaDecidere, ereditaPerModello, importaElenco, impostaSigla, STATI_IMPOSTABILI } from './impostazioni.js';
import { annullaDecisione, decidi, DecisioneInputSchema } from './ordini-decidi.js';
import { ignoraSigla, seguiSigla, sigleIgnorate } from './ordini-ia-ignorate.js';
import { eliminaScheda } from './ordini-elimina.js';
import { aggiungiDaSchede, rifiutaDescrizioni, salvaDescrizioni } from './descrizioni.js';
import { creaModello, modelloErroreDi, togliModello } from './modelli.js';
import { iaRoutes } from './ia/routes.js';
import { accodaDopoCarico, rianalizzaDuplicato } from './ia/aggancio.js';
import { aggiungiRegoleSuggerite, confrontoSop, elencoImport, importaSop, leggiRegole, RegolaSchema, salvaRegole, segnaViste } from './sop.js';
import { leggiRegoleComp, provaRegoleComp, salvaRegoleComp, tabellaComponenti } from './regole-comp.js';
import { MAX_REGOLE, RegolaCompSchema } from './regole-comp-base.js';
import { esportaRegoleExcel, ImportRegoleError, indiciEsportabili, leggiRegoleExcel } from './regole-comp-import.js';
import { aggiungiCategorieEsempio, eliminaCategoria, elencoCategorie, riordinaCategorie, salvaCategoria } from './categorie.js';
import { leggiCartella, leggiConfig, salvaConfig, statoLettura, ultimeLetture } from './cartella.js';
import { chiaveCommessa, MAX_COMMESSE_STATO, statoOrdini } from './ordini-stato.js';
import { approvaVoce, cercaNeiPedidi, elencoCatalogo, eliminaVoce, modificaVoce, salvaVoce, scartaVoce } from './catalogo.js';
import { aggiornaRegola, componentiCommesse, tabellaOrdini, creaRegola, elencoRegole, eliminaRegola } from './ordini-regole.js';
import { RegolaSchema as RegolaOrdineSchema } from './ordini-motore.js';
import { AssociazioneInputSchema, calcolaProposte, decidiAssociazione, eliminaAssociazione, elencoAssociazioni, salvaAssociazione } from './associazioni.js';
import { esportaRegoleOrdini, importaRegoleOrdini } from './ordini-regole-excel.js';
import * as ordiniSop from './ordini-sop.js';
import { annullaAlias, decidiAlias, elencoAlias } from './ordini-alias.js';
import { esportaCatalogoExcel, importaCatalogoExcel } from './catalogo-excel.js';
import { validateSpmaFile } from '../../lib/mime-check.js';
import { leggiValori, MAX_VALORI, salvaValori, VoceValoreSchema } from './valori.js';
import { aggiornaRegolaPrezzo, confrontoPrezzi, creaRegolaPrezzo, elencoRegolePrezzo, eliminaRegolaPrezzo } from './prezzi.js';
import { RegolaPrezzoSchema } from './prezzi-base.js';
import { logger } from '../../lib/logger.js';
import {
  cercaComponenti, copiaComponenti, eliminaComponente, elencoComponenti, risolviProposteComponenti, salvaComponente, suggerisciTermini,
} from './componenti.js';

export const ferrariRoutes = new Hono<Env>();
ferrariRoutes.route('/ia', iaRoutes);

const VISTA = 'ferrari_schede' as const;
const SUPERVISORE = 'ferrari_supervisore' as const;
const MAX_FILE = 10 * 1024 * 1024;
const MAX_FILES = 50;

const utente = (c: Context<Env>): Utente => {
  const u = c.get('user');
  return { id: u.id, username: u.display_name || u.username };
};

function parseId(raw: string | undefined): number {
  const id = Number(raw);
  if (!raw || !Number.isInteger(id) || id <= 0) throw new HTTPException(400, { message: 'ID non valido' });
  return id;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function scarica(c: Context<Env>, filename: string, contenuto: Buffer, tipo: string) {
  const sicuro = filename.replace(/[^A-Za-z0-9._-]/g, '_');
  return c.body(new Uint8Array(contenuto), 200, {
    'Content-Type': tipo,
    'Content-Disposition': `attachment; filename="${sicuro}"`,
    'Content-Length': String(contenuto.length),
    'Cache-Control': 'no-store',
  });
}

async function leggiFile(c: Context<Env>, campo: string, max = MAX_FILES): Promise<{ name: string; buf: Buffer }[]> {
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new HTTPException(400, { message: 'Richiesta multipart non valida' });
  }
  const files = form.getAll(campo).filter(f => typeof f !== 'string') as unknown as File[];
  if (files.length === 0) throw new HTTPException(400, { message: `File mancante (campo "${campo}")` });
  if (files.length > max) throw new HTTPException(400, { message: `Massimo ${max} file per richiesta` });
  const out: { name: string; buf: Buffer }[] = [];
  for (const f of files) {
    if (f.size > MAX_FILE * 8) throw new HTTPException(413, { message: `${f.name}: file troppo grande` });
    out.push({ name: f.name, buf: Buffer.from(await f.arrayBuffer()) });
  }
  return out;
}

// ─── Lettura ──────────────────────────────────────────────────────────────────

ferrariRoutes.get('/matrice', requireModule(VISTA), async (c) =>
  c.json(await matrice(c.req.query('modello')?.slice(0, 30), c.req.query('q')?.slice(0, 100))));

// ─── Componenti per modello (es. «Paraurti posteriore») ───────────────────────

ferrariRoutes.get('/componenti', requireModule(VISTA), async (c) => c.json(await elencoComponenti(c.req.query('modello')?.slice(0, 30))));

ferrariRoutes.get('/componenti/cerca', requireModule(VISTA), async (c) =>
  c.json(await cercaComponenti(c.req.query('modello')?.slice(0, 30), c.req.query('q')?.slice(0, 100), c.req.query('componente')?.slice(0, 60) || undefined)));

ferrariRoutes.get('/componenti/suggerisci', requireModule(VISTA), async (c) =>
  c.json({ suggerimenti: await suggerisciTermini(c.req.query('modello') ?? '', c.req.query('q')?.slice(0, 60) ?? '') }));

// ─── Cartella degli Excel (lettura automatica di notte o a mano, senza IA) ────

// Quanti articoli hanno gli ordini di ogni commessa (0 = ordini non ancora arrivati). Sola lettura, non mostra il testo degli ordini.
ferrariRoutes.get('/ordini-stato', requireModule(VISTA), async (c) => {
  const lista = (c.req.query('commesse') ?? '').split(',').map(x => x.trim().slice(0, 30)).filter(Boolean);
  if (lista.length > MAX_COMMESSE_STATO) throw new HTTPException(400, { message: `Al massimo ${MAX_COMMESSE_STATO} commesse` });
  const n = await statoOrdini(lista);
  return c.json({ ordini: Object.fromEntries(lista.map(x => [x, n[chiaveCommessa(x)] ?? 0])) });
});

// Catalogo dei componenti per modello. Quello che trova il programma (ricerca nei pedidi) e' solo una proposta: serve l'approvazione.
ferrariRoutes.get('/catalogo', requireModule(VISTA), async (c) => c.json(await elencoCatalogo(c.req.query('modello')?.slice(0, 30))));
ferrariRoutes.post('/catalogo/ricerca', requireManage(VISTA), async (c) => c.json(await cercaNeiPedidi(utente(c))));
ferrariRoutes.get('/catalogo/excel', requireModule(VISTA), async (c) =>
  scarica(c, `catalogo-componenti-${new Date().toISOString().slice(0, 10)}.xlsx`, await esportaCatalogoExcel(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));
ferrariRoutes.post('/catalogo/import-excel', requireManage(VISTA), async (c) => {
  const f = (await leggiFile(c, 'file'))[0];
  if (!f) throw new HTTPException(400, { message: 'File mancante (campo "file")' });
  validateSpmaFile(f.buf, f.name);
  return c.json(await importaCatalogoExcel(f.buf, utente(c)));
});
ferrariRoutes.post('/catalogo', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ modello: z.string().min(1).max(30), codice_articolo: z.string().min(1).max(60), nome: z.string().min(1).max(200) }));
  return c.json({ id: await salvaVoce(utente(c), b) });
});
ferrariRoutes.patch('/catalogo/:id', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ modello: z.string().min(1).max(30).optional(), nome: z.string().min(1).max(200).optional() }));
  await modificaVoce(utente(c), parseId(c.req.param('id')), b);
  return c.json({ ok: true });
});
ferrariRoutes.post('/catalogo/:id/approva', requireManage(VISTA), async (c) => { await approvaVoce(utente(c), parseId(c.req.param('id'))); return c.json({ ok: true }); });
ferrariRoutes.post('/catalogo/:id/scarta', requireManage(VISTA), async (c) => { await scartaVoce(utente(c), parseId(c.req.param('id'))); return c.json({ ok: true }); });
ferrariRoutes.delete('/catalogo/:id', requireManage(VISTA), async (c) => { await eliminaVoce(utente(c), parseId(c.req.param('id'))); return c.json({ ok: true }); });

// Valori: «come si scrive» → «valore unico», per gruppo (es. COLORI). Si usano nelle regole con «@COLORI».
ferrariRoutes.get('/valori', requireModule(VISTA), async (c) => c.json({ valori: await leggiValori() }));
ferrariRoutes.put('/valori', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ valori: z.array(VoceValoreSchema).max(MAX_VALORI) }));
  return c.json({ valori: await salvaValori(utente(c), b.valori) });
});

// Regole di «Ordini produzione»: una regola, scritta una volta, assegnata a uno o piu' componenti del catalogo.
ferrariRoutes.get('/regole-ordini', requireModule(VISTA), async (c) => c.json({ regole: await elencoRegole() }));
// Sigle ↔ componenti: il programma propone leggendo le note degli ordini, una persona approva (mai il testo degli ordini nella risposta)
ferrariRoutes.get('/associazioni', requireModule(VISTA), async (c) => c.json({ associazioni: await elencoAssociazioni() }));
ferrariRoutes.post('/associazioni/calcola', requireManage(VISTA), async (c) => c.json(await calcolaProposte(utente(c))));
ferrariRoutes.post('/associazioni', requireManage(VISTA), async (c) => c.json({ id: await salvaAssociazione(utente(c), await parseBody(c, AssociazioneInputSchema)) }));
ferrariRoutes.post('/associazioni/:id/approva', requireManage(VISTA), async (c) => { await decidiAssociazione(utente(c), parseId(c.req.param('id')), 'approvata'); return c.json({ ok: true }); });
ferrariRoutes.post('/associazioni/:id/scarta', requireManage(VISTA), async (c) => { await decidiAssociazione(utente(c), parseId(c.req.param('id')), 'scartata'); return c.json({ ok: true }); });
ferrariRoutes.delete('/associazioni/:id', requireManage(VISTA), async (c) => { await eliminaAssociazione(utente(c), parseId(c.req.param('id'))); return c.json({ ok: true }); });

// Excel: si scarica la tabella, si modifica e si ricarica (stessa regola = aggiorna). Le intestazioni sono quelle del file scaricato.
ferrariRoutes.get('/regole-ordini/excel', requireModule(VISTA), async (c) =>
  scarica(c, `regole-ordini-${new Date().toISOString().slice(0, 10)}.xlsx`, esportaRegoleOrdini(await elencoRegole()), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));
ferrariRoutes.post('/regole-ordini/import-excel', requireManage(VISTA), async (c) => {
  const f = (await leggiFile(c, 'file'))[0];
  if (!f) throw new HTTPException(400, { message: 'File mancante (campo "file")' });
  validateSpmaFile(f.buf, f.name);
  return c.json(await importaRegoleOrdini(f.buf, utente(c)));
});
ferrariRoutes.post('/regole-ordini', requireManage(VISTA), async (c) =>
  c.json({ id: await creaRegola(utente(c), await parseBody(c, RegolaOrdineSchema)) }));
ferrariRoutes.put('/regole-ordini/:id', requireManage(VISTA), async (c) => {
  await aggiornaRegola(utente(c), parseId(c.req.param('id')), await parseBody(c, RegolaOrdineSchema));
  return c.json({ ok: true });
});
ferrariRoutes.delete('/regole-ordini/:id', requireManage(VISTA), async (c) => { await eliminaRegola(utente(c), parseId(c.req.param('id'))); return c.json({ ok: true }); });
// «Prova»: applica una regola (anche non ancora salvata) a una commessa. Sola lettura: restituisce solo i valori letti, mai il testo degli ordini.
ferrariRoutes.post('/regole-ordini/prova', requireModule(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ regola: RegolaOrdineSchema, commessa: z.string().trim().min(1).max(30) }));
  const [r] = await componentiCommesse([b.commessa], [{ ...b.regola, attiva: true, id: 0 }]);
  return c.json(r);
});

// Tabella commesse × siglas: le colonne sono quelle delle regole attive (non dipendono dalla configurazione del programma «schede»).
ferrariRoutes.delete('/ordini-schede/:id', requireManage(VISTA), async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Scheda non valida' }, 400);
  await eliminaScheda(utente(c), id);
  return c.json({ ok: true });
});
ferrariRoutes.post('/ordini-decisioni', requireManage(VISTA), async (c) => {
  await decidi(utente(c), await parseBody(c, DecisioneInputSchema));
  return c.json({ ok: true });
});
ferrariRoutes.delete('/ordini-decisioni/:id', requireManage(VISTA), async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Decisione non valida' }, 400);
  await annullaDecisione(utente(c), id);
  return c.json({ ok: true });
});
ferrariRoutes.get('/ordini-ia-sigle', requireModule(VISTA), async (c) => c.json({ sigle: await sigleIgnorate() }));
ferrariRoutes.post('/ordini-ia-sigle', requireManage(VISTA), async (c) => {
  const b = z.object({ sigla: z.string().max(200) }).parse(await c.req.json());
  return c.json({ sigla: await ignoraSigla(utente(c), b.sigla) });
});
ferrariRoutes.delete('/ordini-ia-sigle/:sigla', requireManage(VISTA), async (c) => {
  await seguiSigla(utente(c), decodeURIComponent(c.req.param('sigla') ?? ''));
  return c.json({ ok: true });
});
ferrariRoutes.get('/ordini-alias', requireModule(VISTA), async (c) => c.json({ alias: await elencoAlias() }));
ferrariRoutes.post('/ordini-alias', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ scritto: z.string().min(1).max(40), sigla: z.string().min(1).max(40).nullable() }));
  await decidiAlias(utente(c), b.scritto, b.sigla);
  return c.json({ ok: true });
});
ferrariRoutes.delete('/ordini-alias/:scritto', requireManage(VISTA), async (c) => {
  await annullaAlias(utente(c), decodeURIComponent(c.req.param('scritto') ?? ''));
  return c.json({ ok: true });
});
ferrariRoutes.get('/ordini-tabella', requireModule(VISTA), async (c) =>
  c.json(await tabellaOrdini(c.req.query('modello')?.slice(0, 30), c.req.query('q')?.slice(0, 100))));

// Ordini produzione: controllo con il SOP (stesso funzionamento di /sop, con tabelle proprie e i componenti delle regole nuove).
ferrariRoutes.get('/ordini-sop/importazioni', requireModule(VISTA), async (c) => c.json({ importazioni: await ordiniSop.elencoImport() }));
ferrariRoutes.post('/ordini-sop/import', requireManage(VISTA), async (c) => {
  const [f] = await leggiFile(c, 'file', 1);
  if (!/\.(xls|xlsx)$/i.test(f!.name)) throw new HTTPException(400, { message: 'Estensione non consentita (solo .xls / .xlsx)' });
  return c.json(await ordiniSop.importaSop(utente(c), f!.name, f!.buf));
});
ferrariRoutes.get('/ordini-sop/confronto', requireModule(VISTA), async (c) => {
  const id = c.req.query('import');
  return c.json(await ordiniSop.confrontoSop(id ? parseId(id) : undefined));
});
ferrariRoutes.post('/ordini-sop/viste', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({
    viste: z.boolean(),
    differenze: z.array(z.object({ commessa: z.string().max(40), colonna: z.string().max(60), sop: z.string().max(500), vm: z.string().max(1000) })).min(1).max(5000),
    nota: z.string().max(ordiniSop.MAX_NOTA).optional(),
  }));
  return c.json({ cambiate: await ordiniSop.segnaViste(utente(c), b.differenze, b.viste, b.nota) });
});
ferrariRoutes.get('/ordini-sop/regole', requireModule(VISTA), async (c) => c.json({ regole: await ordiniSop.leggiRegoleColonne() }));
ferrariRoutes.put('/ordini-sop/regole', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ regole: z.array(ordiniSop.RegolaColonnaSchema).max(60) }));
  return c.json({ salvate: await ordiniSop.salvaRegoleColonne(utente(c), b.regole) });
});
ferrariRoutes.post('/ordini-sop/regole/suggerite', requireManage(VISTA), async (c) => c.json({ aggiunte: await ordiniSop.aggiungiRegoleSuggerite(utente(c)) }));

// Componenti di una o piu' commesse, letti dalla scheda e dalla nota ordine con le regole attive; serve anche per lo «Stato» delle commesse.
ferrariRoutes.get('/ordini-componenti', requireModule(VISTA), async (c) => {
  const lista = (c.req.query('commesse') ?? '').split(',').map(x => x.trim().slice(0, 30)).filter(Boolean);
  if (lista.length > MAX_COMMESSE_STATO) throw new HTTPException(400, { message: `Al massimo ${MAX_COMMESSE_STATO} commesse` });
  // `testi=1`: aggiunge le righe d'ordine (testo della nota); solo per poche commesse, per non appesantire la risposta
  const conTesti = c.req.query('testi') === '1';
  if (conTesti && lista.length > 5) throw new HTTPException(400, { message: 'Con i testi al massimo 5 commesse' });
  return c.json({ commesse: await componentiCommesse(lista, undefined, undefined, conTesti) });
});

// Prezzi (prova): regole di prezzo e confronto con la fatturazione attuale. Non modifica la fatturazione. Permesso 'fatturazione' (i prezzi non
// si vedono con il solo permesso delle schede).
ferrariRoutes.get('/prezzi/regole', requireModule('fatturazione'), async (c) => c.json({ regole: await elencoRegolePrezzo() }));
ferrariRoutes.post('/prezzi/regole', requireManage('fatturazione'), async (c) =>
  c.json({ id: await creaRegolaPrezzo(utente(c), await parseBody(c, RegolaPrezzoSchema)) }));
ferrariRoutes.put('/prezzi/regole/:id', requireManage('fatturazione'), async (c) => {
  await aggiornaRegolaPrezzo(utente(c), parseId(c.req.param('id')), await parseBody(c, RegolaPrezzoSchema));
  return c.json({ ok: true });
});
ferrariRoutes.delete('/prezzi/regole/:id', requireManage('fatturazione'), async (c) => { await eliminaRegolaPrezzo(utente(c), parseId(c.req.param('id'))); return c.json({ ok: true }); });
ferrariRoutes.get('/prezzi/confronto', requireModule('fatturazione'), async (c) => {
  const q = z.object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    commessa: z.string().max(30).optional(), solo: z.enum(['diverse', 'tutte']).optional(),
  }).safeParse(c.req.query());
  if (!q.success) throw new HTTPException(400, { message: 'Filtri non validi (date AAAA-MM-GG)' });
  return c.json(await confrontoPrezzi(q.data));
});

ferrariRoutes.get('/cartella', requireModule(VISTA), async (c) =>
  c.json({ config: await leggiConfig(), in_corso: statoLettura(), letture: await ultimeLetture(10) }));

ferrariRoutes.put('/cartella', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({
    percorso: z.string().max(300).optional(), auto: z.boolean().optional(), ora: z.number().int().min(0).max(23).optional(),
  }));
  try {
    return c.json(await salvaConfig(utente(c), b));
  } catch (e) {
    throw new HTTPException(400, { message: e instanceof Error ? e.message : 'Dati non validi' });
  }
});

// Parte in background: leggere una cartella di rete puo' durare minuti. La pagina chiede lo stato con GET /cartella.
ferrariRoutes.post('/cartella/leggi', requireManage(VISTA), async (c) => {
  if (statoLettura()) throw new HTTPException(409, { message: 'Una lettura della cartella e\' gia\' in corso' });
  if (!(await leggiConfig()).percorso) throw new HTTPException(400, { message: 'Cartella non configurata: scegli la cartella nelle Impostazioni' });
  const chi = utente(c).username;
  leggiCartella('manuale', chi).catch(e => logger.error(`[ferrari-cartella] ${e instanceof Error ? e.message : e}`));
  return c.json({ avviata: true }, 202);
});

// ─── Impostazioni: sigle per tutti i modelli insieme ──────────────────────────

ferrariRoutes.get('/impostazioni/sigle', requireModule(VISTA), async (c) => c.json(await configurazioneSigle()));

ferrariRoutes.post('/sigle/imposta', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({
    codice: z.string().min(1).max(60), stato: z.enum(STATI_IMPOSTABILI),
    modelli: z.union([z.literal('*'), z.array(z.string().min(1).max(30)).min(1).max(50)]), alias: z.string().max(60).nullish(), padre: z.string().max(60).nullish(),
  }));
  return c.json({ modelli: await impostaSigla(utente(c), b.codice, b.stato, b.modelli, b.alias, b.padre) });
});

// Caricamento massivo di sigle (una per riga, con o senza descrizione)
ferrariRoutes.post('/sigle/elenco', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({
    testo: z.string().min(1).max(300_000), stato: z.enum(['colonna', 'sub']),
    modelli: z.union([z.literal('*'), z.array(z.string().min(1).max(30)).min(1).max(50)]),
  }));
  return c.json(await importaElenco(utente(c), b.testo, b.stato, b.modelli));
});

// Descrizioni delle sigle: scrivere/correggere, accettare quella proposta dalle schede, dire di no
ferrariRoutes.post('/sigle/descrizioni', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({
    azione: z.enum(['imposta', 'accetta', 'rifiuta']),
    voci: z.array(z.object({ codice: z.string().min(1).max(60), descrizione: z.string().max(200).optional() })).min(1).max(2000),
  }));
  const u = utente(c);
  if (b.azione === 'imposta') return c.json({ trattate: await salvaDescrizioni(u, b.voci.map(v => ({ codice: v.codice, descrizione: v.descrizione ?? '' }))) });
  const codici = b.voci.map(v => v.codice);
  return c.json({ trattate: b.azione === 'accetta' ? await aggiungiDaSchede(u, codici) : await rifiutaDescrizioni(u, codici) });
});

ferrariRoutes.post('/modelli', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ azione: z.enum(['crea', 'togli', 'errore']), modello: z.string().min(1).max(30), giusto: z.string().max(30).optional() }));
  const u = utente(c);
  if (b.azione === 'crea') await creaModello(u, b.modello);
  else if (b.azione === 'togli') await togliModello(u, b.modello);
  else await modelloErroreDi(u, b.modello, b.giusto ?? '');
  return c.json({ ok: true });
});

ferrariRoutes.post('/sigle/da-decidere', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ modello: z.string().min(1).max(30), stato: z.enum(['colonna', 'no']) }));
  return c.json({ decise: await decidiTutteDaDecidere(utente(c), b.modello, b.stato) });
});

ferrariRoutes.post('/componenti/applica', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ da: z.string().min(1).max(30), nome: z.string().min(1).max(60), a: z.array(z.string().min(1).max(30)).min(1).max(50) }));
  return c.json({ scritti: await applicaComponente(utente(c), b.da, b.nome, b.a) });
});

ferrariRoutes.post('/componenti', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({
    modello: z.string().min(1).max(30), nome: z.string().min(1).max(60), termini: z.array(z.string().max(60)).max(40),
    vecchio: z.string().max(60).optional(),
  }));
  return c.json(await salvaComponente(utente(c), b.modello, b.nome, b.termini, b.vecchio));
});

ferrariRoutes.delete('/componenti', requireManage(VISTA), async (c) =>
  c.json({ eliminati: await eliminaComponente(utente(c), c.req.query('modello') ?? '', c.req.query('nome') ?? '') }));

ferrariRoutes.post('/componenti/copia', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ da: z.string().min(1).max(30), a: z.string().min(1).max(30) }));
  return c.json({ aggiunti: await copiaComponenti(utente(c), b.da, b.a) });
});

ferrariRoutes.post('/componenti/proposte', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({
    azione: z.enum(['accetta', 'rifiuta', 'accetta-tutte', 'rifiuta-tutte']),
    modello: z.string().max(30).optional(), nome: z.string().max(60).optional(),
  }));
  const tutte = b.azione.endsWith('-tutte');
  return c.json({ trattate: await risolviProposteComponenti(utente(c), b.azione.startsWith('accetta'), tutte ? undefined : b.modello, tutte ? undefined : b.nome) });
});

// ─── Categorie delle colonne (raggruppano la tabella) ───────────────────────────

ferrariRoutes.get('/categorie', requireModule(VISTA), async (c) => c.json({ categorie: await elencoCategorie() }));

ferrariRoutes.post('/categorie', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ id: z.number().int().positive().optional(), nome: z.string().min(1).max(40), termini: z.array(z.string().max(60)).max(150) }));
  return c.json(await salvaCategoria(utente(c), b));
});

ferrariRoutes.post('/categorie/ordine', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ ids: z.array(z.number().int().positive()).max(40) }));
  await riordinaCategorie(utente(c), b.ids);
  return c.json({ ok: true });
});

ferrariRoutes.post('/categorie/esempio', requireManage(VISTA), async (c) => c.json({ aggiunte: await aggiungiCategorieEsempio(utente(c)) }));

ferrariRoutes.delete('/categorie/:id', requireManage(VISTA), async (c) => {
  await eliminaCategoria(utente(c), parseId(c.req.param('id')));
  return c.json({ ok: true });
});

// ─── Controllo con il SOP ─────────────────────────────────────────────────────

ferrariRoutes.get('/sop/importazioni', requireModule(VISTA), async (c) => c.json({ importazioni: await elencoImport() }));

ferrariRoutes.post('/sop/import', requireManage(VISTA), async (c) => {
  const [f] = await leggiFile(c, 'file', 1);
  if (!/\.(xls|xlsx)$/i.test(f!.name)) throw new HTTPException(400, { message: 'Estensione non consentita (solo .xls / .xlsx)' });
  return c.json(await importaSop(utente(c), f!.name, f!.buf));
});

ferrariRoutes.get('/sop/confronto', requireModule(VISTA), async (c) => {
  const id = c.req.query('import');
  return c.json(await confrontoSop(id ? parseId(id) : undefined));
});

ferrariRoutes.post('/sop/viste', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({
    viste: z.boolean(),
    differenze: z.array(z.object({ commessa: z.string().max(40), colonna: z.string().max(60), sop: z.string().max(500), vm: z.string().max(1000) })).min(1).max(5000),
  }));
  return c.json({ cambiate: await segnaViste(utente(c), b.differenze, b.viste) });
});

ferrariRoutes.get('/sop/regole', requireModule(VISTA), async (c) => c.json({ regole: await leggiRegole() }));

ferrariRoutes.put('/sop/regole', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ regole: z.array(RegolaSchema).max(60) }));
  return c.json({ salvate: await salvaRegole(utente(c), b.regole) });
});

// Regole dei componenti (stile Outlook)
ferrariRoutes.get('/regole-componenti', requireModule(VISTA), async (c) => c.json({ regole: await leggiRegoleComp() }));

ferrariRoutes.put('/regole-componenti', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ regole: z.array(RegolaCompSchema).max(MAX_REGOLE) }));
  return c.json({ regole: await salvaRegoleComp(utente(c), b.regole) });
});

// Le regole attuali in Excel (stesso formato dell'importazione)
ferrariRoutes.get('/regole-componenti/esporta', requireModule(VISTA), async (c) => {
  const regole = await leggiRegoleComp();
  const { buffer } = esportaRegoleExcel(regole);
  return scarica(c, `regole-componenti-${new Date().toISOString().slice(0, 10)}.xlsx`, buffer, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
});

// Quali di queste regole stanno nel formato Excel (servono a «Sostituisci con Excel»: le altre non si toccano). Solo calcolo, non salva.
ferrariRoutes.post('/regole-componenti/esportabili', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ regole: z.array(RegolaCompSchema).max(MAX_REGOLE) }));
  return c.json({ indici: indiciEsportabili(b.regole) });
});

// Carica molte regole da un Excel (una riga = una regola): ritorna le regole lette e gli errori per riga, senza salvare niente
ferrariRoutes.post('/regole-componenti/importa', requireManage(VISTA), async (c) => {
  const [f] = await leggiFile(c, 'file', 1);
  if (!/\.(xls|xlsx|csv)$/i.test(f!.name)) throw new HTTPException(400, { message: 'Estensione non consentita (solo .xlsx, .xls o .csv)' });
  try { return c.json(leggiRegoleExcel(f!.buf)); } catch (e) {
    if (e instanceof ImportRegoleError) throw new HTTPException(400, { message: e.message });
    throw e;
  }
});

ferrariRoutes.get('/regole-componenti/tabella', requireModule(VISTA), async (c) =>
  c.json(await tabellaComponenti(c.req.query('modello')?.slice(0, 30), c.req.query('q')?.slice(0, 40))));

ferrariRoutes.post('/regole-componenti/prova', requireModule(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ commessa: z.string().min(1).max(40), regole: z.array(RegolaCompSchema).max(MAX_REGOLE).optional() }));
  return c.json(await provaRegoleComp(b.commessa, b.regole));
});

ferrariRoutes.post('/sop/regole/suggerite', requireManage(VISTA), async (c) => c.json({ aggiunte: await aggiungiRegoleSuggerite(utente(c)) }));

ferrariRoutes.post('/sigle', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({
    modello: z.string().max(30), codice: z.string().min(1).max(60), va: z.boolean(), tutti: z.boolean(), sub: z.boolean().optional(),
    alias: z.string().max(60).nullable().optional(),
  }));
  return c.json({ codice: await decidiSigla(utente(c), b.modello, b.codice, b.va, b.tutti, b.sub ?? false, b.alias ?? null) });
});

ferrariRoutes.post('/sigle/tutte-no', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({ modello: z.string().min(1).max(30) }));
  return c.json({ segnate: await tutteNo(utente(c), b.modello) });
});

ferrariRoutes.get('/sigle/esporta', requireManage(VISTA), async (c) => {
  const r = await esportaSigle(utente(c));
  return scarica(c, r.filename, r.zip, 'application/zip');
});

ferrariRoutes.post('/sigle/importa', requireManage(VISTA), async (c) => {
  const [f] = await leggiFile(c, 'file', 1);
  return c.json(await importaSigle(utente(c), f!.name, f!.buf));
});

ferrariRoutes.post('/proposte', requireManage(VISTA), async (c) => {
  const b = await parseBody(c, z.object({
    azione: z.enum(['accetta', 'rifiuta', 'accetta-tutte', 'rifiuta-tutte']),
    modello: z.string().max(30).optional(), codice: z.string().max(60).optional(),
  }));
  const tutte = b.azione.endsWith('-tutte');
  if (!tutte && (!b.modello || !b.codice)) throw new HTTPException(400, { message: 'Indicare modello e sigla' });
  return c.json({ trattate: await risolviProposte(utente(c), b.azione.startsWith('accetta'), tutte ? undefined : b.modello, tutte ? undefined : b.codice) });
});

ferrariRoutes.delete('/sigle', requireManage(VISTA), async (c) =>
  c.json({ tolte: await togliDecisione(utente(c), c.req.query('modello') ?? '', c.req.query('codice') ?? '', c.req.query('tutti') === '1') }));

ferrariRoutes.get('/summary', requireModule(VISTA), async (c) => c.json(await riepilogo()));

const FiltriSchema = z.object({
  stato: z.string().max(30).optional(), esito: z.enum(['VERDE', 'AMBRA', 'ROSSO']).optional(),
  modello: z.string().max(30).optional(), q: z.string().max(100).optional(),
  dal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), al: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  codice: z.string().max(8).optional(),
  limite: z.coerce.number().int().min(1).max(200).optional(), offset: z.coerce.number().int().min(0).optional(),
});

ferrariRoutes.get('/files', requireModule(VISTA), async (c) => {
  const p = FiltriSchema.safeParse(c.req.query());
  if (!p.success) throw new HTTPException(400, { message: 'Filtri non validi' });
  return c.json(await listaFile(p.data));
});

ferrariRoutes.get('/files/:id', requireModule(VISTA), async (c) => c.json(await dettaglioFile(parseId(c.req.param('id')))));

ferrariRoutes.get('/files/:id/original', requireModule(VISTA), async (c) => {
  const f = await scaricaOriginale(parseId(c.req.param('id')));
  return scarica(c, f.filename, f.original, 'application/octet-stream');
});

// ─── Caricamento ──────────────────────────────────────────────────────────────

ferrariRoutes.post('/files', requireManage(VISTA), async (c) => {
  const user = utente(c);
  const riprova = c.req.query('riprova') === '1';
  const files = await leggiFile(c, 'files');
  const risultati = [];
  for (const f of files) {
    if (!/\.(xls|xlsx)$/i.test(f.name)) {
      risultati.push({ filename: f.name, errore: 'Estensione non consentita (solo .xls / .xlsx)' });
      continue;
    }
    if (f.buf.length > MAX_FILE) {
      risultati.push({ filename: f.name, errore: 'File troppo grande (max 10 MB)' });
      continue;
    }
    const r = await caricaScheda(user, f.name, f.buf);
    if (!r.duplicato) await ereditaPerModello(r.modello).catch(() => 0);       // sigle gia' decise da altri modelli: si decidono da sole
    await accodaDopoCarico(user, r);                                            // analisi IA, se l'interruttore e' acceso
    // Solo per prova (?riprova=1): un file gia' caricato non si rifiuta, si rimanda alla IA per una nuova analisi
    risultati.push(r.duplicato && riprova ? { ...r, riprova: await rianalizzaDuplicato(user, r.id) } : r);
  }
  return c.json({ risultati });
});

// ─── Revisione ────────────────────────────────────────────────────────────────

const PropostaSchema = z.object({
  tipo: z.enum(['componente', 'codice']),
  ambito: z.enum(['MODELLO', 'TUTTI']),
  modello: z.string().max(30).optional(),
  pattern: z.string().max(200).optional(), comp_tipo: z.string().max(40).optional(), valore: z.string().max(300).optional(),
  esempio_testo: z.string().max(1000).optional(),
  codice: z.string().max(8).optional(), significato: z.string().max(300).optional(), categoria: z.string().max(60).optional(),
});

const DecisioneSchema = z.object({
  rev: z.number().int().min(0),
  item_key: z.string().min(1).max(200),
  decisione: z.enum(['conferma_vm', 'conferma_ia', 'correggi', 'ignora', 'verificato_immagini']),
  valore_dopo: z.object({
    tipo: z.string().max(40).optional(), valore: z.string().max(300).optional(),
    frammento: z.string().max(600).optional(), significato: z.string().max(300).optional(),
  }).nullable().optional(),
  motivo: z.string().max(500).nullable().optional(),
  proposta: PropostaSchema.nullable().optional(),
});

ferrariRoutes.post('/files/:id/decisioni', requireManage(VISTA), async (c) => {
  const body = await parseBody(c, DecisioneSchema);
  return c.json(await registraDecisione(utente(c), parseId(c.req.param('id')), body));
});

const RevSchema = z.object({ rev: z.number().int().min(0) });

ferrariRoutes.post('/files/:id/valida', requireManage(VISTA), async (c) => {
  const { rev } = await parseBody(c, RevSchema);
  return c.json(await validaScheda(utente(c), parseId(c.req.param('id')), rev));
});

ferrariRoutes.post('/files/:id/rifiuta', requireManage(VISTA), async (c) => {
  const body = await parseBody(c, RevSchema.extend({ motivo: z.string().min(1).max(500) }));
  return c.json(await rifiutaScheda(utente(c), parseId(c.req.param('id')), body.rev, body.motivo));
});

ferrariRoutes.post('/files/:id/rianalizza', requireManage(VISTA), async (c) =>
  c.json(await rianalizza(utente(c), parseId(c.req.param('id')))));

ferrariRoutes.post('/files/:id/reinvia-ia', requireManage(VISTA), async (c) =>
  c.json(await reinviaAllaIa(utente(c), parseId(c.req.param('id')))));

ferrariRoutes.post('/files/:id/solo-vm', requireManage(VISTA), async (c) =>
  c.json(await revisioneSenzaIa(utente(c), parseId(c.req.param('id')))));

// ─── Pacchetti ────────────────────────────────────────────────────────────────

ferrariRoutes.get('/bundle', requireModule(VISTA), async (c) => c.json(await listaBundle()));

ferrariRoutes.get('/bundle/:id/download', requireModule(VISTA), async (c) => {
  const id = c.req.param('id') ?? '';
  if (!UUID_RE.test(id)) throw new HTTPException(400, { message: 'ID pacchetto non valido' });
  const b = await scaricaBundle(id);
  return scarica(c, b.filename, b.contenuto, 'application/zip');
});

ferrariRoutes.post('/bundle/to-ai', requireManage(VISTA), async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = z.object({ file_ids: z.array(z.number().int().positive()).max(500).optional() }).safeParse(body);
  if (!parsed.success) throw new HTTPException(400, { message: 'file_ids non valido' });
  const r = await creaPacchettoToAi(utente(c), parsed.data.file_ids);
  c.header('X-Bundle-Id', r.manifest.bundle_id);
  return scarica(c, r.filename, r.zip, 'application/zip');
});

ferrariRoutes.post('/bundle/knowledge', requireManage(VISTA), async (c) => {
  const r = await creaPacchettoConoscenza(utente(c));
  c.header('X-Bundle-Id', r.manifest.bundle_id);
  return scarica(c, r.filename, r.zip, 'application/zip');
});

ferrariRoutes.post('/bundle/import', requireManage(VISTA), async (c) => {
  const [f] = await leggiFile(c, 'file', 1);
  return c.json(await importaRisultatoIa(utente(c), f!.name, f!.buf));
});

// ─── Conoscenza ───────────────────────────────────────────────────────────────

ferrariRoutes.get('/conoscenza', requireModule(VISTA), async (c) => {
  const stato = c.req.query('stato');
  if (stato && !['proposta', 'approvata', 'rifiutata', 'revocata'].includes(stato)) throw new HTTPException(400, { message: 'Stato non valido' });
  return c.json({ ...(await listaConoscenza(stato)), tipi: TIPI_DIZIONARIO });
});

ferrariRoutes.post('/conoscenza/proposte', requireManage(VISTA), async (c) => {
  const { proposte } = await parseBody(c, z.object({ proposte: z.array(PropostaSchema).min(1).max(500) }));
  const user = utente(c);
  const ids: number[] = [];
  for (const p of proposte) ids.push(await proponiConoscenzaDiretta(user, p));
  return c.json({ ids });
});

ferrariRoutes.post('/conoscenza/:entita/decisione', requireManage(SUPERVISORE), async (c) => {
  const entita = c.req.param('entita');
  if (entita !== 'codice' && entita !== 'componente') throw new HTTPException(400, { message: 'Entità non valida' });
  const body = await parseBody(c, z.object({
    ids: z.array(z.number().int().positive()).min(1).max(500),
    azione: z.enum(['approva', 'rifiuta', 'revoca']),
    motivo: z.string().max(500).nullable().optional(),
  }));
  return c.json(await decidiConoscenza(utente(c), entita, body.ids, body.azione, body.motivo ?? null));
});

// ─── Configurazione, ricerca, storico ─────────────────────────────────────────

ferrariRoutes.get('/config', requireModule(VISTA), async (c) => c.json(await configCorrente()));

ferrariRoutes.put('/config', requireManage(SUPERVISORE), async (c) => {
  const body = await parseBody(c, z.object({
    sampling_pct: z.number().int().min(0).max(100).optional(),
    four_eyes: z.boolean().optional(),
    ia_attesa_ore: z.number().int().min(1).max(24 * 30).optional(),
  }));
  await aggiornaConfig(utente(c), body);
  return c.json(await configCorrente());
});

ferrariRoutes.get('/segreto', requireManage(SUPERVISORE), async (c) => c.json({ segreto: await mostraSegreto(utente(c)) }));

ferrariRoutes.get('/cerca', requireModule(VISTA), async (c) => c.json(await cerca(c.req.query('q') ?? '')));

ferrariRoutes.get('/audit', requireModule(VISTA), async (c) => {
  const limite = Math.min(Math.max(Number(c.req.query('limite') ?? 200) || 200, 1), 1000);
  return c.json(await listaAudit(limite, c.req.query('entita') || undefined, c.req.query('id') || undefined));
});

ferrariRoutes.get('/audit/verifica', requireModule(VISTA), async (c) => c.json(await verificaCatenaAudit()));
