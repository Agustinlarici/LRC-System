'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';

export type Rule = { field: 'modello' | 'componente' | 'commessa' | 'seriale'; op: 'equals' | 'starts_with' | 'empty'; negate: boolean; value: string };

const FIELD: Record<Rule['field'], string> = { modello: 'Modello', componente: 'Componente', commessa: 'Commessa', seriale: 'Seriale' };
const OP: Record<Rule['op'], string> = { equals: 'è uguale a', starts_with: 'comincia con', empty: 'è vuoto' };
const MAX_RULES = 20;

export const ruleText = (r: Rule) => `${FIELD[r.field]} ${r.negate ? 'NON ' : ''}${OP[r.op]}${r.op === 'empty' ? '' : ` «${r.value}»`}`;

// Due serie di filtri per stazione, stessa forma ma significato diverso:
//  - «tavolo»: quali ordini della sua fase prende la stazione (senza filtri prende tutto);
//  - «ia»: tra quelli che prende, quali vanno anche all'IA (senza filtri non va niente in automatico).
const KIND = {
  tavolo: { path: 'rules', titolo: 'Ordini del tavolo', vuoto: 'Nessun filtro: prende tutti gli ordini delle sue fasi', vuotoEdit: 'Nessun filtro: la stazione prende tutto delle sue fasi.',
            tolti: 'Filtri tolti: la stazione prende tutto', aggiungi: 'Aggiungi filtri', modifica: 'Modifica filtri' },
  ia:     { path: 'ia-rules', titolo: 'Verso l\u2019IA', vuoto: 'Nessun filtro: nessun ordine va all\u2019IA in automatico (solo col pulsante «Manda all\u2019IA»)',
            vuotoEdit: 'Nessun filtro: nessun ordine va all\u2019IA in automatico.', tolti: 'Filtri tolti: niente va all\u2019IA in automatico',
            aggiungi: 'Scegli cosa mandare all\u2019IA', modifica: 'Modifica filtri IA' },
} as const;

/** Filtri di una stazione: riassunto sempre visibile, modifica a richiesta. */
export function StationRules({ stationId, rules, canEdit, onSaved, kind = 'tavolo' }: { stationId: number; rules: Rule[]; canEdit: boolean; onSaved: () => void; kind?: keyof typeof KIND }) {
  const k = KIND[kind];
  const toast = useToast();
  const [draft, setDraft] = useState<Rule[] | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!draft) return;
    const clean = draft.map(r => ({ ...r, value: r.op === 'empty' ? '' : r.value.trim() })).filter(r => r.op === 'empty' || r.value);
    setSaving(true);
    try {
      await api.put(`/api/quality-control-station/stations/${stationId}/${k.path}`, { rules: clean });
      toast.success(clean.length ? 'Filtri salvati' : k.tolti);
      setDraft(null); onSaved();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Errore nel salvataggio'); }
    finally { setSaving(false); }
  };
  const set = (i: number, patch: Partial<Rule>) => setDraft(d => d && d.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  if (draft === null) {
    return (
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="font-medium text-ink-900">{k.titolo}:</span>
        {rules.length === 0
          ? <span className="text-muted">{k.vuoto}</span>
          : rules.map((r, i) => <span key={i} className={`rounded-full px-2 py-0.5 ${r.negate ? 'bg-warning/10 text-warning' : 'bg-stone-100 text-ink-900'}`}>{ruleText(r)}</span>)}
        {canEdit && <button type="button" className="text-accent-ink underline" onClick={() => setDraft(rules.map(r => ({ ...r })))}>{rules.length ? k.modifica : k.aggiungi}</button>}
      </div>
    );
  }
  return (
    <div className="mt-2 rounded-ctl border border-line p-3 text-sm">
      <p className="mb-1 text-sm font-medium text-ink-900">{k.titolo}</p>
      <p className="mb-2 text-xs text-muted">
        Stesso campo: basta uno (O). Campi diversi: devono valere tutti (E). Maiuscole ignorate. Se l’ordine non ha ancora quel campo
        (es. modello non ancora mandato da iKnow), «è/comincia con» non coincide e «NON» sì.
      </p>
      {draft.length === 0 && <p className="mb-2 text-xs text-muted">{k.vuotoEdit}</p>}
      <ul className="space-y-2">
        {draft.map((r, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2">
            <select className="input !w-auto" aria-label="Campo" value={r.field} onChange={e => set(i, { field: e.target.value as Rule['field'] })}>
              {Object.entries(FIELD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <select className="input !w-auto" aria-label="Negazione" value={r.negate ? 'no' : 'si'} onChange={e => set(i, { negate: e.target.value === 'no' })}>
              <option value="si">deve</option><option value="no">NON deve</option>
            </select>
            <select className="input !w-auto" aria-label="Operatore" value={r.op} onChange={e => set(i, { op: e.target.value as Rule['op'] })}>
              {Object.entries(OP).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            {r.op !== 'empty' && <input className="input !w-40" aria-label="Valore" maxLength={64} value={r.value} placeholder="es. F" onChange={e => set(i, { value: e.target.value })} />}
            <Button variant="ghost" onClick={() => setDraft(d => d && d.filter((_, k) => k !== i))}>Togli</Button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="ghost" disabled={draft.length >= MAX_RULES} onClick={() => setDraft(d => d && [...d, { field: 'modello', op: 'starts_with', negate: false, value: '' }])}>Aggiungi filtro</Button>
        <Button disabled={saving} onClick={save}>Salva</Button>
        <Button variant="ghost" disabled={saving} onClick={() => setDraft(null)}>Annulla</Button>
      </div>
    </div>
  );
}
