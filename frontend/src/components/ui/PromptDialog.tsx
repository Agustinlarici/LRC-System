'use client';

import { useCallback, useRef, useState } from 'react';

export const SKIP_ALL = Symbol('skip-all');
export type PromptResult = string | null | typeof SKIP_ALL;

interface PromptOptions {
  title: string;
  message?: string;
  label: string;
  placeholder?: string;
  /** Testo già scritto nel campo (per modificare un valore esistente) */
  defaultValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Se presente mostra un terzo bottone che risponde SKIP_ALL (es. per chiudere una serie di richieste) */
  skipAllLabel?: string;
}

// Sostituisce window.prompt con una finestra del programma. Uso:
//   const { ask, dialog } = usePromptDialog();
//   const nome = await ask({ title: '…', label: 'Nome' });   // string | null (annullato)
//   … return (<>{…}{dialog}</>)
export function usePromptDialog() {
  const [opts, setOpts] = useState<PromptOptions | null>(null);
  const [value, setValue] = useState('');
  const resolver = useRef<((r: PromptResult) => void) | null>(null);

  const ask = useCallback((o: PromptOptions) => new Promise<PromptResult>(resolve => {
    resolver.current = resolve;
    setValue(o.defaultValue ?? '');
    setOpts(o);
  }), []);

  function close(result: PromptResult) {
    setOpts(null);
    resolver.current?.(result);
    resolver.current = null;
  }

  const dialog = opts && (
    <div className="fixed inset-0 bg-ink-950/40 flex items-center justify-center z-[100] p-4" onClick={() => close(null)}>
      <form
        role="dialog"
        aria-modal="true"
        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } }}
        className="bg-white rounded-card shadow-float w-full max-w-md p-6 space-y-4"
        onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); close(value.trim() || null); }}
      >
        <h2 className="text-base font-medium text-ink-900">{opts.title}</h2>
        {opts.message && <p className="text-sm text-muted">{opts.message}</p>}
        <div>
          <label className="label">{opts.label}</label>
          <input autoFocus className="input" value={value} placeholder={opts.placeholder} onChange={e => setValue(e.target.value)} />
        </div>
        <div className="flex items-center justify-end gap-2 flex-wrap">
          {opts.skipAllLabel && (
            <button type="button" onClick={() => close(SKIP_ALL)} className="btn-secondary text-sm mr-auto">{opts.skipAllLabel}</button>
          )}
          <button type="button" onClick={() => close(null)} className="btn-secondary text-sm">{opts.cancelLabel ?? 'Annulla'}</button>
          <button type="submit" disabled={!value.trim()} className="btn-primary text-sm">{opts.confirmLabel ?? 'Conferma'}</button>
        </div>
      </form>
    </div>
  );

  return { ask, dialog };
}

interface ChoiceOptions {
  title: string;
  message?: string;
  options: { value: string; label: string }[];
  cancelLabel?: string;
  /** Se presente mostra un bottone che risponde SKIP_ALL */
  skipAllLabel?: string;
}

// Sostituisce una scelta tra più alternative con una finestra del programma. Uso:
//   const { choose, dialog } = useChoiceDialog();
//   const v = await choose({ title: '…', options: [{ value: '1', label: 'Mario Rossi' }] });
export function useChoiceDialog() {
  const [opts, setOpts] = useState<ChoiceOptions | null>(null);
  const resolver = useRef<((r: PromptResult) => void) | null>(null);

  const choose = useCallback((o: ChoiceOptions) => new Promise<PromptResult>(resolve => {
    resolver.current = resolve;
    setOpts(o);
  }), []);

  function close(result: PromptResult) {
    setOpts(null);
    resolver.current?.(result);
    resolver.current = null;
  }

  const dialog = opts && (
    <div className="fixed inset-0 bg-ink-950/40 flex items-center justify-center z-[100] p-4" onClick={() => close(null)}>
      <div className="bg-white rounded-card shadow-float w-full max-w-md p-6 space-y-4" onClick={e => e.stopPropagation()}>
        <h2 className="text-base font-medium text-ink-900">{opts.title}</h2>
        {opts.message && <p className="text-sm text-muted">{opts.message}</p>}
        <div className="flex flex-col gap-2 max-h-72 overflow-auto">
          {opts.options.map(o => (
            <button key={o.value} type="button" onClick={() => close(o.value)} className="btn-secondary text-sm text-left">{o.label}</button>
          ))}
        </div>
        <div className="flex items-center justify-end gap-2 flex-wrap">
          {opts.skipAllLabel && <button type="button" onClick={() => close(SKIP_ALL)} className="btn-secondary text-sm mr-auto">{opts.skipAllLabel}</button>}
          <button type="button" onClick={() => close(null)} className="btn-secondary text-sm">{opts.cancelLabel ?? 'Salta'}</button>
        </div>
      </div>
    </div>
  );

  return { choose, dialog };
}

interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Azione distruttiva: bottone rosso e fuoco iniziale su «Annulla» */
  danger?: boolean;
}

// Sostituisce window.confirm con una finestra del programma. Uso:
//   const { confirm, dialog } = useConfirmDialog();
//   if (!(await confirm({ title: '…', message: '…' }))) return;   // false = annullato
//   … return (<>{…}{dialog}</>)
export function useConfirmDialog() {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((r: boolean) => void) | null>(null);

  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>(resolve => {
    resolver.current = resolve;
    setOpts(o);
  }), []);

  function close(result: boolean) {
    setOpts(null);
    resolver.current?.(result);
    resolver.current = null;
  }

  const dialog = opts && (
    <div className="fixed inset-0 bg-ink-950/40 flex items-center justify-center z-[100] p-4" onClick={() => close(false)}>
      <form
        role="dialog"
        aria-modal="true"
        className="bg-white rounded-card shadow-float w-full max-w-md p-6 space-y-4"
        onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); close(true); }}
        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(false); } }}
      >
        <h2 className="text-base font-medium text-ink-900">{opts.title}</h2>
        {opts.message && <p className="text-sm text-muted">{opts.message}</p>}
        <div className="flex items-center justify-end gap-2">
          <button type="button" autoFocus={opts.danger} onClick={() => close(false)} className="btn-secondary text-sm">{opts.cancelLabel ?? 'Annulla'}</button>
          <button type="submit" autoFocus={!opts.danger} className={`${opts.danger ? 'btn-danger' : 'btn-primary'} text-sm`}>{opts.confirmLabel ?? 'Conferma'}</button>
        </div>
      </form>
    </div>
  );

  return { confirm, dialog };
}
