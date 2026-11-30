import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/ui/theme/tailwind.css';

// Placeholder (plan step 0.6). Real popup screens arrive in plan step 3.21.
function Popup() {
  return (
    <main className="flex h-140 w-95 items-center justify-center font-sans">
      <h1 className="text-xl font-semibold">SecureVault</h1>
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Popup root element missing');
createRoot(root).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
