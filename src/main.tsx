import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './runtime/register';
import { resumeInterruptedInstalls } from './lib/installer';
import './styles/tokens.css';
import './styles/base.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// An install interrupted by a reload or a crash picks up from its .part files (ARCHITECTURE.md).
void resumeInterruptedInstalls();
