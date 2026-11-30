import { Outlet } from 'react-router';
import { BrandMark } from '../../ui/components/index.js';

/** Centered 440 px card on surface (UI §3, §7). */
export function AuthLayout() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-surface px-4 py-10">
      <BrandMark />
      <main className="w-full max-w-110 rounded-md border border-border bg-surface-raised p-8 shadow-sm">
        <Outlet />
      </main>
      <p className="text-small text-text-subtle">Your vault is encrypted on this device.</p>
    </div>
  );
}
