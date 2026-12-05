import '@fontsource-variable/inter';
import '@fontsource/newsreader/400.css';
import '@fontsource/newsreader/400-italic.css';
import '@fontsource/jetbrains-mono/400.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// Bewusst ohne <StrictMode>: das doppelte Mounten würde Y.Doc-Instanzen zerstören.
createRoot(document.getElementById('root')!).render(<App />);
