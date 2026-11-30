import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/ui/theme/tailwind.css';

// Placeholder shell until plan step 3.9 adds the hash router and screens.
function Dashboard() {
  return (
    <main className="flex min-h-screen items-center justify-center">
      <h1 className="text-h1">SecureVault</h1>
    </main>
  );
}

// Dev-only gallery (plan 3.8): `import.meta.env.DEV` is false in production builds, so the
// branch and the lazily imported module are dropped from the bundle.
const Gallery = import.meta.env.DEV
  ? lazy(() =>
      import('../../src/dashboard/dev/ComponentGallery.js').then((m) => ({
        default: m.ComponentGallery,
      })),
    )
  : null;

const root = document.getElementById('root');
if (!root) throw new Error('Dashboard root element missing');
createRoot(root).render(
  <StrictMode>
    {Gallery !== null && window.location.hash === '#/__components' ? (
      <Suspense fallback={null}>
        <Gallery />
      </Suspense>
    ) : (
      <Dashboard />
    )}
  </StrictMode>,
);
