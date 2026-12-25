'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { compareCategorie } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { EmptyState } from '@/components/ui/EmptyState';
import type { ProdSheetRow, ProdSheetCategoria, ProdCategoryOrder } from '@/types';

// Un'unica riga per commessa: unisce le categorie/caratteristiche di tutti
// gli articoli/componenti della commessa (utile per vedere il quadro completo
// senza scorrere righe separate per ogni componente).
function raggruppaPerCommessa(rows: ProdSheetRow[], categoryOrderMap: Map<string, number>): ProdSheetRow[] {
  const gruppi = new Map<string, ProdSheetRow[]>();
  for (const r of rows) {
    const list = gruppi.get(r.commessa) ?? [];
    list.push(r);
    gruppi.set(r.commessa, list);
  }

  return [...gruppi.values()].map(gruppo => {
    const primo = gruppo[0];
    const codici = [...new Set(gruppo.map(r => r.codice_articolo))];
    const descrizioni = codici.map(codice =>
      gruppo.find(r => r.codice_articolo === codice)?.descrizione ?? '',
    );
    const colori = [...new Set(gruppo.map(r => r.colore).filter((c): c is string => !!c))];
    const insertionTs = gruppo
      .map(r => r.insertion_line_ts)
      .filter((t): t is string => !!t)
      .sort()[0] ?? null;

    const categorie = new Map<string, Map<string, boolean>>();
    for (const r of gruppo) {
      for (const cat of r.categorie) {
        const valori = categorie.get(cat.categoria) ?? new Map<string, boolean>();
        for (const c of cat.caratteristiche) {
          const esistente = valori.get(c.valore);
          if (esistente === undefined || (esistente === true && !c.daAltroComponente)) {
            valori.set(c.valore, c.daAltroComponente);
          }
        }
        categorie.set(cat.categoria, valori);
      }
    }
    const categorieOut: ProdSheetCategoria[] = [...categorie.entries()].map(([categoria, valori]) => ({
      categoria,
      caratteristiche: [...valori.entries()]
        .map(([valore, daAltroComponente]) => ({ valore, daAltroComponente }))
        .sort((a, b) => a.valore.localeCompare(b.valore)),
    }));
    categorieOut.sort((a, b) => compareCategorie(a.categoria, b.categoria, categoryOrderMap));

    return {
      fonte_ordine:      gruppo.some(r => r.fonte_ordine === 'confermato') ? 'confermato' : 'forecast',
      codice_articolo:   codici.join('\n'),
      commessa:          primo.commessa,
      descrizione:       descrizioni.join('\n'),
      ubicazione:        primo.ubicazione,
      insertion_line_ts: insertionTs,
      insertion_schedulato: gruppo.some(r => r.insertion_schedulato),
      chiuso:            gruppo.every(r => r.chiuso),
      colore:            colori.join(', ') || null,
      ultima_fase:       [...new Set(gruppo.map(r => r.ultima_fase).filter((f): f is string => !!f))].join('\n') || null,
      categorie:         categorieOut,
    };
  });
}

export function SheetTable({ rows, emptyAction }: { rows: ProdSheetRow[]; emptyAction?: React.ReactNode }) {
  const [raggruppa, setRaggruppa] = useState(false);
  // Densità della tabella: si ricorda nel browser (utile per chi lavora ogni giorno con tante righe)
  const [compatta, setCompatta] = useState(false);
  useEffect(() => {
    try { setCompatta(localStorage.getItem('sheet-compatta') === '1'); } catch { /* opzionale */ }
  }, []);
  function toggleCompatta() {
    setCompatta(c => {
      try { localStorage.setItem('sheet-compatta', c ? '0' : '1'); } catch { /* opzionale */ }
      return !c;
    });
  }
  const [categoryOrderMap, setCategoryOrderMap] = useState<Map<string, number>>(new Map());

  useEffect(() => {
    api.get<ProdCategoryOrder[]>('/api/prod/category-order')
      .then(list => setCategoryOrderMap(new Map(
        list.filter(c => c.ordine != null).map(c => [c.categoria, c.ordine as number]),
      )))
      .catch(() => {});
  }, []);

  const displayRows = useMemo(
    () => raggruppa ? raggruppaPerCommessa(rows, categoryOrderMap) : rows,
    [rows, raggruppa, categoryOrderMap],
  );

  const categorieUniche = useMemo(() => {
    const set = new Set<string>();
    displayRows.forEach(r => r.categorie.forEach(c => set.add(c.categoria)));
    return [...set].sort((a, b) => compareCategorie(a, b, categoryOrderMap));
  }, [displayRows, categoryOrderMap]);

  async function esportaExcel() {
    const XLSX = await import('xlsx');
    const data = displayRows.map((row, idx) => {
      const out: Record<string, string | number> = {
        '#':             idx + 1,
        Origine:         row.fonte_ordine === 'confermato' ? 'Confermato' : 'Forecast',
        Stato:           row.chiuso ? 'Spedito' : '',
        Commessa:        row.commessa,
        Codice:          row.codice_articolo,
        Descrizione:     row.descrizione ?? '',
        'Ingresso Linea': row.insertion_line_ts
          ? new Date(row.insertion_line_ts).toLocaleString('it-IT', {
              day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
            })
          : '',
        Colore:          row.colore ?? '',
        'Ultima Fase':   row.ultima_fase ?? '',
      };
      for (const cat of categorieUniche) {
        const match = row.categorie.find(c => c.categoria === cat);
        out[cat] = match ? match.caratteristiche.map(c => c.valore).join(', ') : '';
      }
      return out;
    });
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Programma Produzione');
    const stamp = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `programma-produzione-${stamp}.xlsx`);
  }

  if (rows.length === 0) {
    return (
      <EmptyState title="Nessun ordine trovato" hint="Non ci sono ordini con data di ingresso in linea per questi filtri." action={emptyAction && <span className="d-print-none">{emptyAction}</span>} />
    );
  }

  return (
    <div>
      <div className="d-print-none px-5 py-3 flex justify-end gap-2 border-b border-line">
        <Button variant={compatta ? 'primary' : 'secondary'} onClick={toggleCompatta} title="Righe più basse per vedere più ordini insieme">
          {compatta ? '✓ Vista compatta' : 'Vista compatta'}
        </Button>
        <Button onClick={esportaExcel}>Scarica Excel</Button>
        <Button variant={raggruppa ? 'primary' : 'secondary'} onClick={() => setRaggruppa(g => !g)}>
          {raggruppa ? '✓ Raggruppato per commessa' : 'Raggruppa per commessa'}
        </Button>
      </div>

      <div className={`overflow-auto max-h-[68vh] print:max-h-none print:overflow-visible ${compatta ? 'sheet-compact' : ''}`}>
        <table className="w-full text-sm border-separate border-spacing-0 operator-sheet">
        <thead>
          <tr>
            <th className="sheet-th text-center">#</th>
            <th className="sheet-th">Origine</th>
            <th className="sheet-th">Stato</th>
            <th className="sheet-th sheet-sticky">Commessa</th>
            <th className="sheet-th">Codice</th>
            <th className="sheet-th">Descrizione</th>
            <th className="sheet-th whitespace-nowrap">Ingresso Linea</th>
            <th className="sheet-th">Colore</th>
            <th className="sheet-th whitespace-nowrap">Ultima Fase</th>
            {categorieUniche.map(cat => (
              <th key={cat} className={`sheet-th ${cat === 'X.EXTRA' ? 'text-ink-900' : ''}`}>
                {cat}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {displayRows.map((row, idx) => (
            <tr key={`${row.codice_articolo}-${row.commessa}`} className="bg-white hover:bg-[#F3F8FE] transition-colors">
              <td className="sheet-td text-center">{idx + 1}</td>
              <td className="sheet-td">
                <StatusBadge tone={row.fonte_ordine === 'confermato' ? 'success' : 'warning'}>
                  {row.fonte_ordine === 'confermato' ? 'Confermato' : 'Forecast'}
                </StatusBadge>
              </td>
              <td className="sheet-td">
                {row.chiuso ? (
                  <StatusBadge tone="neutral">Spedito</StatusBadge>
                ) : <span className="text-stone-300">–</span>}
              </td>
              <td className="sheet-td sheet-sticky font-mono font-medium text-ink-900">{row.commessa}</td>
              <td className="sheet-td font-mono whitespace-pre-line">{row.codice_articolo}</td>
              <td className="sheet-td min-w-[180px] max-w-[260px] whitespace-pre-line break-words" title={row.descrizione ?? ''}>
                {row.descrizione ?? <span className="text-stone-300">–</span>}
              </td>
              <td className="sheet-td whitespace-nowrap">
                {row.insertion_line_ts ? (
                  <>
                    {new Date(row.insertion_line_ts).toLocaleString('it-IT', {
                      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
                    })}
                    {row.insertion_schedulato && (
                      <span
                        className="ml-1 text-warning"
                        title="Data da Schedulato — non ancora fisicamente in linea, da controllare"
                      >
                        ⚠
                      </span>
                    )}
                  </>
                ) : '–'}
              </td>
              <td className="sheet-td">{row.colore ?? <span className="text-stone-300">–</span>}</td>
              <td className="sheet-td whitespace-pre-line">{row.ultima_fase ?? <span className="text-stone-300">–</span>}</td>
              {categorieUniche.map(cat => {
                const match = row.categorie.find(c => c.categoria === cat);
                return (
                  <td key={cat} className={`sheet-td ${cat === 'X.EXTRA' ? 'max-w-[220px] whitespace-normal' : 'whitespace-nowrap'}`}>
                    {match ? match.caratteristiche.map((c, i) => (
                      <React.Fragment key={c.valore}>
                        {i > 0 && ', '}
                        <span
                          className={c.daAltroComponente ? 'text-warning' : undefined}
                          title={c.daAltroComponente ? 'Trovata nella descrizione di un altro componente della stessa commessa' : undefined}
                        >
                          {c.valore}
                        </span>
                      </React.Fragment>
                    )) : <span className="text-stone-300">–</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      </div>

      <style>{`
        @media print {
          @page { size: A4 landscape; margin: 10mm; }
          .d-print-none { display: none !important; }
          .operator-sheet { font-size: 8pt; }
        }
      `}</style>
    </div>
  );
}
