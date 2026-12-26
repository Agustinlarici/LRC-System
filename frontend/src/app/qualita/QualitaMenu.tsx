'use client';

import Link from 'next/link';
import { useAuth } from '@/lib/auth';

const options = [
  {
    href:        '/qualita/nuova',
    title:       'Nuova segnalazione',
    icon:        'M4 20h4L19 9l-4-4L4 16v4z',
    needsManage: false,
  },
  {
    href:        '/qualita/cerca',
    title:       'Cerca',
    icon:        'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
    needsManage: false,
  },
  {
    href:        '/qualita/impostazioni',
    title:       'Impostazioni',
    icon:        'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
    needsManage: true,
  },
];

export function QualitaMenu() {
  const { canManage } = useAuth();

  const visible = options.filter(o => !o.needsManage || canManage('qualita'));

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {visible.map((opt) => (
        <Link
          key={opt.href}
          href={opt.href}
          className="card group hover:shadow-md transition-shadow cursor-pointer"
        >
          <div className="flex items-center gap-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-ctl bg-accent-soft text-accent-ink">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden><path d={opt.icon} /></svg>
            </span>
            <div>
              <h2 className="font-semibold text-ink-900 group-hover:text-accent-ink">
                {opt.title}
              </h2>
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
}
