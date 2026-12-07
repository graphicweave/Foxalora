import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import './i18n';
import { applyInitialLanguage } from './i18n/language';
import { applyInitialTheme } from './ui/theme';

applyInitialTheme();
applyInitialLanguage();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
