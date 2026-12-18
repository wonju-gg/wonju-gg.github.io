import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './wonju';
import ErrorBoundary from './features/wonju/components/ErrorBoundary';
import './style.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
