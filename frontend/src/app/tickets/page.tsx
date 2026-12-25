'use client';

import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '@/components/ui/PageHeader';
import { IconTicket, IconSearch, IconList, IconSettings } from '@/components/icons/ModuleIcons';

export default function TicketsPage() {
  const { canView, canManage } = useAuth();

  const options = [
    {
      href:        '/tickets/nuovo',
      title:       'Apri un ticket',
      description: 'Segnala un problema informatico o richiedi assistenza',
      Icon:        IconTicket,
      show:        true,
    },
    {
      href:        '/tickets/stato',
      title:       'Controlla stato ticket',
      description: 'Verifica lo stato di avanzamento di una segnalazione e i tuoi ticket',
      Icon:        IconSearch,
      show:        true,
    },
    {
      href:        '/tickets/dashboard',
      title:       'Gestione ticket',
      description: 'Gestisci e prendi in carico le segnalazioni ricevute',
      Icon:        IconList,
      show:        canView('tickets_it'),
    },
    {
      href:        '/tickets/impostazioni',
      title:       'Impostazioni',
      description: 'Categorie, reparti, SLA e priorità automatiche',
      Icon:        IconSettings,
      show:        canManage('tickets_admin'),
    },
  ].filter(o => o.show);

  return (
    <div>
      <PageHeader title="Ticket IT" />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {options.map((opt) => (
          <Link
            key={opt.href}
            href={opt.href}
            className={`card nudge hover:shadow-float transition-shadow ${opt.Icon === IconSettings ? 'group-gear' : ''}`}
          >
            <div className="flex items-start gap-4">
              <span className="flex items-center justify-center w-11 h-11 rounded-ctl bg-stone-100 text-ink-800 shrink-0">
                <opt.Icon className={`w-6 h-6 ${opt.Icon === IconSettings ? 'gear' : 'nudge-icon'}`} />
              </span>
              <div>
                <h2 className="font-semibold text-ink-900">{opt.title}</h2>
                <p className="text-sm text-muted mt-1">{opt.description}</p>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
