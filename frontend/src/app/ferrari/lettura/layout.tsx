import { PageHeader } from '@/components/ui/PageHeader';
import { VistaToggle } from '@/components/ferrari/Comuni';

// Intestazione e pastiglie uguali a quelle delle altre pagine di «Programma produzione (schede)»: Regole, Valori e Controllo ordine
// sono tre pagine, non un secondo menu dentro la pagina.
export default function LetturaLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <PageHeader title="Programma produzione (schede)" description="La scheda e la descrizione dell'ordine, lette con le stesse regole." />
      <VistaToggle />
      {children}
    </div>
  );
}
