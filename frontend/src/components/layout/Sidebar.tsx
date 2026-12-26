'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MODULE_GROUPS, modulesByGroup } from '@/lib/modules';
import { useAuth } from '@/lib/auth';
import type { ModuleKey } from '@/types';
import { ICON_MAP, GROUP_ICON_MAP } from '@/components/icons/ModuleIcons';

// ─── SVG Icons (sidebar chrome only) ───────────────────────────────────────────

function IconMenu() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-5 h-5 shrink-0">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}
function IconHome() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-5 h-5 shrink-0">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
  );
}
function IconChevron({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
      className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${open ? '' : 'rotate-180'}`}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
    </svg>
  );
}

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

// Barretta rossa a sinistra della voce attiva (accento di marca)
function ActiveMark() {
  return <span aria-hidden className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-[3px] rounded-r-full bg-accent" />;
}

// Pallino con il numero di scadenze HR non ancora prese in carico (0 = nascosto)
function CountBadge({ n, className = '' }: { n: number; className?: string }) {
  if (n <= 0) return null;
  return (
    <span className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-brand text-white text-[10px] font-semibold leading-none shrink-0 ${className}`}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

// ─── Permission key map ───────────────────────────────────────────────────────

const MODULE_KEY_MAP: Record<string, ModuleKey | ModuleKey[]> = {
  '/ingresso-merci':     'ingresso_merci',
  '/packing':            'packing',
  '/monitor':            'monitor',
  '/monitor/resumen':    'monitor_resumen',
  '/buffer':             'buffer',
  '/mappa':              'mappa',
  '/tickets':            'tickets',
  '/progetti':           'tickets_it',
  '/quality-control-station':      'photo_station',
  '/admin/system':       'impostazioni',
  '/dashboards':              'dashboards',
  '/dashboards/heatmap':      'dashboards',
  '/dashboards/lead-time':    'dashboards',
  '/dashboards/trends':       'dashboards',
  '/dashboards/quantita':     'dashboards',
  '/dashboards/qualita':      'dashboards',
  '/spma':                    'spma',
  '/recepciones':             'recepciones',
  '/edi':                     'edi',
  '/webddt':                  'webddt',
  '/fatturazione':            'fatturazione',
  '/spedizione-bucci':        'spedizione_bucci',
  '/admin/monitor/parate':    'monitor_parate',
  '/admin/monitor/motivi':    'monitor_motivi',
  '/qualita':                 'qualita',
  '/produzione':              'programma_produzione',
  '/ferrari':                 'ferrari_schede',
  '/ordini-produzione':       'ferrari_schede',
  '/hr':                      ['hr', 'hr_team'],
  '/hr/dipendenti':           ['hr', 'hr_team'],
  '/hr/richieste':            ['hr', 'hr_team'],
  '/hr/scadenze':             ['hr', 'hr_team'],
  '/hr/documenti':            'hr',
  '/hr/vestiario/persone':    'hr',
  '/hr/organigramma':         ['hr', 'hr_team'],
  '/hr/analisi':              'hr',
  '/hr/evoluzione':           'hr',
};

// ─── Component ────────────────────────────────────────────────────────────────

export function Sidebar() {
  const pathname  = usePathname();
  const [expanded,   setExpanded]   = useState(true);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const { user, canView, canManage, logout } = useAuth();
  const [deadlineCount, setDeadlineCount] = useState(0);
  const [requestCount, setRequestCount] = useState(0);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  // Chiude il menu utente cliccando fuori o cambiando pagina
  useEffect(() => {
    if (!userMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) setUserMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [userMenuOpen]);
  useEffect(() => { setUserMenuOpen(false); }, [pathname]);
  const canSeeHr = canView('hr');

  // Scadenze HR da vedere: si aggiorna a ogni cambio pagina e quando la pagina
  // Scadenze segna qualcosa come visto/in lavorazione.
  useEffect(() => {
    if (!canSeeHr) { setDeadlineCount(0); return; }
    let cancelled = false;
    async function loadCount() {
      try {
        const res = await fetch(`${BACKEND}/api/hr/deadline-pending-count`, { credentials: 'include' });
        if (res.ok && !cancelled) setDeadlineCount((await res.json()).count ?? 0);
      } catch { /* badge opzionale */ }
    }
    loadCount();
    window.addEventListener('hr-deadlines-changed', loadCount);
    return () => { cancelled = true; window.removeEventListener('hr-deadlines-changed', loadCount); };
  }, [canSeeHr, pathname]);

  // Richieste (ferie, assenze, modifiche scheda) in attesa di decisione: solo per chi gestisce HR.
  const canManageHr = canManage('hr');
  useEffect(() => {
    if (!canManageHr) { setRequestCount(0); return; }
    let cancelled = false;
    async function loadCount() {
      try {
        const res = await fetch(`${BACKEND}/api/hr/requests-pending-count`, { credentials: 'include' });
        if (res.ok && !cancelled) setRequestCount((await res.json()).count ?? 0);
      } catch { /* badge opzionale */ }
    }
    loadCount();
    window.addEventListener('hr-requests-changed', loadCount);
    return () => { cancelled = true; window.removeEventListener('hr-requests-changed', loadCount); };
  }, [canManageHr, pathname]);

  // Restore sidebar expanded state + open the group containing the current page
  useEffect(() => {
    const saved = localStorage.getItem('sidebar-expanded');
    if (saved !== null) setExpanded(saved === 'true');
  }, []);

  useEffect(() => {
    // Auto-open the group that contains the active page
    const activeGroup = MODULE_GROUPS.find(g =>
      modulesByGroup(g).some(m => pathname === m.href || pathname.startsWith(m.href + '/'))
    );
    if (activeGroup) setOpenGroups(prev => new Set([...prev, activeGroup]));
  }, [pathname]);

  function toggleSidebar() {
    setExpanded(prev => {
      localStorage.setItem('sidebar-expanded', String(!prev));
      return !prev;
    });
  }

  function expandToGroup(group: string) {
    setExpanded(true);
    localStorage.setItem('sidebar-expanded', 'true');
    setOpenGroups(new Set([group]));
  }

  function toggleGroup(group: string) {
    setOpenGroups(prev => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }

  // Check if a module is accessible
  function canAccess(href: string, manageOnly?: boolean): boolean {
    const keys = [MODULE_KEY_MAP[href]].flat();
    if (!keys[0]) return true;
    return keys.some(key => manageOnly ? canView(key) || canManage(key) : canView(key));
  }

  function isActive(href: string): boolean {
    // Vestiario si apre su «Persone e consegne»; il Riepilogo (/hr/vestiario) è lo stesso modulo
    const path = pathname === '/hr/vestiario' ? '/hr/vestiario/persone' : pathname;
    if (href === '/') return path === '/';
    if (path === href) return true;
    if (path.startsWith(href + '/')) {
      // Don't mark parent active if a sibling module more specifically matches
      const allHrefs = Object.keys(MODULE_KEY_MAP);
      const hasSibling = allHrefs.some(h => h !== href && h.startsWith(href + '/') && path.startsWith(h));
      return !hasSibling;
    }
    return false;
  }

  return (
    <aside className={`d-print-none relative min-h-full bg-ink-900 text-white flex flex-col shrink-0 transition-all duration-300 ${
      expanded ? 'w-56' : 'w-[68px]'
    }`}>

      {/* Logo */}
      <div className="flex items-center justify-center border-b border-white/10 h-20 px-4">
        <img src="/logo-white.png" alt="STR" className="h-11 select-none object-contain" />
      </div>

      {/* Nav */}
      <nav className="flex-1 px-2 py-3 overflow-y-auto overflow-x-hidden sidebar-scroll space-y-0.5">

        {/* Toggle button */}
        <button onClick={toggleSidebar}
          aria-label={expanded ? 'Comprimi menu' : 'Espandi menu'}
          className={`w-full flex items-center px-2.5 py-2 rounded-lg text-sm text-zinc-500
            hover:bg-white/5 hover:text-white transition-colors mb-1
            ${expanded ? 'justify-end' : 'justify-center'}`}
        >
          {expanded
            ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5 shrink-0"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
            : <IconMenu />}
        </button>

        {/* Home */}
        <Link href="/" title="Home"
          className={`nudge relative flex items-center gap-3 px-2.5 py-2.5 rounded-xl text-sm transition-colors
            ${expanded ? '' : 'justify-center'}
            ${isActive('/') ? 'bg-white/10 text-white' : 'text-zinc-400 hover:bg-white/5 hover:text-white'}`}
        >
          {isActive('/') && <ActiveMark />}
          <span className="nudge-icon flex shrink-0"><IconHome /></span>
          {expanded && <span className="min-w-0 break-words font-medium">Home</span>}
        </Link>

        {/* Grouped modules */}
        {MODULE_GROUPS.map(group => {
          const items = modulesByGroup(group).filter(m => m.adminOnly ? user?.role === 'admin' : canAccess(m.href, m.manageOnly));
          if (items.length === 0) return null;

          const groupOpen   = openGroups.has(group);
          const groupActive = items.some(m => isActive(m.href));
          const GroupIcon   = GROUP_ICON_MAP[group] ?? IconHome;

          return (
            <div key={group} className="pt-1">
              {expanded ? (
                // ── Expanded: collapsible group header ──────────────────────
                <>
                  <button onClick={() => toggleGroup(group)}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium
                      transition-colors select-none
                      ${groupActive && !groupOpen
                        ? 'text-white hover:bg-white/5'
                        : 'text-zinc-400 hover:bg-white/5 hover:text-white'}`}
                  >
                    <span className="min-w-0 break-words text-left font-semibold">{group}</span>
                    <span className="flex items-center gap-1.5">
                      {group === 'HR' && !groupOpen && <CountBadge n={deadlineCount + requestCount} />}
                      <IconChevron open={groupOpen} />
                    </span>
                  </button>
                  {groupOpen && (
                    <div className="mt-0.5 space-y-0.5">
                      {items.map(m => {
                        const Icon   = ICON_MAP[m.sidebar] ?? IconHome;
                        const active = isActive(m.href);
                        return (
                          <Link key={m.href} href={m.href} title={m.label}
                            className={`nudge relative flex items-center gap-3 pl-5 pr-2.5 py-2 rounded-xl text-sm transition-colors
                              ${active ? 'bg-white/10 text-white' : 'text-zinc-400 hover:bg-white/5 hover:text-white'}`}
                          >
                            {active && <ActiveMark />}
                            <span className="nudge-icon flex shrink-0"><Icon /></span>
                            <span className="min-w-0 flex-1 break-words font-medium leading-snug">{m.label}</span>
                            {m.href === '/hr/scadenze' && <CountBadge n={deadlineCount} />}
                            {m.href === '/hr/richieste' && <CountBadge n={requestCount} />}
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                // ── Collapsed: one icon per group, click expands sidebar ────
                <button onClick={() => expandToGroup(group)} title={group}
                  className={`w-full flex justify-center px-2.5 py-2.5 rounded-lg transition-colors
                    ${groupActive ? 'text-white bg-white/10' : 'text-zinc-500 hover:bg-white/5 hover:text-zinc-300'}`}
                >
                  <span className="relative">
                    <GroupIcon />
                    {group === 'HR' && <CountBadge n={deadlineCount + requestCount} className="absolute -top-1.5 -right-2" />}
                  </span>
                </button>
              )}
            </div>
          );
        })}
      </nav>

      {/* Footer — utente: toccandolo si apre il menu con "Esci" */}
      <div ref={userMenuRef} className="relative border-t border-white/10 px-2 py-3">
        {userMenuOpen && (
          <div className="absolute bottom-full left-2 mb-1 min-w-[10rem] rounded-xl bg-ink-800 border border-white/10 shadow-float p-1 z-50">
            <button onClick={logout}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-zinc-300 hover:bg-white/10 hover:text-white transition-colors">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-4 h-4 shrink-0">
                <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
              Esci
            </button>
          </div>
        )}
        <button onClick={() => setUserMenuOpen(o => !o)} aria-haspopup="menu" aria-expanded={userMenuOpen}
          title={user?.display_name}
          className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-white/5 transition-colors text-left
            ${expanded ? '' : 'justify-center'}`}>
          <span className="flex items-center justify-center w-8 h-8 rounded-full bg-white/10 text-white text-xs font-semibold shrink-0">
            {(user?.display_name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('')}
          </span>
          {expanded && (
            <>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block text-sm font-medium text-white break-words">{user?.display_name ?? 'STR System'}</span>
                {user?.department_name && <span className="block text-xs text-zinc-400 break-words">{user.department_name}</span>}
              </span>
              <IconChevron open={!userMenuOpen} />
            </>
          )}
        </button>
      </div>
    </aside>
  );
}
