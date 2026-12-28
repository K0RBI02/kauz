import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';

const mock = vi.hoisted(() => ({
  approved: true,
  report: (_event: string, _session: unknown) => {},
  invoke: vi.fn(async (_command: string, _args?: unknown) => {})
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      storageKey: 'session',
      onAuthStateChange: (f: typeof mock.report) => (mock.report = f),
      refreshSession: async () => ({})
    },
    rpc: async (name: string) => ({ data: name === 'session_open' ? (mock.approved ? 'ok' : 'code') : null, error: null })
  })
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mock.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));
vi.mock('./db', () => ({ initDb: async () => {}, db: { rustHandle: 1 } }));

const HOUR = 3600;
const session = (id: string, user: string, validFor = HOUR) =>
  ({
    access_token: `x.${btoa(JSON.stringify({ session_id: id }))}.${validFor}`,
    refresh_token: 'r',
    expires_at: Math.floor(Date.now() / 1000) + validFor,
    user: { id: user }
  }) as unknown as Session;

/** Starts Kauz and collects what it shows: checking, code, ok or none (signed out). */
async function start() {
  vi.resetModules();
  const sync = await import('./sync');
  const shown: string[] = [];
  sync.startAuthSync((s, gate) => shown.push(s ? gate : 'none'));
  const report = async (event: string, s: Session | null) => {
    mock.report(event, s);
    await vi.advanceTimersByTimeAsync(10);
  };
  await vi.advanceTimersByTimeAsync(10);
  return { sync, shown, report };
}
const connects = () => mock.invoke.mock.calls.filter(([command]) => command === 'connect').length;

beforeEach(() => {
  vi.useFakeTimers();
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k)
  });
  vi.stubGlobal('window', { addEventListener: () => {} });
  mock.approved = true;
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('coming back to the foreground', () => {
  it('leaves the open page alone', async () => {
    const { shown, report } = await start();
    const anna = session('s1', 'anna');
    await report('INITIAL_SESSION', anna);
    expect(shown).toEqual(['checking', 'ok']);
    await report('SIGNED_IN', anna);
    await report('TOKEN_REFRESHED', session('s1', 'anna'));
    expect(shown.slice(2)).toEqual(['ok', 'ok']);
    expect(connects()).toBe(1);
  });

  it('asks for the second factor again once the approval is gone', async () => {
    const { shown, report } = await start();
    const anna = session('s1', 'anna');
    await report('INITIAL_SESSION', anna);
    mock.approved = false;
    await report('SIGNED_IN', anna);
    expect(shown.at(-1)).toBe('code');
  });
});

describe('starting without a connection', () => {
  const expired = () => {
    localStorage.setItem('session', JSON.stringify(session('s1', 'anna', -HOUR)));
    localStorage.setItem('kauz.gate.s1', 'ok');
  };

  it('shows the pages with an expired token and connects once there is a new one', async () => {
    expired();
    const { shown, report } = await start();
    expect(shown).toEqual(['ok']);
    await report('INITIAL_SESSION', null);
    expect(shown).toEqual(['ok']);
    expect(connects()).toBe(0);
    await report('TOKEN_REFRESHED', session('s1', 'anna'));
    expect(connects()).toBe(1);
  });

  it('still signs out when the server ends the session', async () => {
    expired();
    const { shown, report } = await start();
    await report('SIGNED_OUT', null);
    expect(shown.at(-1)).toBe('none');
  });
});
