import { ShieldCheck } from 'lucide-react';

/** ShieldCheck in accent + wordmark (UI §5). */
export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <ShieldCheck aria-hidden="true" strokeWidth={1.75} className="size-6 text-accent" />
      {compact ? (
        <span className="sr-only">SecureVault</span>
      ) : (
        <span className="text-h3 font-[650] text-text">SecureVault</span>
      )}
    </span>
  );
}
