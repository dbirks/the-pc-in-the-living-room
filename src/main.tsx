import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// Self-hosted Nunito (design/handoff/README.md "Visual system"): the child side's
// --font and the parent side's --pa-font both name it, and the app must work
// offline, so the face ships with the bundle instead of a Google Fonts link.
import '@fontsource-variable/nunito';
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
