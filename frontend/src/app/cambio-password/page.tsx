'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

export default function CambioPasswordPage() {
  const router = useRouter();
  const { user, refresh, logout } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword,     setNewPassword]     = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error,   setError]   = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (newPassword.length < 6) {
      setError('La nuova password deve avere almeno 6 caratteri');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Le password non coincidono');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${BACKEND}/api/auth/change-password`, {
        method:      'POST',
        headers:     { 'Content-Type': 'application/json' },
        credentials: 'include',
        body:        JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.message ?? 'Errore nel cambio password');
        return;
      }
      await refresh();
      router.push('/');
    } catch {
      setError('Errore di connessione al server');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-ink-950 flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="card !p-8 shadow-float">
          <div className="flex justify-center mb-6">
            <img src="/logo.png" alt="STR" className="h-12 object-contain" />
          </div>

          <h1 className="text-lg font-semibold text-ink-900 mb-1 text-center">Cambio password richiesto</h1>
          <p className="text-sm text-muted mb-6 text-center">
            {user ? `Ciao ${user.display_name}, ` : ''}per motivi di sicurezza devi impostare una nuova password prima di continuare.
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="password-attuale" className="label">Password attuale</label>
              <input
                id="password-attuale"
                type="password"
                value={currentPassword}
                onChange={e => setCurrentPassword(e.target.value)}
                required
                autoFocus
                autoComplete="current-password"
                className="input"
              />
            </div>
            <div>
              <label htmlFor="password-nuova" className="label">Nuova password</label>
              <input
                id="password-nuova"
                type="password"
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                required
                autoComplete="new-password"
                placeholder="min. 6 caratteri"
                className="input"
              />
            </div>
            <div>
              <label htmlFor="password-conferma" className="label">Conferma nuova password</label>
              <input
                id="password-conferma"
                type="password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                required
                autoComplete="new-password"
                className="input"
              />
            </div>

            {error && (
              <p role="alert" className="text-sm text-danger bg-danger-soft rounded-ctl px-3 py-2">{error}</p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="btn-primary w-full"
            >
              {loading ? 'Salvataggio…' : 'Imposta nuova password'}
            </button>
          </form>

          <div className="mt-4 pt-4 border-t border-line text-center">
            <button
              onClick={() => logout().then(() => router.push('/login'))}
              className="text-xs text-muted hover:text-ink-900 hover:underline"
            >
              Esci
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
