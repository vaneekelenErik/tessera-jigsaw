import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { I18nProvider } from './i18n/I18nContext';

// Recover automatically once if a long-lived tab tries to fetch a chunk from an older deployment.
window.addEventListener('vite:preloadError', () => {
  const key = 'tessera_chunk_reload_at';
  try {
    const last = Number(sessionStorage.getItem(key) || '0');
    if (Date.now() - last > 15_000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

// Register offline-capable PWA Service Worker in production builds
// and smoothly reload once when a newer Service Worker replaces an older cached version.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloaded = false;
    let lastUpdateCheck = Date.now();

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) {
        reloaded = true;
        window.location.reload();
      }
    });

    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        void reg.update();
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible' && Date.now() - lastUpdateCheck > 30_000) {
            lastUpdateCheck = Date.now();
            void reg.update();
          }
        });
      })
      .catch(() => {
        // Service worker registration is optional in non-HTTPS local preview contexts
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </StrictMode>
);
