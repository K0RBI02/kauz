import { invoke, isTauri } from '@tauri-apps/api/core';
import { toast } from '../ui/hooks';

/** Links in a document open in the browser. By itself the app ignores them on a PC, on a phone the page would replace Kauz. */
export function listenLinks() {
  document.addEventListener('click', (e) => {
    const url = (e.target as Element).closest?.('.kbody a[href]')?.getAttribute('href');
    if (!url || url.startsWith('#')) return;
    e.preventDefault();
    const selecting = !getSelection()?.isCollapsed;
    if (selecting || !/^(https?|mailto|tel):/i.test(url)) return;
    if (isTauri()) invoke('plugin:opener|open_url', { url }).catch((err) => toast(`Der Link lässt sich nicht öffnen: ${err}`));
    else window.open(url, '_blank', 'noopener');
  });
}
