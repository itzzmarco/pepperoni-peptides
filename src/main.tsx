import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/bricolage-grotesque/standard.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './styles.css';
import { App } from './App';
import { ToastProvider } from './components/Toast';
import { ErrorScreen } from './components/ErrorScreen';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorScreen>
      <ToastProvider>
        <App />
      </ToastProvider>
    </ErrorScreen>
  </StrictMode>,
);

// Offline support for the installed app. Skipped in dev so hot reload isn't cached.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
