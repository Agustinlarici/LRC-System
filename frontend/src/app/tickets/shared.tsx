import { StatusBadge, type Tone } from '@/components/ui/StatusBadge';

// Etichette, colori e stili comuni alle pagine dei ticket.
export const STATUS_LABELS: Record<string, string> = {
  aperto: 'Aperto', in_lavorazione: 'In lavorazione', in_attesa: 'In attesa',
  in_attesa_approvazione: 'In attesa di approvazione',
  risolto: 'Risolto', chiuso: 'Chiuso', riaperto: 'Riaperto',
};
const STATUS_TONES: Record<string, Tone> = {
  aperto: 'info', in_lavorazione: 'warning', in_attesa: 'neutral', in_attesa_approvazione: 'warning',
  risolto: 'success', chiuso: 'neutral', riaperto: 'danger',
};
export const PRIORITY_OPTIONS = ['bassa', 'media', 'alta', 'critica'];
export const PRIORITY_LABELS: Record<string, string> = { bassa: 'Bassa', media: 'Media', alta: 'Alta', critica: 'Critica' };
const PRIORITY_TONES: Record<string, Tone> = { bassa: 'neutral', media: 'info', alta: 'warning', critica: 'danger' };

export function TicketStatus({ status }: { status: string }) {
  return <StatusBadge tone={STATUS_TONES[status]}>{STATUS_LABELS[status] ?? status}</StatusBadge>;
}
export function TicketPriority({ priority }: { priority: string }) {
  return <StatusBadge tone={PRIORITY_TONES[priority]}>{PRIORITY_LABELS[priority] ?? priority}</StatusBadge>;
}

export const TH = 'px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-muted';
export const TD = 'px-4 py-2.5';
export const TR_LINK = 'border-t border-stone-100 hover:bg-stone-50 cursor-pointer transition-colors';

export function IconWarning({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M12 9v4m0 4h.01M10.3 4.3 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z" />
    </svg>
  );
}

export function BloccaLavoro() {
  return (
    <span className="flex items-center gap-1 text-xs font-medium text-danger">
      <IconWarning className="h-3.5 w-3.5" /> Blocca lavoro
    </span>
  );
}
