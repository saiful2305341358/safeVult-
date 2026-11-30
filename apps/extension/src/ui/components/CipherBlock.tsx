import { CopyButton } from './CopyButton.js';

/** Label + monospace box with copy (UI §6.14); wraps anywhere, max 120 px with scroll. */
export function CipherBlock({
  label,
  value,
  onCopied,
}: {
  label: string;
  value: string;
  onCopied?: () => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-caption text-text-muted">{label}</span>
      <div className="relative rounded-sm border border-border bg-surface-2">
        <pre className="max-h-30 overflow-auto p-3 pr-10 font-mono text-mono whitespace-pre-wrap text-text [overflow-wrap:anywhere]">
          {value}
        </pre>
        <CopyButton
          label={`Copy ${label}`}
          getText={() => value}
          onCopied={onCopied}
          className="absolute top-1 right-1"
        />
      </div>
    </div>
  );
}
