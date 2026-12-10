import type { HrEmployee } from '@/types';
import type { ImportResult, ImportIssue } from '@/components/ui/ImportExcelButton';

// Import «solo date di cessazione»: due colonne, COGNOME E NOME e DATA CESSAZIONE (gg/mm/aaaa).
// Tocca solo data_cessazione (nessun altro campo della scheda). Se la scheda ha già una data
// uguale o più recente di quella del file, resta quella della scheda.
// Una data trascorsa fa passare la persona a «cessato» (lo decide il backend, come nella scheda).

type Row = Record<string, string>;

// Chiave di confronto: senza maiuscole, accenti, apostrofi tipografici e spazi doppi
const norm = (s: string | null | undefined) => (s ?? '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[’`´]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

// gg/mm/aa o gg/mm/aaaa → YYYY-MM-DD; null se non è una data di calendario valida
export function parseDataCessazione(s: string | undefined): string | null {
  const m = (s ?? '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!m) return null;
  const d = +m[1], mo = +m[2], y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export type EsitoRiga =
  | { tipo: 'imposta'; emp: HrEmployee; data: string; prima: string | null }
  | { tipo: 'invariata'; emp: HrEmployee; type: string; motivo: string }
  | { tipo: 'problema'; type: string; name: string; note: string };

// Per ogni riga del file decide cosa fare, senza scrivere nulla
export function pianifica(rows: Row[], employees: HrEmployee[]): EsitoRiga[] {
  // «cognome nome» e «nome cognome» → persone (più persone = nome ambiguo)
  const byName = new Map<string, HrEmployee[]>();
  for (const e of employees) {
    for (const k of new Set([norm(`${e.cognome} ${e.nome}`), norm(`${e.nome} ${e.cognome}`)])) {
      byName.set(k, [...(byName.get(k) ?? []), e]);
    }
  }
  const visti = new Map<number, string>();   // persona → data già assegnata da una riga precedente
  const out: EsitoRiga[] = [];
  for (const row of rows) {
    const nome = (row['cognome_e_nome'] ?? '').trim();
    const raw = (row['data_cessazione'] ?? '').trim();
    if (!nome && !raw) continue;
    const name = nome || '(senza nome)';
    if (!nome) { out.push({ tipo: 'problema', type: 'Riga incompleta', name, note: 'manca COGNOME E NOME' }); continue; }
    const data = parseDataCessazione(raw);
    if (!data) {
      out.push({ tipo: 'problema', type: 'Data non valida', name, note: raw ? `«${raw}»: serve il formato gg/mm/aaaa` : 'data di cessazione vuota' });
      continue;
    }
    const found = byName.get(norm(nome)) ?? [];
    if (found.length === 0) { out.push({ tipo: 'problema', type: 'Non trovato', name, note: 'nessuna scheda con questo cognome e nome' }); continue; }
    if (found.length > 1) { out.push({ tipo: 'problema', type: 'Nome ambiguo', name, note: `${found.length} schede con questo nome: non si cambia nessuna` }); continue; }
    const emp = found[0];
    const gia = visti.get(emp.id);
    if (gia) { out.push({ tipo: 'problema', type: 'Doppione nel file', name, note: `la persona compare già con ${gia}: riga ignorata` }); continue; }
    visti.set(emp.id, data.split('-').reverse().join('/'));
    if (emp.data_cessazione_bloccata) { out.push({ tipo: 'invariata', emp, type: 'Invariata · data bloccata', motivo: 'data bloccata da HR' }); continue; }
    const attuale = emp.data_cessazione ? emp.data_cessazione.slice(0, 10) : null;
    if (attuale && attuale >= data) {
      out.push(attuale === data
        ? { tipo: 'invariata', emp, type: 'Invariata · già questa data', motivo: 'la scheda ha già questa data' }
        : { tipo: 'invariata', emp, type: 'Invariata · scheda con data successiva', motivo: `la scheda ha già ${attuale.split('-').reverse().join('/')}, successiva a quella del file` });
      continue;
    }
    out.push({ tipo: 'imposta', emp, data, prima: attuale });
  }
  return out;
}

export async function runCessazioniImport(
  rows: Row[],
  deps: {
    backend: string; employees: HrEmployee[];
    // Anteprima con le persone divise per situazione: null = annulla, altrimenti gli indici (in `voci`) delle righe «Impostata» da applicare
    anteprima: (voci: ImportIssue[]) => Promise<Set<number> | null>;
  },
): Promise<ImportResult> {
  const { backend, employees, anteprima } = deps;
  if (!rows.some(r => 'cognome_e_nome' in r && 'data_cessazione' in r)) {
    return { inserted: 0, skipped: 0, errors: 1, detail: 'File non riconosciuto: servono le colonne COGNOME E NOME e DATA CESSAZIONE.' };
  }
  const piano = pianifica(rows, employees);
  const daFare = piano.filter((p): p is Extract<EsitoRiga, { tipo: 'imposta' }> => p.tipo === 'imposta');
  const nonApplicate = piano.length - daFare.length;
  const oggi = new Date().toISOString().slice(0, 10);
  const dmy = (d: string) => d.split('-').reverse().join('/');
  const nomeDi = (e: HrEmployee) => `${e.cognome} ${e.nome}`;

  const voci: ImportIssue[] = piano.map(p => {
    if (p.tipo === 'problema') return { type: p.type, name: p.name, note: p.note };
    if (p.tipo === 'invariata') return { type: p.type, name: nomeDi(p.emp), note: p.motivo };
    const type = p.data <= oggi && p.emp.stato !== 'cessato' ? 'Impostata · passa a cessato' : p.prima ? 'Impostata · data aggiornata' : 'Impostata · data nuova';
    return { type, name: nomeDi(p.emp), note: `${p.prima ? `${dmy(p.prima)} → ` : ''}${dmy(p.data)}` };
  });

  if (daFare.length === 0) {
    return { inserted: 0, updated: 0, skipped: nonApplicate, errors: 0, issues: voci, detail: 'Nessuna data da impostare.' };
  }
  const scelte = await anteprima(voci);
  if (!scelte) {
    return { inserted: 0, updated: 0, skipped: piano.length, errors: 0, issues: voci, detail: 'Annullato: nessuna scheda modificata.' };
  }

  let updated = 0, errors = 0, saltate = 0;
  for (const p of daFare) {
    const voce = voci[piano.indexOf(p)];
    if (!scelte.has(piano.indexOf(p))) { saltate++; voce.type = 'Saltata'; voce.note = 'esclusa dall\'utente: nessuna modifica'; continue; }
    const res = await fetch(`${backend}/api/hr/employees/${p.emp.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
      body: JSON.stringify({ data_cessazione: p.data }),
    });
    if (res.ok) { updated++; continue; }
    errors++;
    voce.type = 'Errore'; voce.note = 'aggiornamento rifiutato dal server';
  }
  return { inserted: 0, updated, skipped: nonApplicate + saltate, errors, issues: voci };
}
