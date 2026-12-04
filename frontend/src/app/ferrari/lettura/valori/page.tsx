'use client';

import { useAuth } from '@/lib/auth';
import { LetturaValori } from '@/components/ferrari/LetturaValori';

export default function ValoriPage() {
  const { canManage } = useAuth();
  return <LetturaValori puoModificare={canManage('ferrari_schede')} />;
}
