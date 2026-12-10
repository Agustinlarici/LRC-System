// Ricorda la pagina da cui si arriva (solo navigazione dentro l'app, per scheda del browser),
// così «← Indietro» può tornare lì invece che a un elenco fisso.
const CUR = 'lrc_cur_path';
const PREV = 'lrc_prev_path';

export function trackPath(pathname: string) {
  try {
    const cur = sessionStorage.getItem(CUR);
    if (cur === pathname) return;
    if (cur) sessionStorage.setItem(PREV, cur);
    sessionStorage.setItem(CUR, pathname);
  } catch { /* sessionStorage non disponibile: resta il link fisso */ }
}

// Pagina da cui si arriva a `pathname`. L'effetto della pagina può girare prima di trackPath:
// se «corrente» non è ancora questa pagina, allora è proprio quella da cui si arriva.
export function getPrevPath(pathname: string): string | null {
  try {
    const cur = sessionStorage.getItem(CUR);
    return cur === pathname ? sessionStorage.getItem(PREV) : cur;
  } catch { return null; }
}

// Nome leggibile della pagina precedente (solo quelle da cui si apre una scheda)
export function prevLabel(path: string | null): string | null {
  if (!path) return null;
  if (path === '/hr/dipendenti') return 'Dipendenti';
  if (path.startsWith('/hr/dipendenti/')) return 'Scheda precedente';
  if (path.startsWith('/hr/organigramma')) return 'Organigramma';
  if (path.startsWith('/hr/richieste')) return 'Richieste';
  if (path.startsWith('/hr/scadenze')) return 'Scadenze';
  if (path.startsWith('/hr/vestiario')) return 'Vestiario';
  if (path.startsWith('/hr/analisi')) return 'Analisi HR';
  if (path.startsWith('/hr/evoluzione')) return 'Evoluzione Aziendale';
  if (path.startsWith('/hr/documenti')) return 'Documenti';
  if (path === '/hr') return 'Risorse Umane';
  return 'Indietro';
}
