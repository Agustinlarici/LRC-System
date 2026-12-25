// Istruzioni di pagina: una riga sempre visibile, il resto si apre con «Come funziona?».
export function ComeFunziona({ riga, className = '', children }: { riga: string; className?: string; children: React.ReactNode }) {
  return (
    <details className={`text-sm text-muted ${className}`}>
      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        {riga} <span className="whitespace-nowrap font-medium text-accent-ink underline">Come funziona?</span>
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}
