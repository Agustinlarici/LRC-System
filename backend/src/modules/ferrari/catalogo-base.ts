// Catalogo dei componenti per modello: parte pura (nessun database).
// Idea: i pedidi hanno una descrizione tipo «F171VS-PARAURTI ANTERIORE CARB. OPACO»: prima del trattino il modello, dopo il nome.
// Il programma propone le voci; una persona le approva. Regole fisse:
//  - quello che scrive una persona non lo cambia mai l'automatismo;
//  - una voce nuova e' una «proposta», una voce approvata con un nome diverso nei pedidi mette il nome nuovo in «nome_proposto»;
//  - una voce rifiutata non si ripropone; un nome proposto e scartato non si ripropone.

export interface Letto { modello: string; codice: string; nome: string; n: number; esempio: string }

export interface VoceCatalogo {
  id: number; modello: string; codice_articolo: string; nome: string;
  origine: 'manuale' | 'automatica'; stato: 'proposta' | 'approvata' | 'rifiutata';
  nome_proposto: string | null; nome_scartato: string | null;
}

export type Operazione =
  | { tipo: 'nuova'; letto: Letto }
  | { tipo: 'aggiorna'; id: number; nome?: string; nome_proposto: string | null; n: number; esempio: string };

export const compatta = (t: string): string => t.replace(/\s+/g, ' ').trim();
const chiaveNome = (t: string): string => compatta(t).toUpperCase();

/** «F171VS-PARAURTI ANTERIORE» → { modello: 'F171VS', nome: 'PARAURTI ANTERIORE' }. Il modello deve avere lettere e cifre. */
export function leggiDescrizione(descrizione: string): { modello: string; nome: string } | null {
  const m = /^\s*([A-Za-z0-9]{2,12})\s*-\s*(\S.*)$/.exec(descrizione ?? '');
  if (!m) return null;
  const modello = m[1]!.toUpperCase();
  if (!/[A-Z]/.test(modello) || !/\d/.test(modello)) return null;
  const nome = compatta(m[2]!).slice(0, 200);
  return nome ? { modello, nome } : null;
}

export interface RigaPedido { codice: string; descrizione: string; n: number }

/** Per ogni codice articolo sceglie la lettura (modello + nome) piu' frequente. I codici senza descrizione leggibile si contano in `scartati`. */
export function leggiPedidi(righe: readonly RigaPedido[]): { letti: Letto[]; scartati: number } {
  const perCodice = new Map<string, Map<string, Letto>>();
  const tutti = new Set<string>();
  for (const r of righe) {
    const codice = compatta(r.codice).toUpperCase();
    if (!codice) continue;
    tutti.add(codice);
    const l = leggiDescrizione(r.descrizione);
    if (!l) continue;
    const k = `${l.modello}|${chiaveNome(l.nome)}`;
    const m = perCodice.get(codice) ?? new Map<string, Letto>();
    const x = m.get(k);
    if (x) x.n += r.n; else m.set(k, { modello: l.modello, codice, nome: l.nome, n: r.n, esempio: compatta(r.descrizione).slice(0, 300) });
    perCodice.set(codice, m);
  }
  const letti = [...perCodice.values()].map(m => [...m.values()].sort((a, b) => b.n - a.n || a.nome.localeCompare(b.nome))[0]!);
  return { letti: letti.sort((a, b) => a.modello.localeCompare(b.modello) || a.codice.localeCompare(b.codice)), scartati: tutti.size - perCodice.size };
}

/** Cosa fare con quello che si e' letto nei pedidi, date le voci che ci sono gia'. Non tocca mai nome o stato di quello che ha deciso una persona. */
export function riconcilia(esistenti: readonly VoceCatalogo[], letti: readonly Letto[]): Operazione[] {
  const per = new Map(esistenti.map(e => [`${e.modello}|${e.codice_articolo}`, e] as const));
  const ops: Operazione[] = [];
  for (const l of letti) {
    const e = per.get(`${l.modello}|${l.codice}`);
    if (!e) { ops.push({ tipo: 'nuova', letto: l }); continue; }
    const base = { tipo: 'aggiorna' as const, id: e.id, n: l.n, esempio: l.esempio };
    if (e.stato === 'proposta') ops.push({ ...base, nome: l.nome, nome_proposto: null });
    else if (e.stato === 'rifiutata') ops.push({ ...base, nome_proposto: null });
    else {
      const diverso = chiaveNome(l.nome) !== chiaveNome(e.nome) && chiaveNome(l.nome) !== chiaveNome(e.nome_scartato ?? '');
      ops.push({ ...base, nome_proposto: diverso ? l.nome : null });
    }
  }
  return ops;
}
