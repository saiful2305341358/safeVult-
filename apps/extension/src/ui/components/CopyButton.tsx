import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../cn.js';

export interface CopyButtonProps {
  /** Returns the text to copy (may fetch it, e.g. a revealed password). */
  getText: () => string | Promise<string>;
  label: string;
  onCopied?: () => void;
  className?: string;
}

/** Icon button that writes to the clipboard; shows a check briefly. */
export function CopyButton({ getText, label, onCopied, className }: CopyButtonProps) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => {
        void (async () => {
          await navigator.clipboard.writeText(await getText());
          setDone(true);
          onCopied?.();
          setTimeout(() => {
            setDone(false);
          }, 1500);
        })();
      }}
      className={cn(
        'flex size-8 items-center justify-center rounded-sm text-text-muted hover:bg-surface-2 hover:text-text',
        className,
      )}
    >
      {done ? (
        <Check aria-hidden="true" className="size-4 text-success" strokeWidth={1.75} />
      ) : (
        <Copy aria-hidden="true" className="size-4" strokeWidth={1.75} />
      )}
    </button>
  );
}
