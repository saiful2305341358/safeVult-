import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** 48 px icon, h3 title, one sentence, optional action (UI §6.12). Copy comes from AppFlow. */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <Icon aria-hidden="true" strokeWidth={1.75} className="size-12 text-text-subtle" />
      <h3 className="text-h3 text-text">{title}</h3>
      {description !== undefined && (
        <p className="max-w-md text-body text-text-muted">{description}</p>
      )}
      {action}
    </div>
  );
}
