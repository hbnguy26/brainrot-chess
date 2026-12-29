import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Analytics } from '@vercel/analytics/react';
import App from './App';
import { Feedback } from './Feedback';
import './styles.css';
import { ON_CRAZYGAMES } from './target';

// CrazyGames asks for no text selection on touch screens (long-press would select instead of play).
if (ON_CRAZYGAMES) document.documentElement.classList.add('cg');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <Feedback />
    {/* Visitor counts on the Vercel site only (no cookies). The CrazyGames build runs on their domain. */}
    {!ON_CRAZYGAMES && <Analytics />}
  </StrictMode>,
);
