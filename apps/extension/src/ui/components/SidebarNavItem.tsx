import type { LucideIcon } from 'lucide-react';
import type { AnchorHTMLAttributes } from 'react';
import { cn } from '../cn.js';

export interface SidebarNavItemProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  /** Icon-only rail: label becomes the accessible name + tooltip. */
  collapsed?: boolean;
  /** Full item ≥ 900 px, icon rail below; the label stays in the accessible name (sr-only). */
  responsive?: boolean;
}

/** 40 px nav item (UI §6.16): active = primary-soft bg + primary/link text. */
export function SidebarNavItem({
  icon: Icon,
  label,
  active = false,
  collapsed = false,
  responsive = false,
  className,
  ...rest
}: SidebarNavItemProps) {
  return (
    <a
      {...rest}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? label : undefined}
      title={collapsed || responsive ? label : undefined}
      className={cn(
        'flex h-10 items-center gap-3 rounded-sm px-3 text-body transition-colors duration-120',
        collapsed && 'justify-center px-0',
        responsive && 'max-[899px]:justify-center max-[899px]:px-0',
        active
          ? 'bg-primary-soft font-semibold text-primary dark:text-link'
          : 'text-text-muted hover:bg-surface-2 hover:text-text',
        className,
      )}
    >
      <Icon aria-hidden="true" strokeWidth={1.75} className="size-5 shrink-0" />
      {!collapsed && (
        <span className={cn('truncate', responsive && 'max-[899px]:sr-only')}>{label}</span>
      )}
    </a>
  );
}
