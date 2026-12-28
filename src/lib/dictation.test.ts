import { beforeEach, describe, expect, it, vi } from 'vitest';

const plugin = vi.hoisted(() => {
  const on: Record<string, (event: object) => void> = {};
  const listen = (name: string) => async (f: (event: object) => void) => ((on[name] = f), () => delete on[name]);
  return { on, listen, startListening: vi.fn(), stopListening: vi.fn(), installed: Promise.resolve() };
});
vi.mock('tauri-plugin-stt-api', () => ({
  listModels: async () => ({ models: [{ id: 'base', fitsInMemory: true }] }),
  installModel: () => plugin.installed,
  setActiveModel: async () => {},
  requestPermission: async () => ({ microphone: 'granted' }),
  onDownloadProgress: async () => () => {},
  onResult: plugin.listen('result'),
  onError: plugin.listen('error'),
  onStateChange: plugin.listen('stateChange'),
  startListening: plugin.startListening,
  stopListening: plugin.stopListening
}));
import { dictationStatus, PART_MS, startDictation, stopDictation } from './dictation';

const minute = 60_000;
const pass = (ms = 1) => vi.advanceTimersByTimeAsync(ms);
/** Whisper is ready with a part. */
const written = (transcript: string, seconds = 10) => {
  plugin.on.result({ transcript, audioData: 'x'.repeat(seconds) });
  plugin.on.stateChange({ state: 'idle' });
};
const texts: string[] = [];
const problems: string[] = [];
const start = () =>
  void startDictation(
    (t) => texts.push(t),
    (p) => problems.push(p)
  );

beforeEach(() => {
  vi.useFakeTimers();
  texts.length = problems.length = 0;
  plugin.installed = Promise.resolve();
  plugin.startListening.mockReset().mockResolvedValue(undefined);
  plugin.stopListening.mockReset().mockResolvedValue(undefined);
});

describe('dictation on a PC', () => {
  it('waits for the text, however long it takes', async () => {
    start();
    await pass();
    expect(dictationStatus().state).toBe('listening');
    stopDictation();
    await pass(2 * minute);
    expect(dictationStatus().state).toBe('processing');
    written('Der Zaun kommt am Montag.');
    await pass();
    expect(texts).toEqual(['Der Zaun kommt am Montag.']);
    expect(dictationStatus().state).toBe('idle');
  });

  it('is over right away if nothing was said', async () => {
    start();
    await pass();
    stopDictation();
    await pass();
    plugin.on.stateChange({ state: 'idle' });
    await pass();
    expect(dictationStatus().state).toBe('idle');
    expect(texts).toEqual([]);
  });

  it('goes on after the plugin has reached its limit', async () => {
    start();
    await pass(PART_MS + 1);
    expect(plugin.startListening).toHaveBeenCalledTimes(2);
    written('Erster Teil.', 240);
    expect(texts).toEqual(['Erster Teil.']);
    expect(dictationStatus().state).toBe('listening');

    await pass(PART_MS);
    stopDictation();
    await pass();
    written('Ende.', 5);
    expect(texts).toEqual(['Erster Teil.']);
    written('Zweiter Teil.', 240);
    await pass();
    expect(texts).toEqual(['Erster Teil.', 'Zweiter Teil. Ende.']);
    expect(dictationStatus().state).toBe('idle');
  });

  it('keeps what was said if it cannot go on', async () => {
    start();
    await pass();
    plugin.startListening.mockRejectedValue(new Error('no input device'));
    await pass(PART_MS);
    expect(dictationStatus().state).toBe('processing');
    written('Erster Teil.', 240);
    await pass();
    expect(texts).toEqual(['Erster Teil.']);
    expect(problems).toEqual(['Diktat geht gerade nicht: no input device']);
    expect(dictationStatus().state).toBe('idle');
  });

  it('does not switch on the microphone if the page was left while loading', async () => {
    let done = () => {};
    plugin.installed = new Promise((resolve) => (done = resolve));
    start();
    await pass();
    expect(dictationStatus().state).toBe('loading');
    stopDictation();
    done();
    await pass();
    expect(plugin.startListening).not.toHaveBeenCalled();
    expect(dictationStatus().state).toBe('idle');
  });
});
