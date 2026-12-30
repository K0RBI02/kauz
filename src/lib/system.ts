// Einbindung ins Betriebssystem: Schnellnotiz/Tray/Kurzbefehle, „Teilen mit Kauz“, Mitteilungen.
import { invoke, isTauri } from '@tauri-apps/api/core';
import { prepareParts } from './printParts';
import { listen } from '@tauri-apps/api/event';
import { prosemirrorJSONToYDoc } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { docSchema } from '../editor/docSchema';
import { createPage, saveUpdate } from './pages';
import { go, href } from '../ui/hooks';
import { getCfg } from '../ui/cfg';

export const isApp = () => isTauri();
export const isAndroid = () => /Android/i.test(navigator.userAgent);
export const isDesktopApp = () => isTauri() && !isAndroid();

type Who = { workspaceId: string; userId: string };

/** Neues Dokument, optional gleich mit Text (Schnellnotiz, „Teilen mit Kauz“). */
export async function quickNote(who: Who, text?: string, title?: string) {
  const lines = (text ?? '').split(/\r?\n/).map((l) => l.trim());
  const first = lines.find(Boolean) ?? '';
  const id = await createPage(who.workspaceId, who.userId, 'doc', {
    title: title ?? (first ? first.slice(0, 80) : 'Schnellnotiz')
  });
  if (text?.trim()) {
    const content = lines
      .filter((l, i) => l || lines[i - 1])
      .map((l) => (l ? { type: 'paragraph', content: [{ type: 'text', text: l }] } : { type: 'paragraph' }));
    const y = prosemirrorJSONToYDoc(docSchema(), { type: 'doc', content }, 'default');
    await saveUpdate(id, who.workspaceId, who.userId, Y.encodeStateAsUpdate(y));
    y.destroy();
  }
  go(href.page('doc', id));
  return id;
}

/** Protokoll anlegen und direkt aufnehmen. */
export async function recordNow(who: Who) {
  const id = await createPage(who.workspaceId, who.userId, 'proto');
  sessionStorage.setItem('kauz.autoRec', id);
  go(href.page('proto', id));
}

/** Aktion aus Tray, Schnelltaste, Kurzbefehl am App-Symbol oder kauz://-Link ausführen. */
export function runAction(who: Who, action: string) {
  if (action === 'quick-note') return quickNote(who);
  if (action === 'new-doc') return quickNote(who, undefined, 'Neues Dokument');
  if (action === 'record') return recordNow(who);
}

let handler: ((a: string) => void) | null = null;
const queue: string[] = [];

/** Aktion ausführen, sobald die App bereit ist (z. B. kauz://new beim Kaltstart). */
export function queueAction(a: string) {
  if (handler) handler(a);
  else queue.push(a);
}

/** Aktionen von außen (Tray, Strg+Alt+N, kauz://new, „Teilen mit Kauz“) entgegennehmen. */
export function listenSystem(who: Who): () => void {
  handler = (a) => runAction(who, a);
  queue.splice(0).forEach((a) => handler?.(a));
  if (!isTauri()) return () => (handler = null);
  const offs: (() => void)[] = [() => (handler = null)];
  let alive = true;

  listen<string>('kauz-action', (e) => runAction(who, e.payload)).then((u) => (alive ? offs.push(u) : u()));

  // Android: Text aus „Teilen“ einer anderen App wird eine neue Notiz
  if (isAndroid()) {
    const pull = async () => {
      const r = await invoke<{ text: string }>('plugin:dictate|shared').catch(() => ({ text: '' }));
      if (alive && r.text.trim()) quickNote(who, r.text);
    };
    pull();
    const vis = () => document.visibilityState === 'visible' && pull();
    document.addEventListener('visibilitychange', vis);
    offs.push(() => document.removeEventListener('visibilitychange', vis));
  }

  // Einstellung „im Infobereich weiterlaufen“ an Rust melden
  if (isDesktopApp()) invoke('set_close_to_tray', { on: !!getCfg().closeToTray }).catch(() => undefined);

  return () => {
    alive = false;
    offs.forEach((f) => f());
  };
}

// ── Mitteilungen ───────────────────────────────────────────────────────────

let notifyOk: boolean | null = null;

/** Darf Kauz Mitteilungen schicken? Fragt beim ersten Mal nach. */
export async function ensureNotify(ask = false): Promise<boolean> {
  if (!isTauri() || getCfg().notify === false) return false;
  if (notifyOk !== null && !ask) return notifyOk;
  try {
    const n = await import('@tauri-apps/plugin-notification');
    let ok = await n.isPermissionGranted();
    if (!ok && ask) ok = (await n.requestPermission()) === 'granted';
    notifyOk = ok;
    return ok;
  } catch {
    notifyOk = false;
    return false;
  }
}

/** System-Mitteilung, nur wenn Kauz gerade nicht im Vordergrund ist. */
export async function notify(title: string, body: string) {
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  if (!(await ensureNotify())) return;
  const n = await import('@tauri-apps/plugin-notification');
  n.sendNotification({ title, body });
}

/** The web view writes the title of the document into the PDF, so it is the one of the page meanwhile. */
function named(title: string, done: () => void): () => void {
  const before = document.title;
  document.title = title || 'Kauz';
  return () => {
    document.title = before;
    done();
  };
}

/**
 * Seite drucken oder als PDF speichern. Am PC das Druckfenster des Browsers, unter Android
 * der Druckdienst des Systems (dort gibt es „Als PDF speichern“ und echte Drucker).
 * Ausgegeben wird nur das Dokument (Druck-Stile in styles.css).
 */
export async function printPage(title: string) {
  // bei Trennern: erst fragen, welche Abschnitte mit sollen
  const ready = await prepareParts('Drucken');
  if (!ready) return;
  const done = named(title, ready);
  if (isApp() && isAndroid()) {
    try {
      await invoke('plugin:dictate|print_page', { title: title || 'Kauz' });
    } finally {
      // Android setzt die Seiten erst im Druckdialog: Auswahl eine Weile stehen lassen
      setTimeout(done, 120000);
    }
    return;
  }
  try {
    // Windows: der Druckdialog der Webansicht lässt die Fußzeile weg, darum über ein PDF drucken.
    // Linux: eigener GTK-Druckdialog, weil die Webansicht die Seitenränder aus @page ignoriert.
    if (isApp() && /Windows|Linux/i.test(navigator.userAgent)) {
      try {
        await invoke('print_doc', { title: title || 'Kauz' });
      } catch {
        window.print();
      }
    } else window.print();
  } finally {
    done();
  }
}

/** Seite direkt als PDF in „Downloads“ speichern und öffnen, ohne Druckdialog (Android, Windows, Linux). Gibt den Dateinamen zurück. */
export async function savePdf(title: string, onStart?: () => void): Promise<string | null> {
  const ready = await prepareParts('PDF speichern');
  if (!ready) return null;
  const done = named(title, ready);
  onStart?.();
  try {
    if (isApp() && isAndroid()) {
      const r = await invoke<{ name: string }>('plugin:dictate|save_pdf', { title: title || 'Kauz' });
      return r?.name ?? null;
    }
    if (isApp()) return await invoke<string>('save_pdf', { title: title || 'Kauz' });
    window.print();
    return null;
  } finally {
    done();
  }
}
