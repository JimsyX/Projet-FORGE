import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { watchUpdates } from './recovery.ts';
import { startOffline } from './offline/index.ts';
import './fonts.css';
import './styles.css';

watchUpdates();

const root = document.getElementById('root');
if (!root) throw new Error('Élément #root introuvable');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
startOffline();
