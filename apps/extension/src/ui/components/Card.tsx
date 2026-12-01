import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../cn.js';

export interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  /** popup: surface, 16 px · dashboard: surface-raised + border, 24 px (UI §6.5). */
  surface?: 'popup' | 'dashboard';
  title?: ReactNode;
  children?: ReactNode;
}

export function Card({ surface = 'dashboard', title, className, children, ...rest }: CardProps) {
  return (
    <div
      {...rest}
      className={cn(
        'rounded-md text-text',
        surface === 'popup'
          ? 'bg-surface p-4'
          : 'border border-border bg-surface-raised p-6 shadow-sm',
        className,
      )}
    >
      {title !== undefined && <h2 className="mb-3 text-h3 text-text">{title}</h2>}
      {children}
    </div>
  );
}
