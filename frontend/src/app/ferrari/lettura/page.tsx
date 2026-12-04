'use client';

import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import { LetturaRegole } from '@/components/ferrari/LetturaRegole';

export default function RegolePage() {
  const { canManage } = useAuth();
  return (
    <>
      <LetturaRegole puoModificare={canManage('ferrari_schede')} />
      <p className="mt-4 text-xs text-muted">
        Serve più di una condizione, un&apos;eccezione o «oppure»? <Link href="/ferrari/regole" className="font-semibold text-accent-ink hover:underline">Regole avanzate</Link>.
      </p>
    </>
  );
}
