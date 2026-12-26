'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Sidebar } from './Sidebar';
import { ToastProvider } from '@/components/ui/Toast';
import { useAuth } from '@/lib/auth';
import type { ModuleKey } from '@/types';
import { isKioskPath } from '@/lib/kiosk';
import { usePageTracking } from '@/lib/usePageTracking';
import { trackPath } from '@/lib/prevPage';

// ─── Route → module mapping ───────────────────────────────────────────────────

function getModuleForPath(pathname: string): { key: ModuleKey | ModuleKey[]; needsManage?: boolean } | null {
  if (pathname.startsWith('/tickets/dashboard'))      return { key: 'tickets_it' };
  if (pathname.startsWith('/progetti'))               return { key: 'tickets_it' };
  if (pathname.startsWith('/photo-station'))          return { key: 'photo_station' };   // nome precedente: reindirizza
  if (pathname.startsWith('/quality-control-station'))          return { key: 'photo_station' };
  if (pathname.startsWith('/admin/system'))           return { key: 'impostazioni', needsManage: true };
  if (pathname.startsWith('/tickets'))               return { key: 'tickets' };
  if (pathname.startsWith('/ingresso-merci'))        return { key: 'ingresso_merci' };
  if (pathname.startsWith('/packing/impostazioni'))  return { key: 'packing', needsManage: true };
  if (pathname.startsWith('/packing'))               return { key: 'packing' };
  if (pathname.startsWith('/admin/monitor/motivi'))   return { key: 'monitor_motivi', needsManage: true };
  if (pathname.startsWith('/admin/monitor/parate'))   return { key: 'monitor_parate' };
  if (pathname.startsWith('/monitor/resumen'))        return { key: 'monitor_resumen' };
  if (pathname.startsWith('/monitor'))               return { key: 'monitor' };
  if (pathname.startsWith('/buffer'))                return { key: 'buffer' };
  if (pathname.startsWith('/mappa'))                 return { key: 'mappa' };
  if (pathname.startsWith('/dashboards'))            return { key: 'dashboards' };
  // accessibile con il permesso "spma" o quello di "Programma Produzione" (import sequenza usato da entrambi)
  if (pathname.startsWith('/spma/import'))           return { key: ['spma', 'programma_produzione'] };
  if (pathname.startsWith('/spma'))                  return { key: 'spma' };
  if (pathname.startsWith('/recepciones'))           return { key: 'recepciones' };
  if (pathname.startsWith('/edi'))                   return { key: 'edi' };
  if (pathname.startsWith('/qualita/impostazioni'))  return { key: 'qualita', needsManage: true };
  if (pathname.startsWith('/qualita'))               return { key: 'qualita' };
  if (pathname.startsWith('/produzione'))            return { key: 'programma_produzione' };
  if (pathname.startsWith('/ferrari'))               return { key: 'ferrari_schede' };
  if (pathname.startsWith('/ordini-produzione'))     return { key: 'ferrari_schede' };
  // HR: Documenti, Analisi ed Evoluzione solo con il permesso HR completo; il resto anche ai capi (hr_team)
  if (/^\/hr\/(documenti|analisi|evoluzione)/.test(pathname)) return { key: 'hr' };
  if (pathname.startsWith('/hr'))                    return { key: ['hr', 'hr_team'] };
  return null;
}

// ─── 403 block ────────────────────────────────────────────────────────────────

function AccessDenied() {
  return (
    <div className="flex-1 h-full flex items-center justify-center">
      <div className="text-center max-w-sm">
        <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-stone-200 text-muted">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className="h-6 w-6" aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" d="M7 11V7.5a5 5 0 0 1 10 0V11M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z" />
          </svg>
        </span>
        <h1 className="text-xl font-semibold text-ink-900 mb-2">Accesso negato</h1>
        <p className="text-sm text-muted">
          Non hai i permessi per accedere a questo modulo.<br />
          Contatta l'amministratore.
        </p>
      </div>
    </div>
  );
}

// ─── Loading skeleton ─────────────────────────────────────────────────────────

function LoadingShell() {
  return (
    <div className="w-full min-h-screen flex items-center justify-center bg-canvas">
      <div className="flex flex-col items-center gap-3">
        <div className="w-10 h-10 border-4 border-gray-200 border-t-ink-800 rounded-full animate-spin" />
        <p className="text-sm text-gray-400">Caricamento…</p>
      </div>
    </div>
  );
}

// ─── AppShell ─────────────────────────────────────────────────────────────────

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname  = usePathname();
  const router    = useRouter();
  const { user, loading, canView, canManage } = useAuth();

  // Fullscreen routes (no sidebar, no auth check)
  const isFullscreen = pathname === '/login' || pathname === '/device-pair' || pathname === '/cambio-password';
  const isTablet     = pathname.endsWith('/tablet') || pathname.startsWith('/qualita/tablet/');
  const isMonitor    = /^\/monitor\/\d+/.test(pathname);

  // Schermate kiosk: stile originale (vedi lib/kiosk.ts e .legacy-ui in globals.css)
  useEffect(() => {
    document.documentElement.classList.toggle('legacy-ui', isKioskPath(pathname));
  }, [pathname]);

  // Redirect to login if not authenticated (after loading)
  useEffect(() => {
    if (!loading && !user && !isFullscreen && !isTablet && !isMonitor) {
      sessionStorage.setItem('redirect_after_login', pathname);
      router.replace('/login');
    }
  }, [loading, user, isFullscreen, isTablet, isMonitor, router, pathname]);

  // Password generica assegnata dall'admin: obbliga il cambio prima di qualunque altra pagina
  useEffect(() => {
    if (!loading && user?.must_change_password && pathname !== '/cambio-password') {
      router.replace('/cambio-password');
    }
  }, [loading, user, pathname, router]);

  usePageTracking(user?.id ?? null, pathname, isFullscreen);
  useEffect(() => { trackPath(pathname); }, [pathname]);

  // ── Fullscreen layouts (no sidebar) ────────────────────────────────────────

  if (isFullscreen) {
    return <ToastProvider><div className="w-full min-h-screen">{children}</div></ToastProvider>;
  }

  if (isTablet) {
    return <ToastProvider><div className="w-full min-h-screen bg-gray-50">{children}</div></ToastProvider>;
  }

  if (isMonitor) {
    return <ToastProvider><div className="flex-1 overflow-hidden">{children}</div></ToastProvider>;
  }

  // ── Auth loading ───────────────────────────────────────────────────────────

  if (loading) {
    return <ToastProvider><LoadingShell /></ToastProvider>;
  }

  // ── Not authenticated → blank while redirecting ────────────────────────────

  if (!user) {
    return null;
  }

  // ── Cambio password obbligatorio → blank mentre reindirizza ────────────────

  if (user.must_change_password) {
    return null;
  }

  // ── Permission check for current module ───────────────────────────────────

  const currentModule = getModuleForPath(pathname);
  const moduleKeys = currentModule ? [currentModule.key].flat() : [];
  const hasAccess = !currentModule || moduleKeys.some(key =>
    currentModule.needsManage ? canManage(key) : canView(key)
  );

  return (
    <ToastProvider>
      <Sidebar />
      <div className="flex-1 min-w-0 h-full bg-ink-900 p-2 print:p-0 print:bg-white print:h-auto">
        <div className="h-full flex flex-col bg-canvas rounded-3xl overflow-hidden print:overflow-visible print:w-full print:rounded-none print:h-auto print:bg-white">
          <main className="flex-1 min-h-0 overflow-auto print:overflow-visible">
            {hasAccess
              ? <div className="p-6 pb-8 print:p-6">{children}</div>
              : <AccessDenied />
            }
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
