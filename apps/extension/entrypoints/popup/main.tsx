import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PopupApp } from '../../src/popup/App.js';
import '../../src/ui/theme/tailwind.css';

const root = document.getElementById('root');
if (!root) throw new Error('Popup root element missing');
createRoot(root).render(
  <StrictMode>
    <PopupApp />
  </StrictMode>,
);
