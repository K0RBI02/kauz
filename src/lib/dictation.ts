import {
  installModel,
  isAvailable,
  listModels,
  onDownloadProgress,
  onError,
  onResult,
  requestPermission,
  setActiveModel,
  startListening,
  stopListening
} from 'tauri-plugin-stt-api';

/**
 * Diktat ins Protokoll. Am PC läuft whisper.cpp lokal: Das Ergebnis kommt, wenn man stoppt.
 * Am Handy liefert Android die Erkennung (dort ggf. über Google).
 */
export type DictationEvents = {
  onText: (text: string) => void;
  onStatus: (s: { state: 'idle' | 'loading' | 'listening' | 'processing'; progress?: number; error?: string }) => void;
};

const android = /Android/i.test(navigator.userAgent);
let unlisten: (() => void)[] = [];

/** Am PC: Whisper-Modell sicherstellen (beim ersten Mal ca. 140 MB laden). */
async function ensureModel(onProgress: (p: number) => void) {
  if (android) return;
  const { models, active } = await listModels();
  if (active) return;
  // Nur mehrsprachige Modelle (die *.en können kein Deutsch)
  const multi = models.filter((m) => !m.language);
  const installed = multi.find((m) => m.installed);
  if (installed) return setActiveModel(installed.id);
  const pick = multi.find((m) => m.id === 'base' && m.fitsInMemory) ?? multi.find((m) => m.fitsInMemory) ?? multi[0];
  const stop = await onDownloadProgress((e) => onProgress(Math.round(e.progress ?? 0)));
  try {
    await installModel(pick.id);
    await setActiveModel(pick.id);
  } finally {
    stop();
  }
}

export async function startDictation(ev: DictationEvents) {
  await stopDictation();
  const avail = await isAvailable().catch(() => ({ available: false }));
  if (!avail.available && android) {
    ev.onStatus({ state: 'idle', error: 'Spracherkennung ist auf diesem Gerät nicht verfügbar.' });
    return;
  }
  const perm = await requestPermission().catch(() => null);
  if (perm?.microphone === 'denied') {
    ev.onStatus({ state: 'idle', error: 'Kein Zugriff aufs Mikrofon.' });
    return;
  }
  ev.onStatus({ state: 'loading', progress: 0 });
  await ensureModel((p) => ev.onStatus({ state: 'loading', progress: p }));

  const r = await onResult((res) => {
    if (res.isFinal && res.transcript.trim()) ev.onText(res.transcript.trim());
  });
  const e = await onError((err) => {
    if (err.code === 'NO_SPEECH' || err.code === 'CANCELLED') return;
    ev.onStatus({ state: 'idle', error: err.message || 'Diktat abgebrochen.' });
  });
  unlisten = [() => (typeof r === 'function' ? r() : r.unregister()), () => (typeof e === 'function' ? e() : e.unregister())];

  await startListening({ language: 'de-DE', interimResults: false, continuous: true });
  ev.onStatus({ state: 'listening' });
}

export async function stopDictation(ev?: DictationEvents) {
  if (!unlisten.length) return;
  ev?.onStatus({ state: 'processing' });
  try {
    await stopListening();
  } catch {
    /* lief schon nicht mehr */
  }
  // Whisper liefert das Ergebnis erst nach dem Stoppen; kurz warten, dann abmelden
  setTimeout(() => {
    unlisten.forEach((u) => u());
    unlisten = [];
    ev?.onStatus({ state: 'idle' });
  }, android ? 300 : 15000);
}
