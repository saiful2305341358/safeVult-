import type { LucideIcon } from 'lucide-react';
import type { AnchorHTMLAttributes } from 'react';
import { cn } from '../cn.js';

export interface SidebarNavItemProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  /** Icon-only rail (< 900 px): label becomes the accessible name + tooltip. */
  collapsed?: boolean;
}

/** 40 px nav item (UI §6.16): active = primary-soft bg + primary/link text. */
export function SidebarNavItem({
  icon: Icon,
  label,
  active = false,
  collapsed = false,
  className,
  ...rest
}: SidebarNavItemProps) {
  return (
    <a
      {...rest}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? label : undefined}
      title={collapsed ? label : undefined}
      className={cn(
        'flex h-10 items-center gap-3 rounded-sm px-3 text-body transition-colors duration-120',
        collapsed && 'justify-center px-0',
        active
          ? 'bg-primary-soft font-semibold text-primary dark:text-link'
          : 'text-text-muted hover:bg-surface-2 hover:text-text',
        className,
      )}
    >
      <Icon aria-hidden="true" strokeWidth={1.75} className="size-5 shrink-0" />
      {!collapsed && <span className="truncate">{label}</span>}
    </a>
  );
}
