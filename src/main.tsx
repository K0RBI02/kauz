import { createRoot } from 'react-dom/client';
import { App } from './App';

// Bewusst ohne <StrictMode>: das doppelte Mounten würde Y.Doc-Instanzen zerstören.
createRoot(document.getElementById('root')!).render(<App />);
