'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { inviaFile, type DettaglioFile } from '@/lib/ferrari';
import { iaApi, leggiRiprova, type DettaglioJob, type SchedaIa, type StatoTappa, type Tappa } from '@/lib/ferrari-ia';
import { ETICHETTA_ORIGINE, regoleApi, type ComponentiCommessa, type Origine } from '@/lib/ordini-regole';
import { Errore } from '@/components/ferrari/Comuni';
import { IconaAvviso, IconaChiudi, IconaOk, IconaRotella } from '@/components/ferrari/Icone';
import { TappeIa } from '@/components/ferrari/TappeIa';
import { OrdiniNav } from '@/components/ordini-produzione/Nav';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge, type Tone } from '@/components/ui/StatusBadge';

// «Ordini produzione» → Analisi in diretta: si carica una scheda e si vede tutto, un passo dopo l'altro:
// Excel → VM → IA → VM ↔ IA → nota ordine. Nessuna rotta nuova: stesso caricamento di «Commesse» (la scheda viene salvata),
// stato della IA ogni 2 secondi finche' il lavoro non finisce. I passi Excel e VM avvengono nella stessa richiesta di caricamento.

interface Esito { id: number; errore?: string; stato?: string; motivo?: string; filename: string }

const TONO_ORIGINE: Record<Origine, Tone> = { 'scheda+nota': 'success', 'piu info scheda': 'brand', 'solo scheda': 'neutral', 'manca in nota': 'warning', 'solo nota': 'warning', 'non coincide': 'danger', default: 'info' };
const FINALI = ['fatto', 'errore', 'annullato'];
const VUOTO = <span className="text-stone-300">—</span>;

/** Stessa idea di `collapse` del backend: maiuscole, senza accenti, spazi singoli. Serve solo a mettere sulla stessa riga lo stesso codice. */
const chiave = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/\s+/g, ' ').trim();

function Segno({ stato }: { stato: StatoTappa }) {
  if (stato === 'fatto') return <span className="text-success" role="img" aria-label="Fatto"><IconaOk /></span>;
  if (stato === 'in_corso') return <span className="text-accent" role="img" aria-label="In corso"><IconaRotella /></span>;
  if (stato === 'attenzione') return <span className="text-warning" role="img" aria-label="Da guardare"><IconaAvviso /></span>;
  if (stato === 'errore') return <span className="text-danger" role="img" aria-label="Errore"><IconaChiudi /></span>;
  return <span className="text-xs text-stone-400">—</span>;
}

function Passo({ n, titolo, stato, nota, children }: { n: number; titolo: string; stato: StatoTappa; nota?: string; children?: React.ReactNode }) {
  return (
    <section className="card animate-pageIn" aria-label={titolo}>
      <header className="flex items-center gap-3">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink-800 text-sm font-bold text-white">{n}</span>
        <h2 className="text-base font-semibold text-ink-900">{titolo}</h2>
        <Segno stato={stato} />
        {nota && <span className="text-sm text-muted">{nota}</span>}
      </header>
      {children && <div className="mt-3 max-h-[26rem] overflow-auto rounded-ctl border border-line">{children}</div>}
    </section>
  );
}

const th = 'sticky top-0 z-10 bg-stone-50 px-3 py-2 text-left text-xs font-semibold text-muted';
const td = 'px-3 py-1.5 align-top';

/** Il risultato finale: cosa va controllato in questa commessa. */
function Risultato({ nota }: { nota: ComponentiCommessa }) {
  const righe = nota.componenti.flatMap(c => c.voci.map(v => ({ c, v })));
  const problemi = righe.filter(({ v }) => !v.decisione && (v.origine === 'non coincide' || v.origine === 'solo nota' || v.origine === 'manca in nota'));
  const ia = righe.filter(({ v }) => !!v.ia?.length);
  const daFare = problemi.length + ia.length > 0;
  const [tono, titolo]: [Tone, string] = daFare ? ['warning', 'Da controllare']
    : nota.n_ordini === 0 ? ['neutral', 'Solo scheda: ordini non ancora arrivati']
    : nota.stato === 'ok' ? ['success', 'OK: scheda e nota ordine coincidono'] : ['neutral', 'Niente da confrontare'];
  return (
    <section className="card animate-pageIn" aria-label="Risultato">
      <header className="flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold text-ink-900">Risultato</h2>
        <StatusBadge tone={tono}>{titolo}</StatusBadge>
      </header>
      {daFare && (
        <ul className="mt-3 space-y-1 text-sm">
          {problemi.map(({ c, v }, i) => (
            <li key={i}><b>{c.componente}</b> · {v.etichetta}: {ETICHETTA_ORIGINE[v.origine]} <span className="text-muted">(scheda: {v.scheda.join(' + ') || '—'} · nota: {v.nota.join(' + ') || '—'})</span></li>
          ))}
          {ia.map(({ c, v }, i) => <li key={`ia${i}`}><b>{c.componente}</b> · {v.etichetta}: VM e IA leggono diverso <span className="text-muted">({v.ia!.join(' · ')})</span></li>)}
        </ul>
      )}
    </section>
  );
}

export default function AnalisiPage() {
  const { canManage } = useAuth();
  const puoCaricare = canManage('ferrari_schede');
  const file = useRef<HTMLInputElement>(null);
  const corsa = useRef(0);
  const [errore, setErrore] = useState<string | null>(null);
  const [occupato, setOccupato] = useState(false);
  const [trascina, setTrascina] = useState(false);
  const [recenti, setRecenti] = useState<SchedaIa[]>([]);
  const [iaAttiva, setIaAttiva] = useState<boolean | null>(null);
  const [fileId, setFileId] = useState<number | null>(null);
  const [det, setDet] = useState<DettaglioFile | null>(null);
  const [visibili, setVisibili] = useState(0);            // Excel e VM avvengono nella richiesta di caricamento: si svelano uno alla volta
  const [ia, setIa] = useState<SchedaIa | null>(null);
  const [job, setJob] = useState<DettaglioJob | null>(null);
  const [nota, setNota] = useState<ComponentiCommessa | null>(null);
  const [aggNota, setAggNota] = useState(0);
  const [riavvio, setRiavvio] = useState(0);

  const caricaRecenti = useCallback(() => { iaApi.schede(50).then(setRecenti).catch(() => {}); }, []);
  useEffect(() => { caricaRecenti(); }, [caricaRecenti]);

  // Un file lasciato fuori dall'area di rilascio non deve farsi aprire dal browser
  useEffect(() => {
    const blocca = (e: DragEvent) => { if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault(); };
    window.addEventListener('dragover', blocca); window.addEventListener('drop', blocca);
    return () => { window.removeEventListener('dragover', blocca); window.removeEventListener('drop', blocca); };
  }, []);

  /** Apre una scheda gia' nel database (appena caricata o scelta dall'elenco): azzera tutto e svela i passi uno alla volta. */
  const apri = useCallback(async (id: number) => {
    const mia = ++corsa.current;
    setErrore(null); setIa(null); setJob(null); setNota(null); setDet(null); setVisibili(0); setFileId(null);
    try {
      const [d, st] = await Promise.all([api.get<DettaglioFile>(`/api/ferrari/files/${id}`), iaApi.stato().catch(() => null)]);
      if (mia !== corsa.current) return;
      setIaAttiva(st ? st.config.attiva : null);
      setDet(d); setFileId(id); setVisibili(1);
      setTimeout(() => { if (mia === corsa.current) setVisibili(2); }, 450);
    } catch (e) { if (mia === corsa.current) setErrore((e as Error).message); }
  }, []);

  async function caricaFile(files: File[]) {
    const f = files.find(x => /\.(xls|xlsx)$/i.test(x.name));
    if (!f) { setErrore('Serve un file Excel (.xls o .xlsx)'); return; }
    setOccupato(true); setErrore(null);
    try {
      const r = await inviaFile<{ risultati: Esito[] }>(`/api/ferrari/files${leggiRiprova() ? '?riprova=1' : ''}`, 'files', [f]);
      const x = r.risultati[0];
      if (!x) throw new Error('Nessuna risposta dal server');
      if (x.errore) throw new Error(`${x.filename}: ${x.errore}`);
      if (x.stato === 'QUARANTENA') throw new Error(`${x.filename}: non è una scheda (${x.motivo ?? 'formato non riconosciuto'})`);
      caricaRecenti();
      await apri(x.id);
    } catch (e) { setErrore((e as Error).message); } finally { setOccupato(false); if (file.current) file.current.value = ''; }
  }

  // Stato del lavoro IA ogni 2 secondi, fino alla fine (o fino a 10 minuti)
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
      if (finale) { if (vivo) setAggNota(x => x + 1); return; }   // a fine lavoro la nota si rilegge: ora sa dove la IA legge in modo diverso
      if (vivo && n < 300) t = setTimeout(() => { void giro(n + 1); }, 2000);
    };
    void giro(0);
    return () => { vivo = false; if (t) clearTimeout(t); };
  }, [fileId, iaAttiva, riavvio]);

  // Nota ordine: componenti della commessa
  const commessa = det?.file.commessa ?? null;
  useEffect(() => {
    if (!commessa || visibili < 2) return;
    let vivo = true;
    regoleApi.componenti([commessa], true).then(r => { if (vivo) setNota(r[0] ?? null); }).catch(e => { if (vivo) setErrore((e as Error).message); });
    return () => { vivo = false; };
  }, [commessa, visibili, aggNota]);

  async function rimanda() {
    if (!fileId) return;
    try { await iaApi.analizza(fileId); setJob(null); setIa(null); setRiavvio(x => x + 1); setErrore(null); } catch (e) { setErrore((e as Error).message); }
  }

  // ── Dati ───────────────────────────────────────────────────────────────────
  const vm = det?.vm?.risultato ?? null;
  const lettIa = job?.risultato?.lettura ?? null;
  const statoJob = ia?.stato ?? job?.job.stato ?? null;

  // VM e IA sulla stessa riga per codice; l'esito viene dal confronto del backend (le righe uguali non hanno discrepanze)
  const confronto = useMemo(() => {
    if (!vm || !job?.risultato?.lettura) return null;
    const diff = new Set(job.risultato.discrepanze.filter(d => d.peso === 'sigla').map(d => chiave(d.codice)));
    const info = new Set(job.risultato.discrepanze.map(d => chiave(d.codice)));
    const righe = new Map<string, { codice: string; vm: string[]; ia: string[] }>();
    const riga = (c: string) => righe.get(chiave(c)) ?? righe.set(chiave(c), { codice: c, vm: [], ia: [] }).get(chiave(c))!;
    for (const o of vm.opzioni) riga(o.codice).vm.push(o.valore || '—');
    for (const o of job.risultato.lettura) riga(o.codice).ia.push(o.valore || '—');
    return [...righe.entries()].map(([k, r]) => ({ ...r, stato: (diff.has(k) ? 'attenzione' : info.has(k) ? 'attenzione' : 'fatto') as StatoTappa }));
  }, [vm, job]);

  const tIa: StatoTappa = iaAttiva === false ? 'saltato' : statoJob === 'fatto' ? 'fatto' : statoJob === 'errore' ? 'errore' : statoJob === 'attesa_ia' ? 'attenzione' : statoJob === 'annullato' ? 'saltato' : iaAttiva === true && fileId ? 'in_corso' : 'da_fare';
  const tConf: StatoTappa = !confronto ? (tIa === 'saltato' ? 'saltato' : 'da_fare') : confronto.some(r => r.stato !== 'fatto') ? 'attenzione' : 'fatto';
  const tNota: StatoTappa = !nota ? 'in_corso' : nota.n_ordini === 0 ? 'saltato' : nota.stato === 'attenzione' ? 'attenzione' : 'fatto';
  const tappe: Tappa[] = [
    { passo: 'excel', etichetta: 'Excel', stato: det ? 'fatto' : occupato ? 'in_corso' : 'da_fare' },
    { passo: 'vm', etichetta: 'VM', stato: det && visibili >= 2 ? 'fatto' : det ? 'in_corso' : 'da_fare' },
    { passo: 'ia', etichetta: 'IA', stato: visibili >= 2 ? tIa : 'da_fare', dettaglio: ia?.tappe.find(t => t.stato === 'in_corso')?.dettaglio },
    { passo: 'conf', etichetta: 'VM ↔ IA', stato: visibili >= 2 ? tConf : 'da_fare' },
    { passo: 'nota', etichetta: 'Nota ordine', stato: visibili >= 2 ? tNota : 'da_fare' },
  ];
  const h = vm?.header;

  return (
    <div>
      <PageHeader title="Analisi in diretta" />
      <Errore messaggio={errore} />
      <OrdiniNav />

      <div
        className={`card mb-4 flex flex-wrap items-center gap-3 transition-colors ${trascina ? '!border-2 !border-dashed !border-accent bg-accent-soft' : ''}`}
        onDragOver={e => { if (puoCaricare && Array.from(e.dataTransfer.types).includes('Files')) { e.preventDefault(); setTrascina(true); } }}
        onDragLeave={() => setTrascina(false)}
        onDrop={e => { e.preventDefault(); setTrascina(false); if (puoCaricare && !occupato) void caricaFile(Array.from(e.dataTransfer.files)); }}
      >
        <p className="min-w-0 flex-1 text-sm text-muted">{occupato ? 'Carico…' : 'Trascina qui un Excel o scegli un file'}</p>
        {recenti.length > 0 && (
          <select className="input !w-56" value="" aria-label="Apri una scheda già caricata" onChange={e => { const id = Number(e.target.value); if (id) void apri(id); }}>
            <option value="">Già caricate…</option>
            {recenti.map(s => <option key={s.file_id} value={s.file_id}>{s.commessa ?? '—'} · {s.modello ?? ''}</option>)}
          </select>
        )}
        {puoCaricare && (
          <>
            <input ref={file} type="file" accept=".xls,.xlsx" className="hidden" onChange={e => void caricaFile(Array.from(e.target.files ?? []))} />
            <button className="btn-primary" disabled={occupato} onClick={() => file.current?.click()}>Carica Excel</button>
          </>
        )}
      </div>

      <div className="card mb-6 overflow-x-auto"><TappeIa tappe={tappe} /></div>

      <div className="space-y-4">
        {/* Risultato: in cima, quando ci sono VM e nota (e la IA ha finito o non c'è) */}
        {det && visibili >= 2 && nota && (iaAttiva !== true || (statoJob && FINALI.includes(statoJob))) && <Risultato nota={nota} />}

        {/* 1. Excel */}
        {det && h && (
          <Passo n={1} titolo="Excel" stato="fatto" nota={[h.commessa && `Commessa ${h.commessa}`, h.tipo_matricola.modello, h.tipo_matricola.mercato_codice, h.destinazione.paese].filter(Boolean).join(' · ')} />
        )}

        {/* 2. VM: tutte le righe */}
        {det && visibili >= 2 && vm && (
          <Passo n={2} titolo="VM" stato="fatto" nota={`${vm.opzioni.length} righe`}>
            <table className="w-full text-sm">
              <thead><tr><th className={th}>Codice</th><th className={th}>Valore</th><th className={th}>Componenti</th></tr></thead>
              <tbody>
                {vm.opzioni.map(o => (
                  <tr key={`${o.riga}-${o.codice}`} className="border-t border-line">
                    <td className={td}><b>{o.codice}</b><div className="max-w-xs truncate text-xs text-muted" title={o.descrizione}>{o.descrizione}</div></td>
                    <td className={td}>{o.valore || VUOTO}</td>
                    <td className={td}>
                      <div className="flex flex-wrap gap-1">
                        {o.unita.flatMap(u => u.componenti).map((c, i) => <span key={i} className="rounded-full bg-stone-100 px-2 py-0.5 text-xs" title={c.frammento}>{c.tipo.toLowerCase()} <b>{c.valore}</b></span>)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Passo>
        )}

        {/* 3. IA: tutte le righe */}
        {det && visibili >= 2 && (
          <Passo n={3} titolo="IA" stato={tIa}
            nota={iaAttiva === false ? 'spenta' : tIa === 'in_corso' ? (ia?.tappe.find(t => t.stato === 'in_corso')?.dettaglio ?? 'in attesa…') : tIa === 'errore' ? (ia?.errore ?? 'errore') : lettIa ? `${lettIa.length} righe` : undefined}>
            {lettIa && (
              <table className="w-full text-sm">
                <thead><tr><th className={th}>Codice</th><th className={th}>Valore</th><th className={th}>Testo</th></tr></thead>
                <tbody>
                  {lettIa.map((o, i) => (
                    <tr key={`${o.riga}-${o.codice}-${i}`} className="border-t border-line">
                      <td className={td}><b>{o.codice}</b></td>
                      <td className={td}>{o.valore || VUOTO}</td>
                      <td className={`${td} max-w-md`}><span className="line-clamp-2 text-muted" title={o.testi.join(' ')}>{o.testi.join(' ')}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {puoCaricare && statoJob && FINALI.includes(statoJob) && <div className="px-4 pb-3"><button className="btn-secondary" onClick={() => void rimanda()}>Rimanda alla IA</button></div>}
          </Passo>
        )}

        {/* 4. VM ↔ IA: tutte le righe */}
        {det && visibili >= 2 && (
          <Passo n={4} titolo="VM ↔ IA" stato={tConf} nota={tConf === 'saltato' ? 'senza IA' : !confronto ? 'in attesa della IA' : `${confronto.filter(r => r.stato !== 'fatto').length} diverse`}>
            {confronto && (
              <table className="w-full text-sm">
                <thead><tr><th className={th}>Codice</th><th className={th}>VM</th><th className={th}>IA</th><th className={th} /></tr></thead>
                <tbody>
                  {confronto.map(r => (
                    <tr key={r.codice} className={`border-t border-line ${r.stato === 'attenzione' ? 'bg-warning-soft/50' : ''}`}>
                      <td className={td}><b>{r.codice}</b></td>
                      <td className={td}>{r.vm.join(' | ') || VUOTO}</td>
                      <td className={td}>{r.ia.join(' | ') || VUOTO}</td>
                      <td className={`${td} w-10`}><Segno stato={r.stato} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Passo>
        )}

        {/* 5. Nota ordine: il testo della nota e quello che ne ha estratto il programma */}
        {det && visibili >= 2 && (
          <Passo n={5} titolo="Nota ordine" stato={tNota} nota={!nota ? undefined : nota.n_ordini === 0 ? 'ordini non arrivati' : `${nota.articoli?.length ?? nota.n_ordini} righe`}>
            {nota && (nota.componenti.length > 0 || (nota.articoli?.length ?? 0) > 0) && (
              <div>
                {nota.componenti.map(c => {
                  const testi = (nota.articoli ?? []).filter(a => c.codici.some(k => k.trim().toUpperCase() === a.codice.trim().toUpperCase()));
                  return (
                    <div key={c.componente} className="border-t border-line first:border-t-0">
                      <div className="bg-stone-50 px-3 py-2 text-sm font-semibold">{c.componente} <span className="font-normal text-muted">{c.codici.join(', ')}</span></div>
                      {testi.map((a, i) => <p key={i} className="border-t border-line px-3 py-1.5 text-sm text-muted"><span className="mr-2 text-xs">{a.codice}</span>{a.testo}</p>)}
                      <table className="w-full text-sm">
                        <thead><tr><th className={th}>Estratto</th><th className={th}>Scheda</th><th className={th}>IA</th><th className={th}>Nota</th><th className={th} /></tr></thead>
                        <tbody>
                          {c.voci.map((v, i) => (
                            <tr key={`${v.regola}-${i}`} className="border-t border-line">
                              <td className={td}>{v.etichetta}</td>
                              <td className={td}>{v.scheda.join(' + ') || VUOTO}</td>
                              <td className={td}>{v.ia?.length ? v.ia.join(' + ') : statoJob === 'fatto' ? <span className="text-muted">=</span> : VUOTO}</td>
                              <td className={`${td} font-medium`}>{v.nota.join(' + ') || VUOTO}</td>
                              <td className={td}><StatusBadge tone={TONO_ORIGINE[v.origine]}>{ETICHETTA_ORIGINE[v.origine]}</StatusBadge></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })}
                {(() => {
                  const usati = new Set(nota.componenti.flatMap(c => c.codici.map(k => k.trim().toUpperCase())));
                  const altri = (nota.articoli ?? []).filter(a => !usati.has(a.codice.trim().toUpperCase()));
                  return altri.length > 0 ? (
                    <div className="border-t border-line">
                      <div className="bg-stone-50 px-3 py-2 text-sm font-semibold text-muted">Altre righe</div>
                      {altri.map((a, i) => <p key={i} className="border-t border-line px-3 py-1.5 text-sm text-muted"><span className="mr-2 text-xs">{a.codice}</span>{a.testo}</p>)}
                    </div>
                  ) : null;
                })()}
              </div>
            )}
          </Passo>
        )}
      </div>
    </div>
  );
}
