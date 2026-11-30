import { ShieldCheck } from 'lucide-react';
import { cn } from '../cn.js';

/** ShieldCheck in accent + wordmark (UI §5). `responsive`: wordmark visually hidden < 900 px. */
export function BrandMark({
  compact = false,
  responsive = false,
}: {
  compact?: boolean;
  responsive?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-2">
      <ShieldCheck aria-hidden="true" strokeWidth={1.75} className="size-6 text-accent" />
      <span
        className={cn(
          'text-h3 font-[650] text-text',
          (compact && 'sr-only') || (responsive && 'max-[899px]:sr-only'),
        )}
      >
        SecureVault
      </span>
    </span>
  );
}
