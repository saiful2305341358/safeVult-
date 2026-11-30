import { KeyRound, LayoutDashboard, LifeBuoy, Lock, Settings, Wand2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Outlet, useLocation } from 'react-router';
import { send } from '../../lib/messaging.js';
import { BrandMark, Button, SidebarNavItem, useToast } from '../../ui/components/index.js';
import { useSession } from '../session.js';

const NAV = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard, match: (p: string) => p === '/' },
  {
    href: '/passwords',
    label: 'All Passwords',
    icon: KeyRound,
    match: (p: string) => p.startsWith('/passwords'),
  },
  {
    href: '/generator',
    label: 'Password Generator',
    icon: Wand2,
    match: (p: string) => p === '/generator',
  },
  { href: '/recovery', label: 'Recovery', icon: LifeBuoy, match: (p: string) => p === '/recovery' },
  { href: '/settings', label: 'Settings', icon: Settings, match: (p: string) => p === '/settings' },
] as const;

/** Sidebar (240 px; 64 px icon rail below 900 px) + content (UI §3, §7; AppFlow §3). */
export function AppLayout() {
  const { state, setState } = useSession();
  const { pathname } = useLocation();
  const toast = useToast();
  const [locking, setLocking] = useState(false);
  const unlocked = state?.vault === 'unlocked';

  const lockNow = async (): Promise<void> => {
    setLocking(true);
    try {
      setState(await send('vault.lock'));
    } catch {
      toast.show({ kind: 'error', message: 'Something went wrong. Please try again.' });
    } finally {
      setLocking(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-bg text-text">
      {unlocked && (
        <aside className="sticky top-0 flex h-screen w-16 shrink-0 flex-col border-r border-border bg-surface p-2 min-[900px]:w-60 min-[900px]:p-4">
          <div className="mb-6 flex h-10 items-center justify-center min-[900px]:justify-start min-[900px]:px-2">
            <BrandMark responsive />
          </div>
          <nav aria-label="Main" className="flex flex-1 flex-col gap-1">
            {NAV.map((n) => (
              <SidebarNavItem
                key={n.href}
                href={`#${n.href}`}
                icon={n.icon}
                label={n.label}
                active={n.match(pathname)}
                responsive
              />
            ))}
          </nav>
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <Button
              variant="ghost"
              loading={locking}
              onClick={() => {
                void lockNow();
              }}
              iconLeft={<Lock aria-hidden="true" className="size-5" strokeWidth={1.75} />}
              className="justify-center min-[900px]:justify-start"
            >
              <span className="max-[899px]:sr-only">Lock now</span>
            </Button>
            {state.email !== null && (
              <p
                title={state.email}
                className="hidden truncate px-2 text-caption text-text-subtle min-[900px]:block"
              >
                {state.email}
              </p>
            )}
          </div>
        </aside>
      )}
      <div className="min-w-0 flex-1">
        <main className="mx-auto max-w-260 px-6 pb-8 min-[1024px]:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** 64 px top bar: page title left, primary action right (UI §7). */
export function PageHeader({ title, action }: { title: ReactNode; action?: ReactNode }) {
  return (
    <header className="flex h-16 items-center justify-between gap-4">
      <h1 className="text-h1">{title}</h1>
      {action}
    </header>
  );
}
