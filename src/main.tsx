import '@fontsource-variable/inter';
import '@fontsource/newsreader/400.css';
import '@fontsource/newsreader/400-italic.css';
import '@fontsource/jetbrains-mono/400.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Crash } from './components/Crash';
import { hideSplashSoon } from './components/Splash';
import { WindowChrome } from './components/WindowChrome';
import { listenFullscreen } from './lib/fullscreen';
import { listenLinks } from './lib/links';

listenFullscreen();
listenLinks();
// Printing does not wait for fonts
void document.fonts.load('1em "Inter Tabular"');

// Bewusst ohne <StrictMode>: das doppelte Mounten würde Y.Doc-Instanzen zerstören.
createRoot(document.getElementById('root')!).render(
  <>
    <WindowChrome />
    <Crash>
      <App />
    </Crash>
  </>
);

// Ladebildschirm aus index.html ausblenden, sobald keine Ladephase ihn mehr hält
hideSplashSoon();
