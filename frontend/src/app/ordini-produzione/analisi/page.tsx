'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtData, inviaFile, type DettaglioFile } from '@/lib/ferrari';
import { iaApi, leggiRiprova, type DettaglioJob, type SchedaIa, type StatoTappa, type Tappa } from '@/lib/ferrari-ia';
import { ETICHETTA_ORIGINE, regoleApi, type ComponentiCommessa, type Origine } from '@/lib/ordini-regole';
import { Errore } from '@/components/ferrari/Comuni';
import { TappeIa } from '@/components/ferrari/TappeIa';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge, type Tone } from '@/components/ui/StatusBadge';

// «Ordini produzione» → Analisi in diretta: si carica una scheda Excel e si vede, passo per passo, cosa fa il programma:
// lettura del file, lettura della VM, lettura della IA, confronto VM ↔ IA e confronto con la nota ordine.
// Il caricamento e' lo stesso di «Commesse» (stessa rotta): la scheda viene salvata e compare anche li'. Non c'e' nessuna rotta nuova:
// la pagina usa le API esistenti e interroga lo stato della IA ogni 2 secondi finche' il lavoro non finisce.

interface Caricamento { filename: string; size: number; ms: number; duplicato: boolean; sostituisce: number; riprova?: string }
interface Esito { id: number; filename: string; stato?: string; duplicato?: boolean; motivo?: string; errore?: string; riprova?: string; sostituisce?: number[] }

const TONO_STATO: Record<StatoTappa, Tone> = { fatto: 'success', in_corso: 'info', da_fare: 'neutral', attenzione: 'warning', errore: 'danger', saltato: 'neutral' };
const NOME_STATO: Record<StatoTappa, string> = { fatto: 'Fatto', in_corso: 'In corso', da_fare: 'In attesa', attenzione: 'Da guardare', errore: 'Errore', saltato: 'Saltato' };
const TONO_ORIGINE: Record<Origine, Tone> = { 'scheda+nota': 'success', 'piu info scheda': 'brand', 'solo scheda': 'neutral', 'solo nota': 'warning', 'non coincide': 'danger', default: 'info' };
const FINALI = ['fatto', 'errore', 'annullato'];

/** Stessa idea di `collapse` del backend: maiuscole, senza accenti, spazi singoli. Serve solo a mettere sulla stessa riga lo stesso codice. */
const chiave = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/\s+/g, ' ').trim();
const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

function Pannello({ n, titolo, stato, badge, children }: { n: number; titolo: string; stato: StatoTappa; badge?: string; children?: React.ReactNode }) {
  const attivo = stato !== 'da_fare' && stato !== 'saltato';
  return (
    <section className={`card animate-pageIn ${attivo ? '' : 'opacity-70'}`} aria-label={titolo}>
      <header className="flex flex-wrap items-center gap-3">
        <span className={`flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold ${stato === 'fatto' ? 'bg-success text-white' : stato === 'in_corso' ? 'bg-accent text-white motion-safe:animate-pulse' : stato === 'attenzione' ? 'bg-warning text-white' : stato === 'errore' ? 'bg-danger text-white' : 'border border-line bg-white text-muted'}`}>{n}</span>
        <h2 className="text-base font-semibold text-ink-900">{titolo}</h2>
        <StatusBadge tone={TONO_STATO[stato]}>{badge ?? NOME_STATO[stato]}</StatusBadge>
      </header>
      {children && <div className="mt-4">{children}</div>}
    </section>
  );
}

function Numero({ v, l, tono }: { v: number | string; l: string; tono?: Tone }) {
  const colore = tono === 'danger' ? 'text-danger' : tono === 'warning' ? 'text-warning' : tono === 'success' ? 'text-success' : 'text-ink-900';
  return (
    <div className="rounded-ctl border border-line bg-stone-50 px-4 py-2">
      <div className={`text-2xl font-bold tabular-nums ${colore}`}>{v}</div>
      <div className="text-xs text-muted">{l}</div>
    </div>
  );
}

const th = 'sticky top-0 z-10 bg-stone-50 px-3 py-2 text-left text-xs font-semibold text-muted';
const td = 'px-3 py-2 align-top';

export default function AnalisiPage() {
  const { canManage } = useAuth();
  const puoCaricare = canManage('ferrari_schede');
  const file = useRef<HTMLInputElement>(null);
  const corsa = useRef(0);
  const [errore, setErrore] = useState<string | null>(null);
  const [occupato, setOccupato] = useState(false);
  const [trascina, setTrascina] = useState(false);
  const [riprova, setRiprova] = useState(false);
  const [recenti, setRecenti] = useState<SchedaIa[]>([]);
  const [iaAttiva, setIaAttiva] = useState<boolean | null>(null);
  const [fileId, setFileId] = useState<number | null>(null);
  const [carico, setCarico] = useState<Caricamento | null>(null);
  const [det, setDet] = useState<DettaglioFile | null>(null);
  const [visibili, setVisibili] = useState(0);            // passi 1-3 (avvengono dentro la richiesta di caricamento): si svelano uno alla volta
  const [ia, setIa] = useState<SchedaIa | null>(null);
  const [job, setJob] = useState<DettaglioJob | null>(null);
  const [nota, setNota] = useState<ComponentiCommessa | null>(null);
  const [aggNota, setAggNota] = useState(0);
  const [riavvio, setRiavvio] = useState(0);
  const [soloDiff, setSoloDiff] = useState(true);
  const [soloVm, setSoloVm] = useState(true);

  useEffect(() => { setRiprova(leggiRiprova()); }, []);
  const caricaRecenti = useCallback(() => { iaApi.schede(50).then(setRecenti).catch(() => {}); }, []);
  useEffect(() => { caricaRecenti(); }, [caricaRecenti]);

  // Un file lasciato fuori dall'area di rilascio non deve farsi aprire dal browser
  useEffect(() => {
    const blocca = (e: DragEvent) => { if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault(); };
    window.addEventListener('dragover', blocca); window.addEventListener('drop', blocca);
    return () => { window.removeEventListener('dragover', blocca); window.removeEventListener('drop', blocca); };
  }, []);

  /** Apre una scheda gia' nel database (appena caricata o scelta dall'elenco): azzera tutto e svela i primi tre passi. */
  const apri = useCallback(async (id: number, c: Caricamento | null) => {
    const mia = ++corsa.current;
    setErrore(null); setIa(null); setJob(null); setNota(null); setDet(null); setVisibili(0); setFileId(null); setCarico(c);
    try {
      const [d, st] = await Promise.all([api.get<DettaglioFile>(`/api/ferrari/files/${id}`), iaApi.stato().catch(() => null)]);
      if (mia !== corsa.current) return;
      setIaAttiva(st ? st.config.attiva : null);
      setDet(d); setFileId(id); setVisibili(1);
      setTimeout(() => { if (mia === corsa.current) setVisibili(2); }, 450);
      setTimeout(() => { if (mia === corsa.current) setVisibili(3); }, 900);
    } catch (e) { if (mia === corsa.current) setErrore((e as Error).message); }
  }, []);

  async function caricaFile(files: File[]) {
    const excel = files.filter(f => /\.(xls|xlsx)$/i.test(f.name));
    if (excel.length === 0) { setErrore('Serve un file Excel (.xls o .xlsx)'); return; }
    const f = excel[0]!;
    setOccupato(true); setErrore(null);
    try {
      const t0 = performance.now();
      const r = await inviaFile<{ risultati: Esito[] }>(`/api/ferrari/files${riprova ? '?riprova=1' : ''}`, 'files', [f]);
      const x = r.risultati[0];
      const ms = Math.round(performance.now() - t0);
      if (!x) throw new Error('Nessuna risposta dal server');
      if (x.errore) throw new Error(`${x.filename}: ${x.errore}`);
      if (x.stato === 'QUARANTENA') throw new Error(`${x.filename}: non è una scheda (${x.motivo ?? 'formato non riconosciuto'})`);
      caricaRecenti();
      await apri(x.id, { filename: f.name, size: f.size, ms, duplicato: !!x.duplicato, sostituisce: x.sostituisce?.length ?? 0, riprova: x.riprova });
    } catch (e) { setErrore((e as Error).message); } finally { setOccupato(false); if (file.current) file.current.value = ''; }
  }

  // Passo 4-5: lo stato del lavoro IA si legge ogni 2 secondi, fino alla fine (o fino a 10 minuti)
  useEffect(() => {
    if (!fileId || iaAttiva !== true) return;
    let vivo = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    const giro = async (n: number) => {
      let finale = false;
      try {
        const r = (await iaApi.schede(200)).find(x => x.file_id === fileId) ?? null;
        if (!vivo) return;
        setIa(r);
        if (r?.job_id) {
          const d = await iaApi.dettaglio(r.job_id);
          if (!vivo) return;
          setJob(d);
          finale = FINALI.includes(r.stato ?? '');
        } else finale = n >= 3;                              // nessun lavoro dopo qualche giro: non ce n'e' (scheda anteriore all'IA)
      } catch (e) { if (vivo) setErrore((e as Error).message); finale = true; }
      if (finale) { if (vivo) setAggNota(x => x + 1); return; }   // a fine lavoro si rilegge la nota: ora sa dove la IA legge in modo diverso
      if (vivo && n < 300) t = setTimeout(() => { void giro(n + 1); }, 2000);
    };
    void giro(0);
    return () => { vivo = false; if (t) clearTimeout(t); };
  }, [fileId, iaAttiva, riavvio]);

  // Passo 6: componenti della commessa, dalla scheda e dalla nota ordine
  const commessa = det?.file.commessa ?? null;
  useEffect(() => {
    if (!commessa || visibili < 3) return;
    let vivo = true;
    regoleApi.componenti([commessa]).then(r => { if (vivo) setNota(r[0] ?? null); }).catch(e => { if (vivo) setErrore((e as Error).message); });
    return () => { vivo = false; };
  }, [commessa, visibili, aggNota]);

  async function rimanda() {
    if (!fileId) return;
    try { await iaApi.analizza(fileId); setJob(null); setIa(null); setRiavvio(x => x + 1); setErrore(null); } catch (e) { setErrore((e as Error).message); }
  }

  // ── Dati derivati ──────────────────────────────────────────────────────────
  const vm = det?.vm?.risultato ?? null;
  const risIa = job?.risultato ?? null;
  const statoJob = ia?.stato ?? job?.job.stato ?? null;

  const vmRighe = useMemo(() => {
    const o = vm?.opzioni ?? [];
    const conInfo = o.filter(x => x.unita.some(u => u.componenti.length > 0 || u.residuo.length > 0) || !x.codice_noto);
    return { tutte: o, conInfo };
  }, [vm]);
  const nComponenti = useMemo(() => (vm?.opzioni ?? []).reduce((n, o) => n + o.unita.reduce((m, u) => m + u.componenti.length, 0), 0), [vm]);
  const nResidui = useMemo(() => (vm?.opzioni ?? []).reduce((n, o) => n + o.unita.reduce((m, u) => m + u.residuo.length, 0), 0), [vm]);
  const nIgnoti = useMemo(() => (vm?.opzioni ?? []).filter(o => !o.codice_noto).length, [vm]);

  // VM e IA sulla stessa riga per codice; l'esito viene dal confronto del backend (le righe uguali non hanno discrepanze)
  const confronto = useMemo(() => {
    if (!vm || !risIa?.lettura) return null;
    const diff = new Map<string, { tipo: string; peso: string; dettaglio: string }[]>();
    for (const d of risIa.discrepanze) { const k = chiave(d.codice); diff.set(k, [...(diff.get(k) ?? []), d]); }
    const righe = new Map<string, { codice: string; vm: string[]; ia: string[]; testoVm: string; testoIa: string }>();
    const riga = (c: string) => righe.get(chiave(c)) ?? righe.set(chiave(c), { codice: c, vm: [], ia: [], testoVm: '', testoIa: '' }).get(chiave(c))!;
    for (const o of vm.opzioni) { const r = riga(o.codice); r.vm.push(o.valore || '—'); r.testoVm = [r.testoVm, o.unita.map(u => u.testo).join(' ')].filter(Boolean).join(' · '); }
    for (const o of risIa.lettura) { const r = riga(o.codice); r.ia.push(o.valore || '—'); r.testoIa = [r.testoIa, o.testi.join(' ')].filter(Boolean).join(' · '); }
    const lista = [...righe.entries()].map(([k, r]) => ({ ...r, diff: diff.get(k) ?? [] }));
    const conta = (tipo: string) => risIa.discrepanze.filter(d => d.tipo === tipo).length;
    return { lista, nDiff: lista.filter(r => r.diff.length > 0).length, soloVm: conta('solo_vm'), soloIa: conta('solo_ia'), diversi: conta('valore_diverso') + conta('testo_diverso') + conta('conteggio_diverso') };
  }, [vm, risIa]);

  // ── Stato dei sei passi ────────────────────────────────────────────────────
  const tIa: StatoTappa = iaAttiva === false ? 'saltato'
    : statoJob === 'fatto' ? 'fatto' : statoJob === 'errore' ? 'errore' : statoJob === 'attesa_ia' ? 'attenzione' : statoJob === 'annullato' ? 'saltato'
    : statoJob ? 'in_corso' : iaAttiva === true && !!fileId ? 'in_corso' : 'da_fare';
  const tConf: StatoTappa = tIa === 'saltato' ? 'saltato' : confronto ? (confronto.nDiff > 0 ? 'attenzione' : 'fatto') : tIa === 'errore' ? 'da_fare' : 'da_fare';
  const tNota: StatoTappa = !nota ? 'da_fare' : nota.n_ordini === 0 ? 'saltato' : nota.stato === 'attenzione' ? 'attenzione' : 'fatto';
  const tVm: StatoTappa = !vm ? 'da_fare' : nResidui + nIgnoti > 0 ? 'attenzione' : 'fatto';
  const tLett: StatoTappa = !det ? 'da_fare' : (vm?.anomalie.length ?? 0) > 0 || vm?.mercato.coerente === false ? 'attenzione' : 'fatto';
  const tFile: StatoTappa = det ? 'fatto' : occupato ? 'in_corso' : 'da_fare';
  const sta = (s: StatoTappa, n: number): StatoTappa => (det && visibili >= n ? s : det ? 'in_corso' : 'da_fare');

  const tappe: Tappa[] = [
    { passo: 'file', etichetta: 'File', stato: tFile, dettaglio: carico ? kb(carico.size) : undefined },
    { passo: 'lettura', etichetta: 'Lettura', stato: sta(tLett, 2), dettaglio: det?.file.commessa ? `Commessa ${det.file.commessa}` : undefined },
    { passo: 'vm', etichetta: 'Analisi VM', stato: sta(tVm, 3), dettaglio: vm ? `${vm.opzioni.length} righe` : undefined },
    { passo: 'ia', etichetta: 'Analisi IA', stato: visibili >= 3 ? tIa : 'da_fare', dettaglio: ia?.tappe.find(t => t.stato === 'in_corso')?.dettaglio },
    { passo: 'conf', etichetta: 'VM ↔ IA', stato: visibili >= 3 ? tConf : 'da_fare', dettaglio: confronto ? `${confronto.nDiff} differenze` : undefined },
    { passo: 'nota', etichetta: 'Nota ordine', stato: visibili >= 3 ? tNota : 'da_fare', dettaglio: nota ? (nota.n_ordini === 0 ? 'ordini non arrivati' : `${nota.problemi} da controllare`) : undefined },
  ];

  return (
    <div>
      <PageHeader title="Ordini produzione" description="Analisi in diretta: cosa legge la VM, cosa legge la IA e come si confrontano con la nota ordine" />
      <Errore messaggio={errore} />
      <OrdiniNav />

      {/* ── Caricamento ── */}
      <div
        className={`card mb-6 !p-0 transition-colors ${trascina ? 'border-2 border-dashed border-accent bg-accent-soft' : ''}`}
        onDragOver={e => { if (puoCaricare && Array.from(e.dataTransfer.types).includes('Files')) { e.preventDefault(); setTrascina(true); } }}
        onDragLeave={() => setTrascina(false)}
        onDrop={e => { e.preventDefault(); setTrascina(false); if (puoCaricare && !occupato) void caricaFile(Array.from(e.dataTransfer.files)); }}
      >
        <div className="flex flex-wrap items-center gap-4 px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink-900">{occupato ? 'Carico e leggo la scheda…' : 'Trascina qui una scheda Excel (.xls / .xlsx) oppure scegli un file'}</p>
            <p className="mt-0.5 text-xs text-muted">La scheda viene salvata come in «Commesse». Se è già stata caricata si riapre quella (con «rimanda alla IA» si rifà l&apos;analisi IA).</p>
          </div>
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={riprova} onChange={e => setRiprova(e.target.checked)} /> Se già caricata, rimanda alla IA
          </label>
          {recenti.length > 0 && (
            <select className="input !w-64" value="" aria-label="Apri una scheda già caricata" onChange={e => { const id = Number(e.target.value); if (id) void apri(id, null); }}>
              <option value="">Apri una scheda già caricata…</option>
              {recenti.map(s => <option key={s.file_id} value={s.file_id}>{s.commessa ?? '—'} · {s.modello ?? ''} · {s.filename}</option>)}
            </select>
          )}
          {puoCaricare ? (
            <>
              <input ref={file} type="file" accept=".xls,.xlsx" className="hidden" onChange={e => void caricaFile(Array.from(e.target.files ?? []))} />
              <button className="btn-primary" disabled={occupato} onClick={() => file.current?.click()}>{occupato ? 'Carico…' : 'Carica scheda Excel'}</button>
            </>
          ) : <span className="text-xs text-muted">Non hai il permesso di caricare: puoi aprire schede già caricate.</span>}
        </div>
      </div>

      {/* ── Percorso a sei passi ── */}
      <div className="card mb-6 overflow-x-auto">
        <TappeIa tappe={tappe} />
      </div>

      {!det && !occupato && (
        <div className="card text-center text-sm text-muted">Carica una scheda per vedere l&apos;analisi passo per passo.</div>
      )}

      <div className="space-y-6">
        {/* 1. File */}
        {(det || occupato) && (
          <Pannello n={1} titolo="File ricevuto" stato={tFile} badge={carico?.duplicato ? 'Già caricato' : undefined}>
            {carico ? (
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
                <div><dt className="text-xs text-muted">Nome</dt><dd className="break-all font-medium">{carico.filename}</dd></div>
                <div><dt className="text-xs text-muted">Dimensione</dt><dd className="font-medium">{kb(carico.size)}</dd></div>
                <div><dt className="text-xs text-muted">Tempo di caricamento e lettura (passi 1-3)</dt><dd className="font-medium tabular-nums">{carico.ms} ms</dd></div>
                <div><dt className="text-xs text-muted">Esito</dt><dd className="font-medium">
                  {carico.duplicato ? (carico.riprova === 'accodata' ? 'Già presente: rimandata alla IA' : 'Già presente: si riapre quella salvata') : carico.sostituisce > 0 ? `Nuova versione (sostituisce ${carico.sostituisce})` : 'Nuova scheda salvata'}
                </dd></div>
              </dl>
            ) : det ? <p className="text-sm text-muted">Scheda già salvata: {det.file.filename} (caricata il {fmtData(det.file.caricato_at)} da {det.file.caricato_da}).</p> : null}
          </Pannello>
        )}

        {/* 2. Lettura */}
        {det && visibili >= 2 && vm && (
          <Pannello n={2} titolo="Lettura dell'Excel" stato={tLett} badge={tLett === 'attenzione' ? 'Da guardare' : 'Letto'}>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
              {([
                ['Commessa', vm.header.commessa], ['Modello', vm.header.tipo_matricola.modello], ['Versione', vm.header.tipo_matricola.versione],
                ['Mercato', vm.header.tipo_matricola.mercato_codice ? `${vm.header.tipo_matricola.mercato_codice}${vm.header.tipo_matricola.mercato_sigla ? ` (${vm.header.tipo_matricola.mercato_sigla})` : ''}` : null],
                ['Paese', vm.header.destinazione.paese], ['Matricola', vm.header.tipo_matricola.matricola], ['Variante', vm.header.variante.codice], ['Telaio', vm.header.telaio],
              ] as [string, string | null][]).map(([l, v]) => (
                <div key={l}><dt className="text-xs text-muted">{l}</dt><dd className="font-medium">{v || <span className="text-stone-300">—</span>}</dd></div>
              ))}
            </dl>
            <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
              <StatusBadge tone={vm.mercato.coerente ? 'success' : 'warning'}>{vm.mercato.coerente ? 'Mercato coerente' : 'Mercato non coerente'}</StatusBadge>
              <span className="text-muted">{vm.mercato.dettaglio}</span>
            </div>
            {vm.anomalie.length > 0 && (
              <ul className="mt-3 space-y-1 text-sm">
                {vm.anomalie.map((a, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <StatusBadge tone={a.livello === 'errore' ? 'danger' : a.livello === 'attenzione' ? 'warning' : 'info'}>{a.livello}</StatusBadge>
                    <span>{a.riga ? `Riga ${a.riga}: ` : ''}{a.dettaglio}</span>
                  </li>
                ))}
              </ul>
            )}
          </Pannello>
        )}

        {/* 3. VM */}
        {det && visibili >= 3 && vm && (
          <Pannello n={3} titolo="Analisi della VM (deterministica, senza IA)" stato={tVm} badge={tVm === 'attenzione' ? 'Da guardare' : 'Fatto'}>
            <div className="mb-4 flex flex-wrap gap-3">
              <Numero v={vm.opzioni.length} l="righe con codice" />
              <Numero v={nComponenti} l="componenti riconosciuti" tono="success" />
              <Numero v={nResidui} l="parole non riconosciute" tono={nResidui ? 'warning' : undefined} />
              <Numero v={nIgnoti} l="codici sconosciuti" tono={nIgnoti ? 'warning' : undefined} />
              <div className="flex items-center text-xs text-muted">Motore {vm.motore} · conoscenza v{vm.versione_conoscenza}</div>
            </div>
            <label className="mb-2 flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={soloVm} onChange={e => setSoloVm(e.target.checked)} /> Solo righe con componenti, dubbi o codici sconosciuti ({vmRighe.conInfo.length})</label>
            <div className="max-h-[28rem] overflow-auto rounded-ctl border border-line">
              <table className="w-full text-sm">
                <thead><tr><th className={th}>Riga</th><th className={th}>Codice</th><th className={th}>Descrizione</th><th className={th}>Valore</th><th className={th}>Componenti letti dalla VM</th></tr></thead>
                <tbody>
                  {(soloVm ? vmRighe.conInfo : vmRighe.tutte).map(o => (
                    <tr key={`${o.riga}-${o.codice}`} className="border-t border-line">
                      <td className={`${td} tabular-nums text-muted`}>{o.riga}</td>
                      <td className={`${td} font-bold`}>{o.codice}{!o.codice_noto && <span className="ml-1"><StatusBadge tone="warning">sconosciuto</StatusBadge></span>}</td>
                      <td className={`${td} max-w-xs`}><span className="line-clamp-2" title={o.significato ?? o.descrizione}>{o.descrizione || o.significato || '—'}</span></td>
                      <td className={td}>{o.valore || <span className="text-stone-300">—</span>}</td>
                      <td className={td}>
                        <div className="flex flex-wrap gap-1">
                          {o.unita.flatMap(u => u.componenti).map((c, i) => (
                            <span key={i} className="rounded-full bg-success-soft px-2 py-0.5 text-xs text-success" title={c.frammento}>{c.tipo}: <b>{c.valore}</b></span>
                          ))}
                          {o.unita.flatMap(u => u.residuo).map((r, i) => (
                            <span key={`r${i}`} className="rounded-full bg-warning-soft px-2 py-0.5 text-xs text-warning" title="Parola che la VM non riconosce">? {r.testo}</span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Pannello>
        )}

        {/* 4. IA */}
        {det && visibili >= 3 && (
          <Pannello n={4} titolo="Analisi della IA" stato={tIa}
            badge={iaAttiva === false ? 'IA spenta' : tIa === 'in_corso' && !statoJob ? 'In coda' : undefined}>
            {iaAttiva === false && <p className="text-sm text-muted">L&apos;analisi con IA è spenta (Impostazioni → Elaborazione IA): la scheda è già utilizzabile con la sola VM, quindi i passi «VM ↔ IA» sono saltati.</p>}
            {iaAttiva === null && <p className="text-sm text-muted">Non riesco a leggere lo stato della IA.</p>}
            {iaAttiva === true && (
              <>
                {ia && <div className="overflow-x-auto"><TappeIa tappe={ia.tappe} /></div>}
                {!ia && <p className="text-sm text-muted">In attesa del lavoro IA…</p>}
                {ia?.errore && <p className="mt-3 text-sm text-danger">{ia.errore}</p>}
                {job && job.passi.length > 0 && (
                  <ol className="mt-4 space-y-1 border-l-2 border-line pl-4 text-sm">
                    {job.passi.map((p, i) => (
                      <li key={i} className="flex flex-wrap items-center gap-2">
                        <span className="w-16 text-xs tabular-nums text-muted">{new Date(p.at).toLocaleTimeString('it-IT')}</span>
                        <StatusBadge tone={p.stato === 'ok' ? 'success' : p.stato === 'errore' ? 'danger' : p.stato === 'attenzione' ? 'warning' : p.stato === 'in_corso' ? 'info' : 'neutral'}>{p.passo}</StatusBadge>
                        {p.dettaglio && <span className="text-muted">{p.dettaglio}</span>}
                      </li>
                    ))}
                  </ol>
                )}
                {risIa?.metriche && (
                  <div className="mt-4 flex flex-wrap gap-3">
                    <Numero v={`${risIa.metriche.secondi.toFixed(1)} s`} l="tempo della IA" />
                    <Numero v={risIa.metriche.chiamate} l="chiamate al modello" />
                    <Numero v={risIa.lettura?.length ?? 0} l="righe lette dalla IA" />
                    <div className="flex items-center text-xs text-muted">{risIa.metriche.modello ?? 'modello n/d'} · prompt {risIa.metriche.versione_prompt}</div>
                  </div>
                )}
                {risIa?.avvisi && risIa.avvisi.length > 0 && (
                  <ul className="mt-3 space-y-1 text-sm">
                    {risIa.avvisi.map((a, i) => <li key={i} className="flex gap-2"><StatusBadge tone="warning">{a.codice ?? 'avviso'}</StatusBadge><span>{a.motivo}</span></li>)}
                  </ul>
                )}
                {puoCaricare && statoJob && FINALI.includes(statoJob) && (
                  <div className="mt-4"><button className="btn-secondary" onClick={() => void rimanda()}>Rimanda alla IA</button></div>
                )}
              </>
            )}
          </Pannello>
        )}

        {/* 5. VM ↔ IA */}
        {det && visibili >= 3 && (
          <Pannello n={5} titolo="Confronto VM ↔ IA" stato={tConf} badge={confronto ? (confronto.nDiff ? `${confronto.nDiff} differenze` : 'Uguali') : tConf === 'saltato' ? 'Saltato' : 'In attesa della IA'}>
            {confronto && (
              <>
                <div className="mb-4 flex flex-wrap gap-3">
                  <Numero v={confronto.lista.length - confronto.nDiff} l="codici uguali" tono="success" />
                  <Numero v={confronto.diversi} l="valori o testi diversi" tono={confronto.diversi ? 'warning' : undefined} />
                  <Numero v={confronto.soloVm} l="letti solo dalla VM" tono={confronto.soloVm ? 'warning' : undefined} />
                  <Numero v={confronto.soloIa} l="letti solo dalla IA" tono={confronto.soloIa ? 'warning' : undefined} />
                </div>
                <label className="mb-2 flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={soloDiff} onChange={e => setSoloDiff(e.target.checked)} /> Solo le differenze</label>
                <div className="max-h-[28rem] overflow-auto rounded-ctl border border-line">
                  <table className="w-full text-sm">
                    <thead><tr><th className={th}>Codice</th><th className={th}>Legge la VM</th><th className={th}>Legge la IA</th><th className={th}>Esito</th></tr></thead>
                    <tbody>
                      {confronto.lista.filter(r => !soloDiff || r.diff.length > 0).map(r => (
                        <tr key={r.codice} className={`border-t border-line ${r.diff.some(d => d.peso === 'sigla') ? 'bg-warning-soft/40' : ''}`}>
                          <td className={`${td} font-bold`}>{r.codice}</td>
                          <td className={td}><div className="font-medium">{r.vm.join(' | ') || <span className="text-stone-300">—</span>}</div><div className="max-w-xs truncate text-xs text-muted" title={r.testoVm}>{r.testoVm}</div></td>
                          <td className={td}><div className="font-medium">{r.ia.join(' | ') || <span className="text-stone-300">—</span>}</div><div className="max-w-xs truncate text-xs text-muted" title={r.testoIa}>{r.testoIa}</div></td>
                          <td className={td}>
                            {r.diff.length === 0 ? <StatusBadge tone="success">Uguale</StatusBadge>
                              : r.diff.map((d, i) => <div key={i} className="mb-1"><StatusBadge tone={d.peso === 'sigla' ? 'warning' : 'neutral'}>{d.dettaglio}</StatusBadge></div>)}
                          </td>
                        </tr>
                      ))}
                      {soloDiff && confronto.nDiff === 0 && <tr><td colSpan={4} className="px-3 py-6 text-center text-muted">La VM e la IA leggono la scheda allo stesso modo.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {!confronto && tConf === 'saltato' && <p className="text-sm text-muted">Senza la lettura della IA non c&apos;è niente da confrontare.</p>}
            {!confronto && tConf !== 'saltato' && <p className="text-sm text-muted">Il confronto parte appena la IA finisce di leggere.</p>}
          </Pannello>
        )}

        {/* 6. Nota ordine */}
        {det && visibili >= 3 && (
          <Pannello n={6} titolo="Confronto con la nota ordine" stato={tNota}
            badge={!nota ? 'Carico…' : nota.n_ordini === 0 ? 'Ordini non arrivati' : nota.stato === 'attenzione' ? `${nota.problemi} da controllare` : nota.stato === 'ok' ? 'Coincide' : 'Nessun confronto'}>
            {nota && (
              <>
                <div className="mb-4 flex flex-wrap gap-3">
                  <Numero v={nota.n_ordini} l="articoli nella nota ordine" />
                  {(Object.keys(ETICHETTA_ORIGINE) as Origine[]).map(o => {
                    const n = nota.componenti.reduce((a, c) => a + c.voci.filter(v => v.origine === o).length, 0);
                    return n > 0 ? <Numero key={o} v={n} l={ETICHETTA_ORIGINE[o]} tono={o === 'non coincide' ? 'danger' : o === 'solo nota' ? 'warning' : o === 'scheda+nota' ? 'success' : undefined} /> : null;
                  })}
                </div>
                {nota.n_ordini === 0 && <p className="mb-3 text-sm text-muted">Gli ordini di questa commessa non sono ancora arrivati: si vede solo cosa dice la scheda.</p>}
                {nota.componenti.length === 0 ? (
                  <p className="text-sm text-muted">Nessun componente: servono componenti approvati nel Catalogo e regole assegnate ai componenti (pagina Regole).</p>
                ) : (
                  <div className="max-h-[28rem] overflow-auto rounded-ctl border border-line">
                    <table className="w-full text-sm">
                      <thead><tr><th className={th}>Componente</th><th className={th}>Cosa</th><th className={th}>Scheda (VM)</th><th className={th}>IA</th><th className={th}>Nota ordine</th><th className={th}>Esito</th></tr></thead>
                      <tbody>
                        {nota.componenti.flatMap(c => c.voci.map((v, i) => (
                          <tr key={`${c.componente}-${v.regola}-${i}`} className={`border-t border-line ${v.origine === 'non coincide' ? 'bg-danger-soft/40' : v.origine === 'solo nota' ? 'bg-warning-soft/40' : ''}`}>
                            <td className={`${td} font-medium`}>{i === 0 ? <>{c.componente}<div className="text-xs font-normal text-muted">{c.codici.join(', ')}</div></> : ''}</td>
                            <td className={`${td} text-muted`}>{v.etichetta}</td>
                            <td className={`${td} font-medium`}>{v.scheda.join(' + ') || <span className="text-stone-300">—</span>}</td>
                            <td className={td}>
                              {v.ia && v.ia.length > 0 ? <span title={v.ia.join(' · ')}><StatusBadge tone="warning">legge: {v.ia.join(' + ')}</StatusBadge></span>
                                : statoJob === 'fatto' ? <span className="text-xs text-success">come la VM</span> : <span className="text-stone-300">—</span>}
                            </td>
                            <td className={`${td} font-medium`}>{v.nota.join(' + ') || <span className="text-stone-300">—</span>}</td>
                            <td className={td}><StatusBadge tone={TONO_ORIGINE[v.origine]}>{ETICHETTA_ORIGINE[v.origine]}</StatusBadge></td>
                          </tr>
                        )))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </Pannello>
        )}
      </div>
    </div>
  );
}
