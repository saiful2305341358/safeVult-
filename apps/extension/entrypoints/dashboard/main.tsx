import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/ui/theme/tailwind.css';

// Placeholder (plan step 0.6). The hash router and screens arrive in plan steps 3.9–3.16.
function Dashboard() {
  return (
    <main className="flex min-h-screen items-center justify-center font-sans">
      <h1 className="text-2xl font-semibold">SecureVault</h1>
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Dashboard root element missing');
createRoot(root).render(
  <StrictMode>
    <Dashboard />
  </StrictMode>,
);
