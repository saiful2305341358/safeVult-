import { Link } from 'react-router';
import { cn } from '../../ui/cn.js';

/** D1 Welcome (AppFlow §5). */
export function Welcome() {
  const btn =
    'inline-flex h-12 items-center justify-center rounded-sm px-5 text-body font-semibold transition-colors duration-120';
  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-display text-text">
        Passwords that fill themselves. A server that can&apos;t read them.
      </h1>
      <div className="flex flex-col gap-3">
        <Link
          to="/register"
          className={cn(btn, 'bg-primary text-on-primary hover:bg-primary-hover')}
        >
          Create account
        </Link>
        <Link
          to="/login"
          className={cn(
            btn,
            'border border-border-strong bg-surface-raised text-text hover:bg-surface-2',
          )}
        >
          Log in
        </Link>
      </div>
    </div>
  );
}
