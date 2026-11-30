import { MoreHorizontal } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '../cn.js';

export interface RowMenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

/** "⋯" menu button (D12 row actions): ↑/↓ move, Enter selects, Esc/outside click closes. */
export function RowMenu({ label, items }: { label: string; items: readonly RowMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (!open) return;
    refs.current[0]?.focus();
    const onDoc = (e: MouseEvent): void => {
      if (!(e.target instanceof Node) || !button.current?.parentElement?.contains(e.target))
        setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => {
      document.removeEventListener('mousedown', onDoc);
    };
  }, [open]);

  const onKey = (e: KeyboardEvent, i: number): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = items.length;
      refs.current[(i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n]?.focus();
    }
  };

  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          setOpen((o) => !o);
        }}
        className="flex size-8 items-center justify-center rounded-sm text-text-muted hover:bg-surface-2 hover:text-text"
      >
        <MoreHorizontal aria-hidden="true" className="size-4" strokeWidth={1.75} />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          className="absolute top-9 right-0 z-20 min-w-36 rounded-md border border-border bg-surface-raised py-1 shadow-md"
        >
          {items.map((item, i) => (
            <button
              key={item.label}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onKeyDown={(e) => {
                onKey(e, i);
              }}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={cn(
                'flex h-9 w-full items-center px-3 text-left text-body hover:bg-surface-2 focus:bg-surface-2',
                item.danger === true ? 'text-danger' : 'text-text',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
