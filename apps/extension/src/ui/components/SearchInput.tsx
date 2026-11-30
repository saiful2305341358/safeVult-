import { Search, X } from 'lucide-react';
import { cn } from '../cn.js';

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Accessible label (the field has no visible label). */
  label: string;
  placeholder?: string;
  className?: string;
}

/** Leading search icon, clear (×) button when non-empty (UI §6.2). */
export function SearchInput({ value, onChange, label, placeholder, className }: SearchInputProps) {
  return (
    <div className={cn('relative', className)}>
      <Search
        aria-hidden="true"
        strokeWidth={1.75}
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-subtle"
      />
      <input
        type="search"
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        className="h-10 w-full rounded-sm border border-border-strong bg-bg pr-10 pl-9 text-body text-text hover:border-text-subtle focus:border-primary [&::-webkit-search-cancel-button]:appearance-none"
      />
      {value !== '' && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onChange('');
          }}
          className="absolute top-1/2 right-1 flex size-8 -translate-y-1/2 items-center justify-center rounded-sm text-text-muted hover:bg-surface-2 hover:text-text"
        >
          <X aria-hidden="true" className="size-4" strokeWidth={1.75} />
        </button>
      )}
    </div>
  );
}
