// Fatturazione: motore delle regole di prezzo. Puro (senza DB), così si prova senza BC.
// Regola = un articolo (o '*' = tutti) + catena di passi + prezzo. Si cerca una parola; se la trova si passa al passo successivo,
// se no la regola non fa nulla. Se tutti i passi trovano la loro parola, il prezzo si somma.
// Passo: 1° passo: ovunque o entro i primi N caratteri; passi successivi: dopo la fine del precedente, ovunque o entro N caratteri.
// Nessun passo = vale sempre (prezzo base).
// Passo-marca: un passo le cui alternative sono tutte «[MARCA]» di una regola per fornitore ATTIVA non cerca testo: e' una
// condizione («un componente della distinta base e' arrivato da quel fornitore», cercato in BC in sincronizzazione).
// Non consuma testo e non muove la finestra del passo successivo.
import { z } from 'zod';

export const MAX_REGOLE = 200000;   // una regola per articolo: servono decine di migliaia (oggi ~15k, previste 100k+)
export const MAX_PASSI = 3;   // la tabella ha 3 colonne di ricerca

export const PassoSchema = z.object({
  cerca:    z.array(z.string().trim().min(1).max(60)).min(1).max(40),   // alternative; «@NOME» = gruppo di parole
  finestra: z.number().int().min(1).max(1000).nullable(),               // null = senza limite
});
export type Passo = z.infer<typeof PassoSchema>;

export const RegolaInputSchema = z.object({
  nome:    z.string().trim().max(120),                                  // nota libera
  attiva:  z.boolean(),
  article_code: z.string().trim().min(1).max(60),                       // codice di vendita; '*' = tutti gli articoli
  prezzo:  z.number().min(-1_000_000).max(1_000_000),
  passi:   z.array(PassoSchema).max(MAX_PASSI),                         // catena: ogni passo deve trovare la sua parola
});
export type RegolaInput = z.infer<typeof RegolaInputSchema>;
export type Regola = RegolaInput & { id: number };

export type Gruppi = Map<string, string[]>;

/** Marche per i passi-marca: `conosciute` = marche delle regole per fornitore attive; `soddisfatte` = marche del fornitore trovato in BC per la riga. */
export interface Marche { conosciute: ReadonlySet<string>; soddisfatte: ReadonlySet<string> }
export const codice = (c: string): string => c.trim().toUpperCase();

export const normalizza = (t: string): string => t.toUpperCase().replace(/\s+/g, ' ').trim();

function parole(passo: Passo, gruppi: Gruppi): string[] {
  const out = new Set<string>();
  for (const c of passo.cerca) {
    if (c.startsWith('@')) for (const p of gruppi.get(normalizza(c.slice(1))) ?? []) { const n = normalizza(p); if (n) out.add(n); }
    else { const n = normalizza(c); if (n) out.add(n); }
  }
  return [...out];
}

/** Marche di un passo-marca (tutte le alternative sono «[X]» con X conosciuta); null se il passo e' una normale ricerca di testo. */
export function marcheDelPasso(passo: Passo, marche?: Marche): string[] | null {
  if (!marche || marche.conosciute.size === 0) return null;
  const out: string[] = [];
  for (const c of passo.cerca) {
    const m = /^\[([^[\]]+)\]$/.exec(normalizza(c));
    const x = m ? m[1]!.trim() : '';
    if (!x || !marche.conosciute.has(x)) return null;   // basta un'alternativa normale: il passo resta testo (compatibilita')
    out.push(x);
  }
  return out;
}

function cerca(testo: string, passi: Passo[], i: number, da: number, gruppi: Gruppi, marche?: Marche): boolean {
  if (i === passi.length) return true;
  const passo = passi[i]!;
  const mp = marcheDelPasso(passo, marche);
  if (mp) return mp.some(m => marche!.soddisfatte.has(m)) && cerca(testo, passi, i + 1, da, gruppi, marche);
  const limite = passo.finestra == null ? testo.length : Math.min(testo.length, da + passo.finestra);
  for (const parola of parole(passo, gruppi)) {
    for (let pos = testo.indexOf(parola, da); pos >= 0 && pos + parola.length <= limite; pos = testo.indexOf(parola, pos + 1)) {
      if (cerca(testo, passi, i + 1, pos + parola.length, gruppi, marche)) return true;   // prova tutte le occorrenze (backtracking)
    }
  }
  return false;
}

export interface RegolaApplicata { id: number; nome: string; prezzo: number }
/** `marcheUsate` = marche usate come condizione da regole applicate: il loro prezzo sta solo nella regola normale (niente doppia somma con «Regole per fornitore»). */
export interface Calcolo { totale: number; applicate: RegolaApplicata[]; marcheUsate?: string[] }

export function calcola(descrizione: string, articolo: string, regole: Regola[], gruppi: Gruppi, marche?: Marche): Calcolo {
  const testo = normalizza(descrizione);
  const art = codice(articolo);
  const applicate: RegolaApplicata[] = [];
  const usate = new Set<string>();
  for (const r of regole) {
    if (!r.attiva) continue;
    if (r.article_code !== '*' && codice(r.article_code) !== art) continue;
    if (!cerca(testo, r.passi, 0, 0, gruppi, marche)) continue;                          // nessun passo = prezzo base
    applicate.push({ id: r.id, nome: r.nome, prezzo: r.prezzo });
    for (const p of r.passi) for (const m of marcheDelPasso(p, marche) ?? []) if (marche!.soddisfatte.has(m)) usate.add(m);
  }
  const totale = Math.round(applicate.reduce((s, a) => s + a.prezzo, 0) * 100) / 100;
  return usate.size > 0 ? { totale, applicate, marcheUsate: [...usate] } : { totale, applicate };
}

/** Chiave di una regola (articolo + catena): due regole uguali si sommerebbero per errore, quindi non possono coesistere. */
export function chiaveRegola(r: Pick<RegolaInput, 'article_code' | 'passi'>): string {
  const passi = r.passi.map(p => `${[...new Set(p.cerca.map(normalizza))].sort().join(',')}@${p.finestra ?? ''}`);
  return `${codice(r.article_code)}|${passi.join('>')}`;
}

/** Regole candidate per un articolo (le sue + quelle per tutti), calcolate una volta sola: con migliaia di regole evita di scorrerle tutte per ogni riga. */
export function indicizza(regole: Regola[]): (articolo: string) => Regola[] {
  const tutte: Regola[] = [];
  const perArticolo = new Map<string, Regola[]>();
  for (const r of regole) {
    if (r.article_code === '*') { tutte.push(r); continue; }
    const k = codice(r.article_code);
    perArticolo.set(k, [...(perArticolo.get(k) ?? []), r]);
  }
  const cache = new Map<string, Regola[]>();
  return (articolo: string) => {
    const k = codice(articolo);
    let out = cache.get(k);
    if (!out) { out = [...(perArticolo.get(k) ?? []), ...tutte]; cache.set(k, out); }
    return out;
  };
}
