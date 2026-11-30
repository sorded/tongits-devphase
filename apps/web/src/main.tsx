import '@fontsource-variable/fraunces';
import '@fontsource-variable/manrope';
import './styles/base.css';
import './styles/cards.css';
import './styles/table.css';
import './styles/blackjack.css';
import './styles/pages.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { boot } from './lib/net';

void boot();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
