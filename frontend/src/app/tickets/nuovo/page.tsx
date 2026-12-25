'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '@/components/ui/PageHeader';
import { ErrorState } from '@/components/ui/ErrorState';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { PRIORITY_LABELS } from '../shared';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

type Category   = { category: string; subcategory: string | null };
type Department = { id: number; name: string };
type PriorityRule = { category: string; blocca_lavoro: boolean; priority: string };

export default function NuovoTicketPage() {
  const router = useRouter();
  const { user } = useAuth();

  const [categories,    setCategories]    = useState<Category[]>([]);
  const [departments,   setDepartments]   = useState<Department[]>([]);
  const [priorityRules, setPriorityRules] = useState<PriorityRule[]>([]);

  const [callerName,    setCallerName]    = useState('');
  const [callerEmail,   setCallerEmail]   = useState('');
  const [callerPhone,   setCallerPhone]   = useState('');
  const [departmentId,  setDepartmentId]  = useState('');
  const [title,         setTitle]         = useState('');
  const [description,   setDescription]  = useState('');
  const [category,      setCategory]      = useState('');
  const [subcategory,   setSubcategory]   = useState('');
  const [bloccaLavoro,  setBloccaLavoro]  = useState(false);
  const [attachment,    setAttachment]    = useState<File | null>(null);

  const [suggestedPriority, setSuggestedPriority] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [loadError, setLoadError] = useState(false);

  const loadOptions = useCallback(() => {
    setLoadError(false);
    const get = (path: string) => fetch(`${BACKEND}${path}`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error('load failed')));
    Promise.all([
      get('/api/tickets/categories').then(setCategories),
      get('/api/tickets/departments').then(setDepartments),
      get('/api/tickets/priority-rules').then(setPriorityRules),
    ]).catch(() => setLoadError(true));
  }, []);

  useEffect(() => { loadOptions(); }, [loadOptions]);

  // Precompila i dati del richiedente se loggato con un account personale (non "Ospite")
  useEffect(() => {
    if (!user || user.role === 'guest') return;
    setCallerName(user.display_name);
    setCallerEmail(user.email ?? '');
    setCallerPhone(user.phone ?? '');
    setDepartmentId(user.department_id?.toString() ?? '');
  }, [user]);

  // Derive unique top-level categories
  const topCategories = [...new Set(categories.map(c => c.category))];
  const subcategories = categories
    .filter(c => c.category === category && c.subcategory !== null)
    .map(c => c.subcategory as string);

  // Update suggested priority whenever category or blocca_lavoro changes
  useEffect(() => {
    if (!category) { setSuggestedPriority(''); return; }
    const rule = priorityRules.find(r => r.category === category && r.blocca_lavoro === bloccaLavoro);
    setSuggestedPriority(rule?.priority ?? 'media');
  }, [category, bloccaLavoro, priorityRules]);

  // Reset subcategory when category changes
  useEffect(() => { setSubcategory(''); }, [category]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const form = new FormData();
      form.append('caller_name',  callerName);
      if (callerEmail)   form.append('caller_email',  callerEmail);
      if (callerPhone)   form.append('caller_phone',  callerPhone);
      if (departmentId)  form.append('department_id', departmentId);
      form.append('title',         title);
      form.append('description',   description);
      if (category)      form.append('category',      category);
      if (subcategory)   form.append('subcategory',   subcategory);
      form.append('blocca_lavoro', String(bloccaLavoro));
      if (attachment)    form.append('attachment',    attachment);

      const res = await fetch(`${BACKEND}/api/tickets`, {
        method: 'POST',
        body:   form,
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.message ?? data.error ?? 'Errore durante l\'invio');
        return;
      }

      const data = await res.json();
      const ticketNum = data.ticket_number.replace(/^#/, '');
      router.push(`/tickets/stato/${ticketNum}`);
    } catch {
      setError('Errore di connessione al server');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-2xl mx-auto">
      <PageHeader
        title="Apri un ticket"
        description="Compila il modulo per segnalare un problema o richiedere assistenza IT"
        back={{ label: 'Ticket IT', href: '/tickets' }}
      />

      {loadError && (
        <div className="card mb-6">
          <ErrorState title="Elenchi non disponibili" hint="Reparti e categorie non sono stati caricati." onRetry={loadOptions} />
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Caller info */}
        <div className="card space-y-4">
          <h2 className="font-semibold text-ink-900">I tuoi dati</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="nome" className="label">Nome e cognome <span className="text-danger">*</span></label>
              <input
                id="nome"
                type="text"
                value={callerName}
                onChange={e => setCallerName(e.target.value)}
                required
                placeholder="Mario Rossi"
                className="input"
              />
            </div>
            <div>
              <label htmlFor="reparto" className="label">Reparto</label>
              <select
                id="reparto"
                value={departmentId}
                onChange={e => setDepartmentId(e.target.value)}
                className="input"
              >
                <option value="">— Seleziona —</option>
                {departments.map(d => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="email" className="label">Email</label>
              <input
                id="email"
                type="email"
                value={callerEmail}
                onChange={e => setCallerEmail(e.target.value)}
                placeholder="mario@str-automotive.com"
                className="input"
              />
            </div>
            <div>
              <label htmlFor="telefono" className="label">Telefono</label>
              <input
                id="telefono"
                type="tel"
                value={callerPhone}
                onChange={e => setCallerPhone(e.target.value)}
                placeholder="interno 123"
                className="input"
              />
            </div>
          </div>
        </div>

        {/* Problem */}
        <div className="card space-y-4">
          <h2 className="font-semibold text-ink-900">Descrizione del problema</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="categoria" className="label">Categoria</label>
              <select
                id="categoria"
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="input"
              >
                <option value="">— Seleziona —</option>
                {topCategories.map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>
            {subcategories.length > 0 && (
              <div>
                <label htmlFor="sottocategoria" className="label">Sottocategoria</label>
                <select
                  id="sottocategoria"
                  value={subcategory}
                  onChange={e => setSubcategory(e.target.value)}
                  className="input"
                >
                  <option value="">— Seleziona —</option>
                  {subcategories.map(sub => (
                    <option key={sub} value={sub}>{sub}</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Blocca lavoro */}
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={bloccaLavoro}
              onChange={e => setBloccaLavoro(e.target.checked)}
              className="w-4 h-4 rounded accent-ink-800"
            />
            <span className="text-sm text-ink-900">
              <span className="font-medium text-danger">Il problema blocca il lavoro</span>
              <span className="text-muted"> — non riesco a lavorare a causa di questo problema</span>
            </span>
          </label>

          {suggestedPriority && (
            <div>
              <StatusBadge tone={suggestedPriority === 'critica' ? 'danger' : suggestedPriority === 'alta' ? 'warning' : suggestedPriority === 'media' ? 'info' : 'neutral'}>
                Priorità suggerita: {PRIORITY_LABELS[suggestedPriority]}
              </StatusBadge>
            </div>
          )}

          <div>
            <label htmlFor="oggetto" className="label">Oggetto <span className="text-danger">*</span></label>
            <input
              id="oggetto"
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              required
              minLength={3}
              placeholder="Es. PC non si accende, stampante offline…"
              className="input"
            />
          </div>

          <div>
            <label htmlFor="descrizione" className="label">Descrizione <span className="text-danger">*</span></label>
            <textarea
              id="descrizione"
              value={description}
              onChange={e => setDescription(e.target.value)}
              required
              minLength={10}
              rows={5}
              placeholder="Descrivi il problema in dettaglio: cosa stavi facendo, cosa è successo, eventuali messaggi di errore…"
              className="input resize-none"
            />
          </div>

          <div>
            <label htmlFor="allegato" className="label">Screenshot / Allegato</label>
            <input
              id="allegato"
              type="file"
              accept="image/*,.pdf"
              onChange={e => setAttachment(e.target.files?.[0] ?? null)}
              className="w-full text-sm text-muted file:mr-4 file:py-2 file:px-4 file:rounded-ctl file:border file:border-solid file:border-line file:bg-white file:text-sm file:font-medium file:text-ink-800 hover:file:bg-stone-50"
            />
            <p className="text-xs text-muted mt-1">Max 10 MB — immagini o PDF</p>
          </div>
        </div>

        {error && (
          <p className="text-sm text-danger bg-danger-soft rounded-ctl px-4 py-3" role="alert">{error}</p>
        )}

        <div className="flex items-center gap-4">
          <button type="submit" disabled={submitting} className="btn-primary">
            {submitting ? 'Invio in corso…' : 'Invia ticket'}
          </button>
          <Link href="/tickets" className="btn-secondary">Annulla</Link>
        </div>
      </form>
    </div>
  );
}
