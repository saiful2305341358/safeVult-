import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from 'react';
import { cn } from '../cn.js';

/** Table primitives (UI §6.7): surface-2 header, 52 px rows, hover surface-2. */
export function Table({
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLTableElement> & { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table {...rest} className={cn('w-full border-collapse text-left text-body', className)}>
        {children}
      </table>
    </div>
  );
}

export function Th({ className, ...rest }: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      {...rest}
      className={cn('h-10 bg-surface-2 px-4 text-caption text-text-muted', className)}
    />
  );
}

export function Tr({
  className,
  selected = false,
  ...rest
}: HTMLAttributes<HTMLTableRowElement> & { selected?: boolean }) {
  return (
    <tr
      {...rest}
      className={cn(
        'h-13 border-t border-border hover:bg-surface-2',
        selected && 'bg-primary-soft',
        className,
      )}
    />
  );
}

export function Td({ className, ...rest }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td {...rest} className={cn('px-4 text-body text-text', className)} />;
}
