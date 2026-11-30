import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DashboardApp } from '../../src/dashboard/router.js';
import '../../src/ui/theme/tailwind.css';

const root = document.getElementById('root');
if (!root) throw new Error('Dashboard root element missing');
createRoot(root).render(
  <StrictMode>
    <DashboardApp />
  </StrictMode>,
);
