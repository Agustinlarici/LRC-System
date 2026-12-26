import { Metadata } from 'next';
import { PageHeader } from '@/components/ui/PageHeader';
import { QualitaMenu } from './QualitaMenu';
import { FullscreenButton } from './FullscreenButton';

export const metadata: Metadata = { title: 'Qualità' };

export default function QualitaPage() {
  return (
    <div>
      <PageHeader title="Qualità" description="Segnalazioni su commesse e componenti" actions={<FullscreenButton href="/qualita/tablet" />} />
      <QualitaMenu />
    </div>
  );
}
