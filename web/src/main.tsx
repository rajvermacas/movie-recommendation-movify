import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { DebugErrorBoundary } from './components/DebugDownload';
import { installDebugLog } from './debugLog';
import './styles.css';

installDebugLog();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DebugErrorBoundary>
      <App />
    </DebugErrorBoundary>
  </StrictMode>,
);
