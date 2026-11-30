import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../cn.js';

export interface TabItem<T extends string> {
  id: T;
  label: ReactNode;
}

export interface TabsProps<T extends string> {
  label: string;
  tabs: readonly TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  /** Rendered in the active tabpanel. */
  children: ReactNode;
  className?: string;
}

/** Underline tabs (UI §6.8): ←/→, Home/End move focus + selection; roving tabindex. */
export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  children,
  className,
}: TabsProps<T>) {
  const base = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const idx = Math.max(
    0,
    tabs.findIndex((t) => t.id === value),
  );
  const go = (i: number): void => {
    const t = tabs[i];
    if (t === undefined) return;
    onChange(t.id);
    refs.current[i]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    const map: Record<string, number> = {
      ArrowRight: (idx + 1) % tabs.length,
      ArrowLeft: (idx - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    const next = map[e.key];
    if (next === undefined) return;
    e.preventDefault();
    go(next);
  };
  return (
    <div className={className}>
      <div
        role="tablist"
        aria-label={label}
        className="flex h-10 gap-4 border-b border-border"
        onKeyDown={onKeyDown}
      >
        {tabs.map((t, i) => {
          const selected = i === idx;
          return (
            <button
              key={t.id}
              ref={(el) => {
                refs.current[i] = el;
              }}
              id={`${base}-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${base}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => {
                onChange(t.id);
              }}
              className={cn(
                '-mb-px h-10 border-b-2 px-1 text-body font-semibold transition-colors duration-120',
                selected
                  ? 'border-primary text-text'
                  : 'border-transparent text-text-muted hover:text-text',
              )}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`${base}-panel`}
        aria-labelledby={`${base}-tab-${value}`}
        tabIndex={0}
      >
        {children}
      </div>
    </div>
  );
}
