'use client';

import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';

export const MAX_NOTA_VISTA = 500;

/** Finestra per scrivere (facoltativa) cosa e' successo quando si segna una differenza come vista, o per correggere la nota di una gia' vista. */
export function NotaVistaDialog({ titolo, messaggio, iniziale, conferma, onConferma, onAnnulla }: {
  titolo: string; messaggio?: string; iniziale: string; conferma: string; onConferma: (nota: string) => void; onAnnulla: () => void;
}) {
  const [nota, setNota] = useState(iniziale);
  return (
    <Modal onClose={onAnnulla} z="z-[100]" className="max-w-md">
      <form
        className="space-y-4 rounded-card bg-white p-6 shadow-float"
        onSubmit={e => { e.preventDefault(); onConferma(nota.trim()); }}
      >
        <h2 className="text-base font-medium text-ink-900">{titolo}</h2>
        {messaggio && <p className="text-sm text-muted">{messaggio}</p>}
        <div>
          <label className="label" htmlFor="nota-vista">Cosa è successo? (facoltativo)</label>
          <textarea id="nota-vista" autoFocus className="input w-full" rows={4} maxLength={MAX_NOTA_VISTA} value={nota}
            placeholder="Es. SOP corretto a mano; scheda aggiornata dal cliente…" onChange={e => setNota(e.target.value)} />
          <p className="mt-1 text-right text-xs text-muted">{nota.length}/{MAX_NOTA_VISTA}</p>
        </div>
        <div className="flex items-center justify-end gap-2">
          <button type="button" className="btn-secondary text-sm" onClick={onAnnulla}>Annulla</button>
          <button type="submit" className="btn-primary text-sm">{conferma}</button>
        </div>
      </form>
    </Modal>
  );
}
