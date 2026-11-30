import { cn } from '../cn.js';

/** surface-2 block with a 1.2 s pulse; static under reduced motion (UI §6.13). */
export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('block animate-pulse rounded-sm bg-surface-2', className)}
    />
  );
}

/** Loading list: `rows` skeleton rows inside an `aria-busy` region. */
export function SkeletonRows({
  rows,
  label,
  rowClassName,
}: {
  rows: number;
  label: string;
  rowClassName?: string;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="flex flex-col gap-2">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={cn('h-10 w-full', rowClassName)} />
      ))}
    </div>
  );
}
