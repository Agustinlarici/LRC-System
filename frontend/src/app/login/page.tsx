'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';

const BACKEND = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : (process.env.INTERNAL_API_URL ?? 'http://backend:3001');

export default function LoginPage() {
  const router = useRouter();
  const { refresh } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error,    setError]    = useState('');
  const [loading,  setLoading]  = useState(false);

  async function doLogin(u: string, p: string) {
    setError('');
    setLoading(true);
    try {
      const res = await fetch(`${BACKEND}/api/auth/login`, {
        method:      'POST',
        headers:     { 'Content-Type': 'application/json' },
        credentials: 'include',
        body:        JSON.stringify({ username: u, password: p }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.message ?? 'Credenziali non valide');
        return;
      }
      await refresh();
      const redirectTo = sessionStorage.getItem('redirect_after_login') ?? '/';
      sessionStorage.removeItem('redirect_after_login');
      router.push(redirectTo);
    } catch {
      setError('Errore di connessione al server');
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await doLogin(username, password);
  }

  function loginAsGuest() {
    doLogin('guest', 'guest');
  }

  return (
    <div className="min-h-screen bg-ink-950 flex items-center justify-center p-4">
      <div className="w-full max-w-sm">

        <div className="card !p-8 shadow-float">
          {/* Logo */}
          <div className="flex justify-center mb-8">
            <img src="/logo.png" alt="STR" className="h-12 object-contain" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="username" className="label">Username</label>
              <input
                id="username"
                type="text"
                value={username}
                onChange={e => setUsername(e.target.value)}
                required
                autoFocus
                autoComplete="username"
                className="input"
              />
            </div>
            <div>
              <label htmlFor="password" className="label">Password</label>
              <input
                id="password"
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                autoComplete="current-password"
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
              {loading ? 'Accesso in corso…' : 'Accedi'}
            </button>
          </form>

          {/* Guest button — will be removed in a future phase */}
          <div className="mt-4 pt-4 border-t border-line">
            <button
              onClick={loginAsGuest}
              disabled={loading}
              className="btn-secondary w-full"
            >
              Accedi senza credenziali
            </button>
          </div>

          <div className="mt-3 text-center">
            <Link href="/device-pair" className="text-xs text-muted hover:text-ink-900 hover:underline">
              Associa questo dispositivo
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
