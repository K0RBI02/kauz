import { useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  installModel,
  listModels,
  onDownloadProgress,
  onError,
  onResult,
  onStateChange,
  requestPermission,
  setActiveModel,
  startListening,
  stopListening
} from 'tauri-plugin-stt-api';

/**
 * Diktat ins Protokoll. Am PC läuft whisper.cpp lokal: Das Ergebnis kommt, wenn man stoppt.
 * Am Handy übernimmt die Spracheingabe von Android (eigenes kleines Plugin, src-tauri/plugins/dictate).
 * There is one dictation at a time. It is written down to the end, also when its page was left.
 */
export type DictationStatus = { state: 'idle' | 'loading' | 'listening' | 'processing'; progress?: number };

/** The plugin keeps 10 minutes of sound, with some microphones only 5, and drops the rest. */
export const PART_MS = 4 * 60_000;

const android = /Android/i.test(navigator.userAgent);
const listeners = new Set<() => void>();
let status: DictationStatus = { state: 'idle' };
let stop = () => {};

function show(next: DictationStatus) {
  status = next;
  listeners.forEach((f) => f());
}
export const dictationStatus = () => status;
export const useDictation = () => useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), dictationStatus);

type Talk = { names: () => string[]; onText: (text: string) => void; onProblem: (message: string) => void; stopped: Promise<void>; isStopped: () => boolean };

/** Ends when everything that was said is written down. */
export async function startDictation(onText: Talk['onText'], onProblem: Talk['onProblem'], names: Talk['names'] = () => []) {
  if (status.state !== 'idle') return;
  let isStopped = false;
  const stopped = new Promise<void>((resolve) => {
    stop = () => {
      isStopped = true;
      if (status.state === 'listening') show({ state: 'processing' });
      resolve();
    };
  });
  try {
    await (android ? androidLoop : whisper)({ names, onText, onProblem, stopped, isStopped: () => isStopped });
  } catch (e) {
    onProblem(`Diktat geht gerade nicht: ${(e as Error)?.message ?? e}`);
  } finally {
    show({ state: 'idle' });
  }
}

export const stopDictation = () => stop();

/**
 * Handy: Spracheingabe von Android (Mikrofon-Fenster des Systems, meist Google). Ein Satz pro Fenster;
 * danach öffnet es sich gleich wieder, bis man es mit Zurück oder Antippen daneben schließt.
 */
async function androidLoop({ names, onText, onProblem, isStopped }: Talk) {
  show({ state: 'listening' });
  const a = await invoke<{ available: boolean }>('plugin:dictate|available').catch(() => ({ available: false }));
  if (!a.available) return onProblem('Auf diesem Handy ist keine Spracheingabe eingerichtet. Installier die Google-App oder „Spracheingabe von Google“.');
  while (!isStopped()) {
    const r = await invoke<{ text: string; cancelled: boolean }>('plugin:dictate|listen', {
      language: 'de-DE',
      prompt: 'Sprich jetzt. Zurück beendet das Diktat.',
      words: [...names().slice(0, 50), 'Beschluss', 'Aufgabe für']
    });
    if (r.cancelled) break;
    if (r.text.trim()) onText(r.text.trim());
  }
}

/** Am PC: Whisper-Modell sicherstellen (beim ersten Mal ca. 140 MB laden). */
async function ensureModel() {
  const { models, active } = await listModels();
  if (active) return;
  // Nur mehrsprachige Modelle (die *.en können kein Deutsch)
  const multi = models.filter((m) => !m.language);
  const installed = multi.find((m) => m.installed);
  if (installed) return setActiveModel(installed.id);
  const pick = multi.find((m) => m.id === 'base' && m.fitsInMemory) ?? multi.find((m) => m.fitsInMemory) ?? multi[0];
  const off = await onDownloadProgress((e) => show({ state: 'loading', progress: Math.round(e.progress ?? 0) }));
  try {
    await installModel(pick.id);
    await setActiveModel(pick.id);
  } finally {
    off();
  }
}

/** PC: Whisper writes down a recording when it is over, meanwhile the next one can already run. */
async function whisper({ onText, onProblem, stopped, isStopped }: Talk) {
  show({ state: 'loading' });
  const permission = await requestPermission().catch(() => null);
  if (permission?.microphone === 'denied') return onProblem('Kein Zugriff aufs Mikrofon.');
  await ensureModel();

  let recorded = 0;
  let written = 0;
  let parts: { text: string; size: number }[] = [];
  let onWritten = () => {};
  const off = await Promise.all([
    onResult((r) => parts.push({ text: r.transcript.trim(), size: r.audioData?.length ?? 0 })),
    onError((e) => {
      if (e.code !== 'NO_SPEECH' && e.code !== 'CANCELLED') onProblem(e.message || 'Diktat abgebrochen.');
    }),
    onStateChange(({ state }) => {
      if (state !== 'idle' || ++written < recorded) return;
      // The last part is the shortest and can be ready before the one in front of it
      const last = isStopped() && parts.reduce((a, b) => (b.size < a.size ? b : a), parts[0]);
      parts.sort((a, b) => Number(a === last) - Number(b === last));
      const text = parts.map((p) => p.text).join(' ');
      parts = [];
      onWritten();
      if (text.trim()) onText(text);
    })
  ]);
  try {
    while (!isStopped()) {
      await startListening({ language: 'de-DE', interimResults: false, continuous: true });
      show({ state: isStopped() ? 'processing' : 'listening' });
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([stopped, new Promise((resolve) => (timer = setTimeout(resolve, PART_MS)))]);
      clearTimeout(timer);
      recorded++;
      await stopListening();
    }
  } finally {
    if (written < recorded) {
      show({ state: 'processing' });
      await new Promise<void>((resolve) => (onWritten = resolve));
    }
    off.forEach((o) => (typeof o === 'function' ? o() : o.unregister()));
  }
}
