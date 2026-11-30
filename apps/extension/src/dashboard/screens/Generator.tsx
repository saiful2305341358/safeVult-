import { estimateStrength, generatePassword, type GeneratorOptions } from '@securevault/crypto';
import { LIMITS } from '@securevault/shared';
import { Copy, RefreshCw } from 'lucide-react';
import { useCallback, useId, useState } from 'react';
import { Button, Card, Toggle, useToast } from '../../ui/components/index.js';
import { COPIED_TOAST, copySecret } from '../clipboard.js';
import { PageHeader } from '../layouts/AppLayout.js';

type ClassKey = 'upper' | 'lower' | 'digits' | 'symbols';
const CLASSES: { key: ClassKey; label: string }[] = [
  { key: 'upper', label: 'Uppercase' },
  { key: 'lower', label: 'Lowercase' },
  { key: 'digits', label: 'Digits' },
  { key: 'symbols', label: 'Symbols' },
];

export const clampLength = (n: number): number =>
  Math.min(
    LIMITS.generatorMaxLength,
    Math.max(
      LIMITS.generatorMinLength,
      Math.round(Number.isFinite(n) ? n : LIMITS.generatorDefaultLength),
    ),
  );

/**
 * D16 generator (AppFlow §5): generated locally with `generatePassword()` — no secrets involved,
 * no background message. `onUse` adds [Use this password] (modal from D13/D15).
 */
export function GeneratorPanel({ onUse }: { onUse?: (pw: string) => void }) {
  const toast = useToast();
  const lengthId = useId();
  const [opts, setOpts] = useState<GeneratorOptions>({
    length: LIMITS.generatorDefaultLength,
    upper: true,
    lower: true,
    digits: true,
    symbols: true,
  });
  const [pw, setPw] = useState(() => generatePassword(opts));
  const update = useCallback((next: GeneratorOptions) => {
    setOpts(next);
    setPw(generatePassword(next));
  }, []);
  const enabledCount = CLASSES.filter((c) => opts[c.key]).length;
  const strength = estimateStrength(pw);

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-md border border-border bg-surface-2 p-4">
        <p
          aria-label="Generated password"
          aria-live="polite"
          className="font-mono text-mono-lg break-all text-text"
        >
          {pw}
        </p>
        <p className="mt-2 text-caption text-text-muted">Strength: {strength.label}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          iconLeft={<RefreshCw aria-hidden="true" className="size-4" strokeWidth={1.75} />}
          onClick={() => {
            setPw(generatePassword(opts));
          }}
        >
          Regenerate
        </Button>
        <Button
          variant="secondary"
          iconLeft={<Copy aria-hidden="true" className="size-4" strokeWidth={1.75} />}
          onClick={() => {
            void copySecret(pw).then(() => {
              toast.show({ message: COPIED_TOAST.password });
            });
          }}
        >
          Copy
        </Button>
        {onUse !== undefined && (
          <Button
            onClick={() => {
              onUse(pw);
            }}
          >
            Use this password
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={lengthId} className="text-body font-semibold text-text">
          Length
        </label>
        <div className="flex items-center gap-3">
          <input
            id={lengthId}
            type="range"
            min={LIMITS.generatorMinLength}
            max={LIMITS.generatorMaxLength}
            value={opts.length}
            onChange={(e) => {
              update({ ...opts, length: clampLength(Number(e.target.value)) });
            }}
            className="flex-1 accent-primary"
          />
          <input
            type="number"
            aria-label="Length (number)"
            min={LIMITS.generatorMinLength}
            max={LIMITS.generatorMaxLength}
            value={opts.length}
            onChange={(e) => {
              update({ ...opts, length: clampLength(Number(e.target.value)) });
            }}
            className="h-10 w-20 rounded-sm border border-border-strong bg-bg px-3 text-body text-text tabular-nums focus:border-primary"
          />
        </div>
      </div>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-body font-semibold text-text">Characters</legend>
        {CLASSES.map((c) => (
          <Toggle
            key={c.key}
            label={c.label}
            checked={opts[c.key]}
            // The last enabled class can't be turned off (AppFlow D16).
            disabled={opts[c.key] && enabledCount === 1}
            onChange={(on) => {
              update({ ...opts, [c.key]: on });
            }}
          />
        ))}
      </fieldset>
    </div>
  );
}

/** D16 Password generator page. */
export function Generator() {
  return (
    <>
      <PageHeader title="Password generator" />
      <Card className="max-w-xl">
        <GeneratorPanel />
      </Card>
    </>
  );
}
