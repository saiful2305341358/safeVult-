import { estimateStrength } from '@securevault/crypto';
import { cn } from '../cn.js';

const SEGMENT_COLOR = ['bg-danger', 'bg-warning', 'bg-info', 'bg-success'] as const;

/** 4 segments + label (UI §6.3); rules from TRD §9.6. */
export function StrengthMeter({ password, email }: { password: string; email?: string }) {
  const { score, label } = estimateStrength(password, email === undefined ? {} : { email });
  const filled = score + 1;
  return (
    <div className="flex items-center gap-3" aria-live="polite">
      <div className="flex flex-1 gap-1" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            className={cn(
              'h-1 flex-1 rounded-full',
              i < filled ? SEGMENT_COLOR[score] : 'bg-surface-2',
            )}
          />
        ))}
      </div>
      <span className="text-caption text-text-muted">
        <span className="sr-only">Strength: </span>
        {password === '' ? '' : label}
      </span>
    </div>
  );
}
