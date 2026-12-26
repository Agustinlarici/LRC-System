'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { IconSettings } from '@/components/icons/ModuleIcons';
import { useAuth } from '@/lib/auth';
import { catalogoApi } from '@/lib/ferrari-catalogo';
import { regoleApi } from '@/lib/ordini-regole';
import { associazioniApi } from '@/lib/ordini-associazioni';
import { sopApi } from '@/lib/ordini-sop';
import { useModelloScelto } from '@/lib/ordini-modello';
import { Aiuto } from './Aiuto';
import { PASSI } from './passi';

const PRINCIPALI = [
  { href: '/ordini-produzione', testo: 'Commesse' },
  { href: '/ordini-produzione/componenti', testo: 'Componenti' },
];
const PRIMO = PASSI[0]!.href;

interface Stato { fatto: boolean; testo: string }

/** Pagine della configurazione: i passi e le voci di «Altro». */
const inConfigurazione = (p: string) => !PRINCIPALI.some(v => v.href === p);

/** Stato dei passi calcolato dai dati (non si segna niente a mano). `aggiorna` cambia quando la pagina ha dati nuovi. */
function useStatoPassi(attivo: boolean, modello: string, sop: boolean, aggiorna: unknown) {
  const [stato, setStato] = useState<(Stato | undefined)[]>([]);
  const [modelli, setModelli] = useState<string[]>([]);
  useEffect(() => {
    if (!attivo) return;
    let vivo = true;
    void (async () => {
      const [cat, valori, regole, assoc, imp, regSop] = await Promise.all([
        catalogoApi.elenco().catch(() => null), regoleApi.valori().catch(() => null), regoleApi.elenco().catch(() => null),
        associazioniApi.elenco().catch(() => null), sopApi.importazioni().catch(() => null), sopApi.regole().catch(() => null),
      ]);
      // il confronto è pesante e serve un SOP caricato: si calcola solo nei passi del SOP
      const conf = sop && imp?.importazioni[0] ? await sopApi.confronto().catch(() => null) : null;
      if (!vivo) return;
      const delModello = (m: string) => !modello || m === modello || m === '*';
      const out: (Stato | undefined)[] = [];
      if (cat) {
        const voci = cat.voci.filter(v => delModello(v.modello));
        const ok = voci.filter(v => v.stato === 'approvata').length;
        const daFare = voci.filter(v => v.stato === 'proposta' || (v.stato === 'approvata' && v.nome_proposto)).length;
        out[0] = { fatto: ok > 0 && daFare === 0, testo: `${ok} approvati · ${daFare} da approvare` };
        setModelli([...new Set(cat.voci.map(v => v.modello))].filter(m => m !== '*').sort((a, b) => a.localeCompare(b)));
      }
      const colori = valori?.filter(v => v.gruppo === 'COLORI').length;
      if (colori !== undefined) out[1] = { fatto: colori > 0, testo: `${colori} scritture di colori` };
      const attive = regole?.filter(r => r.attiva && delModello(r.modello));
      if (attive) out[2] = { fatto: attive.length > 0, testo: `${attive.length} regole attive` };
      if (assoc && attive) {
        const mie = assoc.filter(a => delModello(a.modello));
        const proposte = mie.filter(a => a.stato === 'proposta').length;
        const approvate = mie.filter(a => a.stato === 'approvata');
        // come il motore: la sigla deve essere associata per il modello della regola
        const associata = (sigla: string, m: string) => approvate.some(a => a.sigla.toUpperCase() === sigla.toUpperCase() && (m === '*' || a.modello === m || a.modello === '*'));
        const senza = attive.filter(r => r.componenti.length === 0 && !(r.scheda?.sigle ?? []).some(s => associata(s, r.modello))).length;
        out[3] = { fatto: attive.length > 0 && proposte === 0 && senza === 0, testo: `${approvate.length} approvate · ${proposte} da approvare · ${senza} regole senza componente` };
      }
      if (imp && regSop) {
        const colonne = imp.importazioni[0]?.colonne ?? [];
        const con = new Set(regSop.regole.map(r => r.colonna.toUpperCase()));
        const senza = colonne.filter(c => !con.has(c.toUpperCase())).length;
        out[4] = { fatto: colonne.length > 0 && regSop.regole.length > 0, testo: colonne.length === 0 ? 'Nessun SOP caricato' : `${colonne.length - senza} colonne con regola · ${senza} senza` };
      }
      if (conf) {
        const daVedere = conf.differenze.filter(d => !d.visto).length;
        // senza regole o senza schede caricate non c'è niente di confrontato: non è «fatto»
        const { confrontate } = conf.riepilogo;
        out[5] = { fatto: !conf.regole_mancanti && confrontate > 0 && daVedere === 0, testo: `${confrontate} commesse confrontate · ${daVedere} differenze da vedere` };
      }
      setStato(out);
    })();
    return () => { vivo = false; };
  }, [attivo, modello, sop, aggiorna]);
  return { stato, modelli };
}

const linguetta = (on: boolean) => `whitespace-nowrap border-b-2 -mb-px px-0.5 py-2 text-sm transition-colors ${on ? 'border-ink-900 font-semibold text-ink-900' : 'border-transparent font-medium text-muted hover:text-ink-900'}`;

/** Due voci in vista (Commesse, Componenti) e «Configurazione»; nelle pagine di configurazione mostra i passi. */
export function OrdiniNav({ aggiorna }: { aggiorna?: unknown }) {
  const pathname = usePathname();
  const { canView, canManage } = useAuth();
  const gestisce = canManage('ferrari_schede');
  const config = inConfigurazione(pathname);
  const [modello, setModello] = useModelloScelto();
  const corrente = PASSI.findIndex(p => p.href === pathname);
  const { stato, modelli } = useStatoPassi(config, modello, pathname.startsWith('/ordini-produzione/sop'), aggiorna);

  if (!config) {
    return (
      <div className="d-print-none mb-6 flex max-w-full flex-wrap items-end justify-between gap-3 border-b border-line">
        {/* Stesso aspetto di `Tabs`, ma sono link */}
        <div className="flex flex-wrap gap-6">
          {PRINCIPALI.map(v => <Link key={v.href} href={v.href} className={linguetta(pathname === v.href)} aria-current={pathname === v.href ? 'page' : undefined}>{v.testo}</Link>)}
        </div>
        {gestisce && (
          <Link href={PRIMO} className="btn-secondary group-gear mb-2 inline-flex items-center gap-2"><IconSettings className="gear h-4 w-4" />Configurazione</Link>
        )}
      </div>
    );
  }

  const altro = [
    { label: 'Categorie colonne', href: '/ordini-produzione/categorie' },
    ...(canView('fatturazione') ? [{ label: 'Prezzi (prova)', href: '/ordini-produzione/prezzi' }] : []),
    ...(gestisce ? [{ label: 'Impostazioni schede', href: '/ordini-produzione/impostazioni', title: 'Sigle, modelli, cartella degli Excel e PC IA' }] : []),
    { label: 'Elaborazione IA', href: '/ordini-produzione/elaborazione' },
  ];
  const passo = corrente >= 0 ? PASSI[corrente] : undefined;
  const prima = corrente > 0 ? PASSI[corrente - 1] : undefined;
  const dopo = corrente >= 0 ? PASSI[corrente + 1] : undefined;

  return (
    <div className="card d-print-none mb-4 !p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex items-center gap-3">
          <Link href="/ordini-produzione" className="btn-secondary">← Commesse</Link>
          <span className="text-sm font-semibold text-ink-900">Configurazione</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select className="input !w-44" aria-label="Modello" value={modello} onChange={e => setModello(e.target.value)}>
            <option value="">Tutti i modelli</option>
            {[...new Set([...modelli, ...(modello ? [modello] : [])])].map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          {corrente >= 2 && <Link href="/ordini-produzione/analisi" className="btn-secondary">Prova con una scheda</Link>}
          <ActionMenu label="Altro" items={altro} />
        </div>
      </div>

      <ol className="flex overflow-x-auto">
        {PASSI.map((p, i) => {
          const on = i === corrente;
          const fatto = stato[i]?.fatto;
          return (
            <li key={p.href} className="min-w-[8.5rem] flex-1">
              <Link href={p.href} aria-current={on ? 'step' : undefined}
                className={`flex items-center gap-2 border-b-2 px-4 py-3 text-sm ${on ? 'border-ink-900 font-semibold text-ink-900' : 'border-transparent font-medium text-muted hover:bg-stone-50 hover:text-ink-900'}`}>
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${fatto ? 'bg-success text-white' : on ? 'bg-ink-800 text-white' : 'bg-stone-200 text-muted'}`}
                  title={fatto ? 'Fatto' : 'Da fare'}>{fatto ? '✓' : i + 1}</span>
                {p.nome}
              </Link>
            </li>
          );
        })}
      </ol>

      {passo && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <b>{corrente + 1}. {passo.nome}</b>
            <Aiuto titolo={`${corrente + 1}. ${passo.nome}`} guida={passo.guida} />
            <span className="text-muted">{passo.breve}</span>
            {stato[corrente] && <span className="text-muted">— {stato[corrente]!.testo}</span>}
          </div>
          <div className="flex gap-2">
            {prima && <Link href={prima.href} className="btn-secondary">← {prima.nome}</Link>}
            {dopo && <Link href={dopo.href} className="btn-secondary">Avanti: {dopo.nome} →</Link>}
          </div>
        </div>
      )}
    </div>
  );
}
