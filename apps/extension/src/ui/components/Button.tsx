import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../cn.js';
import { Spinner } from './Spinner.js';

export type ButtonVariant =
  'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost' | 'accent';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  iconLeft?: ReactNode;
  iconRight?: ReactNode;
  fullWidth?: boolean;
  children?: ReactNode;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-on-primary enabled:hover:bg-primary-hover',
  secondary: 'bg-surface-raised text-text border border-border-strong enabled:hover:bg-surface-2',
  ghost: 'bg-transparent text-text-muted enabled:hover:bg-surface-2 enabled:hover:text-text',
  danger: 'bg-danger-button text-on-danger enabled:hover:bg-danger-hover',
  'danger-ghost': 'bg-transparent text-danger enabled:hover:bg-danger-soft',
  accent: 'bg-accent text-on-accent enabled:hover:brightness-95',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 gap-1.5',
  md: 'h-10 px-4 gap-2',
  lg: 'h-12 px-5 gap-2',
};

/** UI §6.1. Loading keeps the label for width, hides it behind a spinner and ignores clicks. */
export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  iconLeft,
  iconRight,
  fullWidth = false,
  disabled = false,
  type = 'button',
  className,
  children,
  onClick,
  ...rest
}: ButtonProps) {
  const inactive = disabled || loading;
  return (
    <button
      type={type}
      {...rest}
      disabled={disabled}
      aria-disabled={inactive || undefined}
      aria-busy={loading || undefined}
      onClick={(e) => {
        if (loading) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
      className={cn(
        'relative inline-flex min-w-6 select-none items-center justify-center rounded-sm text-body font-semibold whitespace-nowrap',
        'transition-colors duration-120 ease-standard active:brightness-[0.92]',
        'disabled:cursor-not-allowed disabled:opacity-50',
        loading && 'cursor-progress',
        VARIANTS[variant],
        SIZES[size],
        fullWidth && 'w-full',
        className,
      )}
    >
      <span className={cn('contents', loading && 'invisible')}>
        {iconLeft}
        {children}
        {iconRight}
      </span>
      {loading && (
        <span className="absolute inset-0 flex items-center justify-center">
          <Spinner />
        </span>
      )}
    </button>
  );
}
