import { cn } from '../cn.js';

/** 16 px spinner (UI §6.1 loading). Decorative: the busy state is announced by `aria-busy`. */
export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-block size-4 animate-spin rounded-full border-2 border-current border-r-transparent',
        className,
      )}
    />
  );
}
