import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SingleGame } from '@eco/ludotheque/SingleGame.tsx';
import './styles.css';
import { webPageGame } from './web-page.ts';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SingleGame source={webPageGame} />
  </StrictMode>,
);
