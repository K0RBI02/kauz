import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

/** F11: Vollbild an/aus (nur in der Desktop-App; im Browser macht das der Browser selbst). */
export function listenFullscreen(): () => void {
  if (!isTauri() || /Android|iPhone|iPad/i.test(navigator.userAgent)) return () => {};
  const onKey = async (e: KeyboardEvent) => {
    if (e.key !== 'F11' || e.repeat) return;
    e.preventDefault();
    const w = getCurrentWindow();
    try {
      await w.setFullscreen(!(await w.isFullscreen()));
    } catch (err) {
      console.warn('Vollbild geht nicht', err);
    }
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
